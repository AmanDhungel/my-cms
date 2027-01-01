import type { HydratedDocument } from "mongoose"

import { handleApiError, HttpError, ok, readJson } from "@/lib/api-response"
import { requireRole } from "@/lib/auth/guards"
import { connectToDatabase } from "@/lib/mongodb"
import { logActivity } from "@/lib/activity"
import { isDuplicateKey } from "@/lib/attendance"
import { notifyUser } from "@/lib/notify"
import { requestDecisionSchema } from "@/lib/validations/work"
import { Attendance } from "@/models/attendance"
import {
  WorkRequest,
  toRequestDTO,
  type RequestDocument,
} from "@/models/request"
import { User } from "@/models/user"

export const runtime = "nodejs"

/** Approve or reject. Only the owner decides. */
export async function PATCH(
  request: Request,
  ctx: RouteContext<"/api/requests/[id]">
) {
  try {
    const viewer = await requireRole("owner")
    const { id } = await ctx.params
    const values = requestDecisionSchema.parse(await readJson(request))

    await connectToDatabase()

    // The status guard is what makes a repeated click harmless: the second
    // one matches nothing, because the request is no longer pending.
    const decided = await WorkRequest.findOneAndUpdate(
      { _id: id, business: viewer.businessId, status: "pending" },
      {
        $set: {
          status: values.status,
          decidedBy: viewer.id,
          decidedAt: new Date(),
          decisionNote: values.decisionNote,
        },
      },
      { new: true }
    )

    if (!decided) {
      const exists = await WorkRequest.findOne({
        _id: id,
        business: viewer.businessId,
      })
      throw exists
        ? new HttpError(409, `That request was already ${exists.status}`)
        : new HttpError(404, "That request doesn't exist")
    }

    if (decided.status === "approved" && decided.kind === "leave") {
      await markLeaveDays(decided)
    }

    await decided.populate("user", "name")

    await logActivity({
      businessId: viewer.businessId,
      action: "request_decided",
      actorId: viewer.id,
      actorName: viewer.name,
      subject: `${(decided.user as { name?: string })?.name ?? "someone"}’s ${decided.kind} request`,
      detail: values.decisionNote,
      from: "pending",
      to: values.status,
      targetKind: "request",
      targetId: decided._id,
      href: "/dashboard/approvals",
    })

    await notifyUser({
      businessId: viewer.businessId,
      userId: decided.user,
      kind: "request_decided",
      title: `Your ${decided.kind} request was ${values.status}`,
      body: values.decisionNote,
      href: "/dashboard/requests",
      actor: viewer.id,
    })

    return ok({ request: toRequestDTO(decided) })
  } catch (error) {
    return handleApiError(error)
  }
}

/**
 * Approved leave writes the days out so they read as leave rather than as
 * absences on the employee's attendance screen.
 */
async function markLeaveDays(request: HydratedDocument<RequestDocument>) {
  if (!request.startDate || !request.endDate) return

  const employee = await User.findById(request.user).select("shift")
  const days = daysBetween(request.startDate, request.endDate)

  if (days.length === 0) return

  try {
    await Attendance.bulkWrite(
      days.map((day) => ({
        updateOne: {
          // This workspace's rows only: a day the person spent in another
          // workspace is not this owner's to mark as leave.
          filter: { business: request.business, user: request.user, day },
          update: {
            $set: { status: "leave" },
            $setOnInsert: {
              business: request.business,
              user: request.user,
              day,
              shift: employee?.shift ?? null,
              lateByMin: 0,
            },
          },
          upsert: true,
        },
      })),
      { ordered: false }
    )
  } catch (error) {
    // Until scripts/migrate-attendance-keys.mjs drops the old (user, day)
    // index, a day filed under their previous workspace refuses the insert.
    // Unordered, every other day was still written; only those are skipped.
    if (!onlyDuplicateKeys(error)) throw error
  }
}

/** True when every write that failed failed only on a duplicate key. */
function onlyDuplicateKeys(error: unknown) {
  const writeErrors = (error as { writeErrors?: unknown } | null)?.writeErrors
  if (writeErrors === undefined) return isDuplicateKey(error)
  const list = Array.isArray(writeErrors) ? writeErrors : [writeErrors]
  return (
    list.length > 0 &&
    list.every((one) => (one as { code?: unknown })?.code === 11000)
  )
}

/** Inclusive "YYYY-MM-DD" range, capped so a typo can't write a decade. */
function daysBetween(start: string, end: string) {
  const days: string[] = []
  const cursor = new Date(`${start}T00:00:00Z`)
  const last = new Date(`${end}T00:00:00Z`)

  if (Number.isNaN(cursor.getTime()) || Number.isNaN(last.getTime())) return days

  while (cursor <= last && days.length < 366) {
    days.push(cursor.toISOString().slice(0, 10))
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }

  return days
}
