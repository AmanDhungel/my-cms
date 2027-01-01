import type { Types } from "mongoose"

import { clip, clipOptional } from "@/lib/clip"
import { Activity } from "@/models/activity"
import type { ActivityAction, ActivityTarget } from "@/lib/work-constants"

type Id = string | Types.ObjectId

export type ActivityEvent = {
  businessId: Id
  action: ActivityAction
  /** Who did it, and their name at the time. */
  actorId: Id
  actorName: string
  subject: string
  detail?: string
  from?: string
  to?: string
  targetKind?: ActivityTarget
  targetId?: Id
  href?: string
  /** Defaults to now; pass it when the event has its own timestamp. */
  at?: Date
}

/**
 * Records something that already happened. Like `notifyUser`, a failure here
 * is logged and swallowed — an audit row must never roll back the check-in or
 * status change that produced it.
 *
 * Text is cut to the model's limits here, once, so no caller can lose its row
 * to a long ticket title or a 1,000-character request message.
 */
export async function logActivity(event: ActivityEvent) {
  try {
    await Activity.create({
      business: event.businessId,
      action: event.action,
      actor: event.actorId,
      actorName: clip(event.actorName, 120),
      subject: clip(event.subject, 200),
      detail: clipOptional(event.detail, 500),
      from: clipOptional(event.from, 40),
      to: clipOptional(event.to, 40),
      targetKind: event.targetKind,
      targetId: event.targetId,
      href: clipOptional(event.href, 200),
      at: event.at ?? new Date(),
    })
  } catch (error) {
    console.error("[activity]", error)
  }
}
