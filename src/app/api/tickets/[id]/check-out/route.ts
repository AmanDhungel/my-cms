import { fail, handleApiError, HttpError, ok, readJson } from "@/lib/api-response"
import { requireRole } from "@/lib/auth/guards"
import { logActivity } from "@/lib/activity"
import { markDeparture } from "@/lib/attendance"
import { distanceInMetres, formatDistance } from "@/lib/geo"
import { notifySupervisors } from "@/lib/notify"
import { connectToDatabase } from "@/lib/mongodb"
import { dayKeyInZone } from "@/lib/time"
import { loadTicketForViewer } from "@/lib/tickets"
import { checkInSchema } from "@/lib/validations/work"
import { OVERTIME_REASON_MESSAGE, departureOvertime, shiftOnDay } from "@/lib/overtime"
import { getWorkspace } from "@/lib/workspace"
import { CheckIn, toCheckInDTO } from "@/models/check-in"
import { toAttendanceDTO } from "@/models/attendance"
import { Ticket, toTicketDTO } from "@/models/ticket"
import { User } from "@/models/user"
import { enforceLimit } from "@/lib/security/rate-limit"

export const runtime = "nodejs"

/**
 * Departure. Leaving does not complete the ticket — someone can come back to it
 * later — so the status only moves when the assignee says it's done.
 */
export async function POST(
  request: Request,
  ctx: RouteContext<"/api/tickets/[id]/check-out">
) {
  try {
    const viewer = await requireRole("employee", "supervisor")
    await enforceLimit("checkIn", viewer.id)
    const { id } = await ctx.params
    const values = checkInSchema.parse(await readJson(request))

    await connectToDatabase()

    const ticket = await loadTicketForViewer(id, viewer)

    // Guards a double submit from the other direction, again per person.
    const mine = (ticket.openCheckIns ?? []).find(
      (entry) => String(entry.user) === viewer.id
    )

    if (!mine) {
      throw new HttpError(409, "You aren't checked in to this ticket")
    }

    const distanceM = distanceInMetres(
      { lat: values.lat, lng: values.lng },
      { lat: ticket.lat, lng: ticket.lng }
    )
    const insideFence = distanceM <= ticket.radiusM
    const at = new Date()

    const [business, me] = await Promise.all([
      getWorkspace(viewer),
      User.findById(viewer.id).select("shift week"),
    ])

    // Leaving after the shift end (or on a rest day) is overtime, decided
    // here with the server's clock. Leaving early is not. Judged against the
    // shift this visit belongs to, so a check-out at 00:30 after a day shift
    // counts as late rather than as early for tomorrow.
    const overtime = departureOvertime(
      mine.at,
      at,
      (day) => shiftOnDay(day, me, business),
      business.timeZone
    )
    const late = overtime.late
    if (late && !values.overtimeReason) {
      return fail(OVERTIME_REASON_MESSAGE, 422, {
        overtimeReason: [OVERTIME_REASON_MESSAGE],
      })
    }
    const overtimeMinutes = overtime.minutes

    /*
     * One conditional write closes the visit: it only matches while this
     * person is still on the ticket, so a double tap gets through once and
     * the record, attendance and notifications are written only for that one.
     */
    const closed = await Ticket.findOneAndUpdate(
      { _id: ticket._id, business: ticket.business, "openCheckIns.user": viewer.id },
      { $pull: { openCheckIns: { user: viewer.id } }, $set: { checkedOutAt: at } },
      { new: true }
    )

    if (!closed) {
      throw new HttpError(409, "You aren't checked in to this ticket")
    }

    let entry
    try {
      entry = await CheckIn.create({
        business: ticket.business,
        ticket: ticket._id,
        user: viewer.id,
        type: "out",
        at,
        lat: values.lat,
        lng: values.lng,
        accuracyM: values.accuracyM,
        distanceM,
        insideFence,
        reason: insideFence ? undefined : values.reason,
        ...(late
          ? { overtime: true, overtimeReason: values.overtimeReason, overtimeMinutes }
          : {}),
      })
    } catch (error) {
      // Put the visit back rather than close it with no record of leaving.
      await Ticket.updateOne(
        { _id: ticket._id, "openCheckIns.user": { $ne: viewer.id } },
        { $push: { openCheckIns: { user: viewer.id, at: mine.at } } }
      )
      throw error
    }

    // The visit closes the day it was opened on — the check-in's day — not
    // whichever calendar day it happens to be now.
    const attendance = await markDeparture({
      businessId: ticket.business,
      userId: viewer.id,
      at,
      source: "derived",
      day: dayKeyInZone(mine.at, business.timeZone),
    })

    if (late && attendance) {
      attendance.overtime = true
      attendance.overtimeReason = values.overtimeReason
      attendance.overtimeMinutes = Math.max(attendance.overtimeMinutes ?? 0, overtimeMinutes)
      await attendance.save()
    }

    await closed.populate([
      { path: "assignees", select: "name" },
      { path: "project", select: "name" },
    ])

    await logActivity({
      businessId: ticket.business,
      action: "ticket_checked_out",
      actorId: viewer.id,
      actorName: viewer.name,
      subject: ticket.title,
      detail: insideFence
        ? ticket.site
        : `${ticket.site} · left from ${formatDistance(distanceM)} away`,
      targetKind: "ticket",
      targetId: ticket._id,
      href: "/dashboard/tickets",
      at,
    })

    await notifySupervisors({
      businessId: ticket.business,
      kind: "check_out",
      title: `${viewer.name} checked out of ${ticket.site}`,
      body: insideFence
        ? ticket.title
        : `${ticket.title} · left from ${formatDistance(distanceM)} away`,
      href: "/dashboard/tickets",
      actor: viewer.id,
      ticket: ticket._id,
    })

    return ok(
      {
        ticket: toTicketDTO(closed, viewer.id),
        checkIn: toCheckInDTO(entry),
        // Null only if the day this visit opened has no attendance row,
        // which a check-in always creates.
        attendance: attendance ? toAttendanceDTO(attendance) : null,
      },
      201
    )
  } catch (error) {
    return handleApiError(error)
  }
}
