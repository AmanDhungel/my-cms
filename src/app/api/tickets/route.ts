import type { NextRequest } from "next/server"
import { Types } from "mongoose"

import { handleApiError, HttpError, ok, readJson } from "@/lib/api-response"
import { requireRole, requireUser } from "@/lib/auth/guards"
import { connectToDatabase } from "@/lib/mongodb"
import { dayKeyInZone, dayRangeInZone } from "@/lib/time"
import { ticketSchema } from "@/lib/validations/work"
import { loadCrew } from "@/lib/tickets"
import { getWorkspace } from "@/lib/workspace"
import { logActivity } from "@/lib/activity"
import { notifyUser } from "@/lib/notify"
import { windowOverlaps } from "@/lib/ticket-window"
import { Project } from "@/models/project"
import { Ticket, toTicketDTO } from "@/models/ticket"

export const runtime = "nodejs"

const SCOPES = [
  "today",
  "in_progress",
  "in_review",
  "upcoming",
  "done",
  "all",
  "mine",
] as const
type Scope = (typeof SCOPES)[number]

const CLOSED = ["done", "cancelled"]
/** A safety ceiling on open work, far past any real board. */
const MAX_OPEN = 2000
/** Finished and cancelled tickets sent along, most recent first. */
const CLOSED_SHOWN = 150

/**
 * Employees only ever see their own tickets — the filter is derived from the
 * session, never from a query parameter, so it can't be widened by the client.
 */
export async function GET(request: NextRequest) {
  try {
    const viewer = await requireUser()
    await connectToDatabase()

    const business = await getWorkspace(viewer)
    const params = request.nextUrl.searchParams
    const scope = asScope(params.get("scope"))

    const filter: Record<string, unknown> = { business: business._id }

    if (viewer.role === "employee") {
      filter.assignees = viewer.id
    } else {
      const assigneeId = params.get("assigneeId")
      if (assigneeId && Types.ObjectId.isValid(assigneeId)) {
        filter.assignees = assigneeId
      }
    }

    const projectId = params.get("projectId")
    if (projectId && Types.ObjectId.isValid(projectId)) {
      filter.project = projectId
    }

    if (scope === "mine") {
      // The viewer's own assignments, whatever their dates: the crew's
      // "My tickets" groups them into now / upcoming / past itself, with
      // the same helper the API uses to lock past ones.
      filter.assignees = viewer.id
    } else if (scope === "today") {
      // Every ticket whose window touches today — not only the ones that
      // start today. A job running from the 9th to the 30th is today's
      // work on every day in between.
      const { start, end } = dayRangeInZone(
        dayKeyInZone(new Date(), business.timeZone),
        business.timeZone
      )
      Object.assign(filter, windowOverlaps(start, end))
      filter.status = { $nin: ["cancelled"] }
    } else if (scope === "in_progress") {
      // Live work, whenever it was scheduled: an overrunning ticket from
      // yesterday still matters more than one starting tomorrow.
      filter.status = "in_progress"
    } else if (scope === "in_review") {
      filter.status = "in_review"
    } else if (scope === "upcoming") {
      filter.startAt = { $gte: new Date() }
      filter.status = { $in: ["pending", "in_progress", "blocked"] }
    } else if (scope === "done") {
      filter.status = { $in: ["done", "cancelled"] }
    }

    const populate = [
      { path: "assignees", select: "name" },
      { path: "project", select: "name" },
    ]
    const within = (extra: Record<string, unknown>) => ({ $and: [filter, extra] })
    const newestFirst = scope === "done" || scope === "mine"

    /*
     * Every open ticket, always: that is the work, and capping it used to
     * show the board the 200 *oldest* and drop today's. Closed ones are
     * history, so only the most recent come along. A scope that is already
     * one status, or a single day, is small and read as it is.
     */
    const [open, closed] = await Promise.all([
      Ticket.find(within({ status: { $nin: CLOSED } }))
        .sort(newestFirst ? { startAt: -1 } : { startAt: 1 })
        .limit(MAX_OPEN)
        .populate(populate),
      Ticket.find(within({ status: { $in: CLOSED } }))
        .sort({ startAt: -1 })
        .limit(CLOSED_SHOWN)
        .populate(populate),
    ])

    // What the cards above the board count: the whole scope, not the page.
    const [pendingOrLive, inReview, blocked, done, closedTotal] = await Promise.all([
      Ticket.countDocuments(within({ status: { $in: ["pending", "in_progress"] } })),
      Ticket.countDocuments(within({ status: "in_review" })),
      Ticket.countDocuments(within({ status: "blocked" })),
      Ticket.countDocuments(within({ status: "done" })),
      Ticket.countDocuments(within({ status: { $in: CLOSED } })),
    ])

    const tickets = newestFirst
      ? [...open, ...closed].sort((a, b) => b.startAt.getTime() - a.startAt.getTime())
      : [...open, ...closed]

    return ok({
      tickets: tickets.map((ticket) => toTicketDTO(ticket, viewer.id)),
      counts: { open: pendingOrLive, inReview, blocked, done },
      /** Closed tickets in this scope that weren't sent, oldest ones first. */
      closedHidden: Math.max(0, closedTotal - closed.length),
    })
  } catch (error) {
    return handleApiError(error)
  }
}

