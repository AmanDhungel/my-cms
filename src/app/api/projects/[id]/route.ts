import type { Types } from "mongoose"

import { handleApiError, HttpError, ok, readJson } from "@/lib/api-response"
import { requireRole } from "@/lib/auth/guards"
import { logActivity } from "@/lib/activity"
import { connectToDatabase } from "@/lib/mongodb"
import { projectUpdateSchema } from "@/lib/validations/work"
import { Project, toProjectDTO } from "@/models/project"
import { Ticket } from "@/models/ticket"
import { User } from "@/models/user"

export const runtime = "nodejs"

/**
 * One project, scoped to the workspace — what the project page loads
 * server-side (src/app/dashboard/projects/[id]/page.tsx:16-37). Its tickets
 * come from GET /api/tickets?projectId=…, as on the web.
 */
export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/projects/[id]">
) {
  try {
    const viewer = await requireRole("owner", "supervisor")
    const { id } = await ctx.params

    await connectToDatabase()

    const project = await Project.findOne({ _id: id, business: viewer.businessId })
    if (!project) throw new HttpError(404, "That project doesn't exist")

    return ok({ project: toProjectDTO(project) })
  } catch (error) {
    return handleApiError(error)
  }
}

/**
 * Edit a project, or archive and reopen it. Projects are never deleted —
 * tickets reference them, and deleting one would orphan its history.
 */
export async function PATCH(
  request: Request,
  ctx: RouteContext<"/api/projects/[id]">
) {
  try {
    const viewer = await requireRole("owner", "supervisor")
    const { id } = await ctx.params
    const values = projectUpdateSchema.parse(await readJson(request))

    await connectToDatabase()

    const project = await Project.findOne({
      _id: id,
      business: viewer.businessId,
    })

    if (!project) throw new HttpError(404, "That project doesn't exist")

    if ("status" in values) {
      if (project.status === values.status) {
        throw new HttpError(409, `That project is already ${values.status}`)
      }

      project.status = values.status
      await project.save()

      // Archiving cancels the work nobody has started; anything in progress is
      // left alone so a check-in already under way isn't torn out from under
      // it. Each one is marked, so reopening can put back exactly these.
      let detail: string | undefined
      if (values.status === "archived") {
        const cancelled = await Ticket.updateMany(
          { business: viewer.businessId, project: project._id, status: "pending" },
          { $set: { status: "cancelled", cancelledWithProject: true } }
        )
        detail = cancelled.modifiedCount
          ? `${cancelled.modifiedCount} unstarted ticket${cancelled.modifiedCount === 1 ? "" : "s"} cancelled`
          : undefined
      } else {
        const restored = await restoreArchivedTickets(viewer.businessId, project._id)
        detail = restored
          ? `${restored} ticket${restored === 1 ? "" : "s"} the archive cancelled brought back`
          : undefined
      }

      await logActivity({
        businessId: viewer.businessId,
        action:
          values.status === "archived" ? "project_archived" : "project_reopened",
        actorId: viewer.id,
        actorName: viewer.name,
        subject: project.name,
        detail,
        targetKind: "project",
        targetId: project._id,
        href: `/dashboard/projects/${String(project._id)}`,
      })

      return ok({ project: toProjectDTO(project) })
    }

    project.name = values.name
    project.description = values.description
    project.site = values.site
    await project.save()

    await logActivity({
      businessId: viewer.businessId,
      action: "project_updated",
      actorId: viewer.id,
      actorName: viewer.name,
      subject: project.name,
      detail: project.site ?? undefined,
      targetKind: "project",
      targetId: project._id,
      href: `/dashboard/projects/${String(project._id)}`,
    })

    return ok({ project: toProjectDTO(project) })
  } catch (error) {
    return handleApiError(error)
  }
}

/**
 * Reopening puts back the tickets archiving cancelled — only those (they are
 * marked), so one somebody cancelled on purpose stays cancelled. A ticket
 * whose crew includes someone who has since left stays cancelled too: it
 * can't come back as work assigned to a person who can no longer sign in.
 * Either way the mark comes off, so a later archive starts clean.
 */
async function restoreArchivedTickets(businessId: string, projectId: Types.ObjectId) {
  const held = await Ticket.find({
    business: businessId,
    project: projectId,
    status: "cancelled",
    cancelledWithProject: true,
  }).select("assignees")

  if (held.length === 0) return 0

  const people = [...new Set(held.flatMap((one) => (one.assignees ?? []).map(String)))]
  const active = new Set(
    (
      await User.find({ _id: { $in: people }, business: businessId, status: "active" }).select("_id")
    ).map((one) => String(one._id))
  )

  const back = held
    .filter((one) => (one.assignees ?? []).every((id) => active.has(String(id))))
    .map((one) => one._id)

  const restored = back.length
    ? await Ticket.updateMany(
        { _id: { $in: back }, status: "cancelled", cancelledWithProject: true },
        { $set: { status: "pending" }, $unset: { cancelledWithProject: 1 } }
      )
    : { modifiedCount: 0 }

  await Ticket.updateMany(
    { _id: { $in: held.map((one) => one._id) }, cancelledWithProject: true },
    { $unset: { cancelledWithProject: 1 } }
  )

  return restored.modifiedCount
}
