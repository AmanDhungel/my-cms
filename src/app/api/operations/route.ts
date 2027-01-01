import type { NextRequest } from "next/server"

import { handleApiError, ok, readJson } from "@/lib/api-response"
import { requireRole } from "@/lib/auth/guards"
import { logActivity } from "@/lib/activity"
import { connectToDatabase } from "@/lib/mongodb"
import {
  OPERATION_POPULATE,
  describeOperation,
  hrefFor,
  scopedCustomer,
  scopedProject,
} from "@/lib/operations-server"
import { loadCrew } from "@/lib/tickets"
import { operationSchema } from "@/lib/validations/operations"
import { Operation, toOperationDTO } from "@/models/operation"
import {
  OPERATION_KINDS,
  type OperationKind,
  type OperationStatus,
} from "@/lib/work-constants"

export const runtime = "nodejs"

/** A safety ceiling on scheduled work, far past any real list. */
const MAX_OPEN = 2000
/** Closed entries sent along, most recent first. */
const CLOSED_SHOWN = 300

/**
 * One kind's list, or every kind at once when no `kind` is given — which is
 * what the calendar asks for. Owners and supervisors both; this is the work
 * they plan between them.
 */
export async function GET(request: NextRequest) {
  try {
    const viewer = await requireRole("owner", "supervisor")
    await connectToDatabase()

    const params = request.nextUrl.searchParams
    const filter: Record<string, unknown> = { business: viewer.businessId }

    const kind = params.get("kind")
    if (kind && OPERATION_KINDS.includes(kind as OperationKind)) {
      filter.kind = kind
    }

    const status = params.get("status")
    if (status === "scheduled" || status === "done" || status === "cancelled") {
      filter.status = status as OperationStatus
    }

    // The calendar asks for a window; the lists ask for everything.
    const from = params.get("from")
    const to = params.get("to")
    if (from || to) {
      filter.startAt = {
        ...(from ? { $gte: new Date(from) } : {}),
        ...(to ? { $lt: new Date(to) } : {}),
      }
    }

    /*
     * Everything still scheduled, always — capping the whole list by start
     * date used to keep the 500 oldest and drop what is coming up. Done and
     * cancelled entries are history, so only the most recent come along;
     * `counts` says how many there are in all.
     */
    const within = (extra: Record<string, unknown>) => ({ $and: [filter, extra] })
    const [open, closed, done, cancelled] = await Promise.all([
      Operation.find(within({ status: "scheduled" }))
        .sort({ startAt: 1 })
        .limit(MAX_OPEN)
        .populate(OPERATION_POPULATE),
      Operation.find(within({ status: { $in: ["done", "cancelled"] } }))
        .sort({ startAt: -1 })
        .limit(CLOSED_SHOWN)
        .populate(OPERATION_POPULATE),
      Operation.countDocuments(within({ status: "done" })),
      Operation.countDocuments(within({ status: "cancelled" })),
    ])

    return ok({
      operations: [...open, ...closed].map(toOperationDTO),
      counts: { scheduled: open.length, done, cancelled },
    })
  } catch (error) {
    return handleApiError(error)
  }
}

export async function POST(request: Request) {
  try {
    const viewer = await requireRole("owner", "supervisor")
    const values = operationSchema.parse(await readJson(request))

    await connectToDatabase()

    // Everything referenced has to belong to this workspace — otherwise a
    // guessed id would reach into somebody else's.
    const [crew, customer, project] = await Promise.all([
      values.assigneeIds.length
        ? loadCrew(values.assigneeIds, viewer.businessId)
        : [],
      scopedCustomer(values.customerId, viewer.businessId),
      scopedProject(values.projectId, viewer.businessId),
    ])

    const entry = await Operation.create({
      business: viewer.businessId,
      kind: values.kind,
      title: values.title,
      details: values.details,
      startAt: new Date(values.startAt),
      endAt: values.endAt ? new Date(values.endAt) : undefined,
      allDay: values.allDay,
      status: values.status,
      priority: values.priority,
      assignees: crew.map((member) => member._id),
      customer: customer?._id,
      project: project?._id,
      location: values.location,
      completedAt: values.status === "done" ? new Date() : undefined,
      createdBy: viewer.id,
    })

    await entry.populate(OPERATION_POPULATE)

    await logActivity({
      businessId: viewer.businessId,
      action: "operation_created",
      actorId: viewer.id,
      actorName: viewer.name,
      subject: values.title,
      detail: describeOperation(values.kind, values.startAt, values.location),
      targetKind: "operation",
      targetId: entry._id,
      href: hrefFor(values.kind),
    })

    return ok({ operation: toOperationDTO(entry) }, 201)
  } catch (error) {
    return handleApiError(error)
  }
}