/** Owners and supervisors assign work; employees never create their own. */
export async function POST(request: Request) {
  try {
    const viewer = await requireRole("owner", "supervisor")
    const values = ticketSchema.parse(await readJson(request))

    await connectToDatabase()

    // Everyone on the crew has to belong to this workspace — otherwise an
    // owner could assign work into someone else's org by guessing an id.
    const crew = await loadCrew(values.assigneeIds, viewer.businessId)

    // Same scoping rule for the project: a guessed id can't reach another org.
    const project = await Project.findOne({
      _id: values.projectId,
      business: viewer.businessId,
    })

    if (!project) {
      throw new HttpError(422, "That project isn't in this workspace")
    }

    if (project.status === "archived") {
      throw new HttpError(422, "That project is archived")
    }

    const ticket = await Ticket.create({
      business: viewer.businessId,
      project: project._id,
      title: values.title,
      description: values.description,
      site: values.site,
      lat: values.lat,
      lng: values.lng,
      radiusM: values.radiusM,
      startAt: new Date(values.startAt),
      endAt: new Date(values.endAt),
      assignees: crew.map((member) => member._id),
      assignedBy: viewer.id,
      priority: values.priority,
      status: "pending",
    })

    await ticket.populate([
      { path: "assignees", select: "name" },
      { path: "project", select: "name" },
    ])

    await logActivity({
      businessId: viewer.businessId,
      action: "ticket_created",
      actorId: viewer.id,
      actorName: viewer.name,
      subject: values.title,
      detail: `${project.name} · ${values.site} · ${crew.map((m) => m.name).join(", ")}`,
      targetKind: "ticket",
      targetId: ticket._id,
      href: "/dashboard/tickets",
    })

    // Everyone put on it hears about it, except whoever did the assigning.
    await Promise.all(
      crew
        .filter((member) => String(member._id) !== viewer.id)
        .map((member) =>
          notifyUser({
            businessId: viewer.businessId,
            userId: member._id,
            kind: "ticket_assigned",
            title: `New ticket: ${values.title}`,
            body: `${project.name} · ${values.site}`,
            href: "/dashboard",
            actor: viewer.id,
            ticket: ticket._id,
          })
        )
    )

    return ok({ ticket: toTicketDTO(ticket, viewer.id) }, 201)
  } catch (error) {
    return handleApiError(error)
  }
}

function asScope(value: string | null): Scope {
  return SCOPES.includes(value as Scope) ? (value as Scope) : "all"
}
