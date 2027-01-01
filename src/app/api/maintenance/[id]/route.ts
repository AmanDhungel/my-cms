import type { NextRequest } from "next/server"

import { logActivity } from "@/lib/activity"
import { handleApiError, HttpError, ok, readJson } from "@/lib/api-response"
import { requireRole, requireUser } from "@/lib/auth/guards"
import { assertCanDeleteRecord, assertCanRemoveImages } from "@/lib/auth/permissions"
import { nextUploaders, removedPictures } from "@/lib/image-uploaders"
import { ownParty } from "@/lib/money-refs"
import { connectToDatabase } from "@/lib/mongodb"
import { deleteUploads, foreignPictures, reconcileUploads } from "@/lib/s3"
import { dayRangeInZone } from "@/lib/time"
import { maintenanceSchema } from "@/lib/validations/maintenance"
import { getWorkspace } from "@/lib/workspace"
import { assertActiveMember } from "@/lib/tickets"
import { prettyState } from "@/lib/activity-labels"
import { MaintenanceItem, toMaintenanceDTO } from "@/models/maintenance"

export const runtime = "nodejs"

async function findOwn(businessId: string, id: string) {
  const row = await MaintenanceItem.findOne({ _id: id, business: businessId })
  if (!row) throw new HttpError(404, "That item isn't on the bench")
  return row
}

export async function PATCH(
  request: NextRequest,
  ctx: RouteContext<"/api/maintenance/[id]">
) {
  try {
    const viewer = await requireRole("owner", "supervisor")
    const { id } = await ctx.params
    const values = maintenanceSchema.parse(await readJson(request))

    // A photo in our bucket must be this workspace's own maintenance photo.
    // Once stored, dropping it on a later save would delete it — so another
    // business's picture, or this one's site or product pictures, never get
    // in. Addresses outside the bucket are left as they are.
    if (foreignPictures(values.photos, viewer.businessId, "maintenance").length > 0) {
      throw new HttpError(422, "Validation failed", {
        photos: ["That picture isn't one of ours"],
      })
    }

    await connectToDatabase()
    const business = await getWorkspace(viewer)
    const row = await findOwn(viewer.businessId, id)
    const day = (key: string) => dayRangeInZone(key, business.timeZone).start

    const cameFrom = row.status
    // What it pointed at before, so dropped pictures can be cleared out.
    const before = [...(row.photos ?? [])]

    row.item = values.item
    row.makeModel = values.makeModel
    row.serialNumber = values.serialNumber
    row.owner = values.owner
    row.ownerRef = await ownParty(viewer.businessId, values.ownerId)
    row.fault = values.fault
    row.diagnosis = values.diagnosis
    row.status = values.status
    row.receivedAt = day(values.receivedAt)
    row.dueAt = values.dueAt ? day(values.dueAt) : undefined
    row.returnedAt = values.returnedAt ? day(values.returnedAt) : undefined
    row.cost = values.cost
    // Checked only when it changes, so a bench record whose repairer has
    // since left can still be edited without being re-assigned first.
    if (values.assigneeId && values.assigneeId !== String(row.assignee ?? "")) {
      await assertActiveMember(values.assigneeId, viewer.businessId)
    }
    row.assignee = values.assigneeId as never
    // Dropping or replacing a saved photo is deleting it: each must be the
    // viewer's to delete (lib/auth/permissions.ts), or nothing is saved.
    assertCanRemoveImages(viewer, removedPictures(before, values.photos, row.photoUploaders ?? []))
    row.set("photos", values.photos)
    row.set("photoUploaders", nextUploaders(values.photos, before, row.photoUploaders ?? [], viewer.id))
    row.note = values.note
    await row.save()

    /*
     * Tidying happens here rather than in the browser: a closed tab would
     * otherwise leave an orphan in the bucket for ever. Not awaited, because
     * a bucket that refuses a delete must not fail a save already made.
     */
    void reconcileUploads(before, values.photos, viewer.businessId)

    void logActivity({
      businessId: viewer.businessId,
      action:
        cameFrom === values.status
          ? "maintenance_updated"
          : "maintenance_status",
      actorId: viewer.id,
      actorName: viewer.name,
      subject: values.serialNumber
        ? `${values.item} (${values.serialNumber})`
        : values.item,
      from: cameFrom === values.status ? undefined : prettyState(cameFrom),
      to: cameFrom === values.status ? undefined : prettyState(values.status),
      targetKind: "maintenance",
      targetId: row._id,
      href: "/dashboard/maintenance",
    })

    await row.populate("assignee", "name")
    return ok({ item: toMaintenanceDTO(row, business.timeZone) })
  } catch (error) {
    return handleApiError(error)
  }
}

/** Remove it, and its photographs with it. */
export async function DELETE(
  _request: NextRequest,
  ctx: RouteContext<"/api/maintenance/[id]">
) {
  try {
    const viewer = await requireUser()
    // Deleting a record is the owner's alone (lib/auth/permissions.ts).
    assertCanDeleteRecord(viewer)
    const { id } = await ctx.params

    await connectToDatabase()
    const row = await findOwn(viewer.businessId, id)
    const photos = [...(row.photos ?? [])]
    const subject = row.serialNumber
      ? `${row.item} (${row.serialNumber})`
      : row.item

    await row.deleteOne()
    void deleteUploads(photos, viewer.businessId)

    void logActivity({
      businessId: viewer.businessId,
      action: "maintenance_deleted",
      actorId: viewer.id,
      actorName: viewer.name,
      subject,
      targetKind: "maintenance",
      href: "/dashboard/maintenance",
    })

    return ok({ id })
  } catch (error) {
    return handleApiError(error)
  }
}
