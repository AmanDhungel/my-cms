import type { NextRequest } from "next/server"

import { handleApiError, HttpError, ok, readJson } from "@/lib/api-response"
import { requireRole, requireUser } from "@/lib/auth/guards"
import { connectToDatabase } from "@/lib/mongodb"
import { logActivity } from "@/lib/activity"
import { notifySupervisors } from "@/lib/notify"
import { loadTicketForViewer } from "@/lib/tickets"
import { requestSchemaChecked } from "@/lib/validations/work"
import {
  REQUEST_STATUSES,
  WorkRequest,
  toRequestDTO,
  type RequestStatus,
} from "@/models/request"

export const runtime = "nodejs"

/** A ceiling, not a page: pending requests are meant to be decided. */
const MAX_PENDING = 1000
/** How many decided requests come along, most recent first. */
const DECIDED_SHOWN = 200

/** Employees see their own; owners and supervisors see the whole workspace. */
export async function GET(request: NextRequest) {
  try {
    const viewer = await requireUser()
    await connectToDatabase()

    const filter: Record<string, unknown> = { business: viewer.businessId }

    if (viewer.role === "employee") {
      filter.user = viewer.id
    }

    const status = request.nextUrl.searchParams.get("status")
    const only =
      status && REQUEST_STATUSES.includes(status as RequestStatus)
        ? (status as RequestStatus)
        : null

    // Newest first, on the (business, status, createdAt) index. An empty
    // list matches nothing, which is how a status filter skips a half.
    const newest = (statuses: RequestStatus[], limit: number) =>
      WorkRequest.find({ ...filter, status: { $in: statuses } })
        .sort({ createdAt: -1 })
        .limit(limit)
        .populate("user", "name")

    /*
     * Everything still waiting, always — it's the work on the owner's plate,
     * and the nav badge counts all of it. Decisions are history, so only the
     * most recent of those come along. (Sorting by status and capping the
     * lot used to let 200 approvals push every pending request off the end.)
     */
    const [pending, decided, tally] = await Promise.all([
      newest(!only || only === "pending" ? ["pending"] : [], MAX_PENDING),
      newest(
        only ? (only === "pending" ? [] : [only]) : ["approved", "rejected"],
        DECIDED_SHOWN
      ),
      // The cards above the list count everything, not just what is shown.
      Promise.all(
        (["pending", "approved", "rejected"] as const).map((one) =>
          WorkRequest.countDocuments({ ...filter, status: one })
        )
      ),
    ])

    return ok({
      requests: [...pending, ...decided].map(toRequestDTO),
      counts: {
        pending: tally[0],
        approved: tally[1],
        rejected: tally[2],
      },
    })
  } catch (error) {
    return handleApiError(error)
  }
}

/** Raised by the crew. Owners approve rather than request. */
export async function POST(request: Request) {
  try {
    const viewer = await requireRole("employee", "supervisor")
    const values = requestSchemaChecked.parse(await readJson(request))

    await connectToDatabase()

    // A material request can name a ticket, but only one the viewer can see.
    let ticketId: string | undefined
    if (values.kind === "material" && values.ticketId) {
      const ticket = await loadTicketForViewer(values.ticketId, viewer)
      ticketId = String(ticket._id)
    }

    // One open request of a kind at a time keeps a double submit — or an
    // impatient employee — from filling the owner's queue with duplicates.
    // This workspace's only: a request left pending in a workspace they
    // moved from isn't one this owner can decide.
    const open = await WorkRequest.findOne({
      business: viewer.businessId,
      user: viewer.id,
      kind: values.kind,
      status: "pending",
    })

    if (open) {
      throw new HttpError(
        409,
        `You already have a ${values.kind} request waiting for a decision`
      )
    }

    const created = await WorkRequest.create({
      business: viewer.businessId,
      user: viewer.id,
      kind: values.kind,
      message: values.message,
      startDate: values.kind === "leave" ? values.startDate : undefined,
      endDate: values.kind === "leave" ? values.endDate : undefined,
      amount: values.kind === "advance" ? values.amount : undefined,
      ticket: ticketId,
      status: "pending",
    })

    await created.populate("user", "name")

    await logActivity({
      businessId: viewer.businessId,
      action: "request_raised",
      actorId: viewer.id,
      actorName: viewer.name,
      subject: `a ${values.kind} request`,
      detail: values.message,
      targetKind: "request",
      targetId: created._id,
      href: "/dashboard/approvals",
    })

    await notifySupervisors({
      businessId: viewer.businessId,
      kind: "request_raised",
      title: `${viewer.name} raised a ${values.kind} request`,
      body: values.message,
      href: "/dashboard/approvals",
      actor: viewer.id,
    })

    return ok({ request: toRequestDTO(created) }, 201)
  } catch (error) {
    return handleApiError(error)
  }
}
