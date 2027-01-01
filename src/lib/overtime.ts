import {
  addDaysToKey,
  dayKeyInZone,
  minutesIntoDay,
  parseShift,
  shiftWindow,
} from "@/lib/time"
import { restsOn, shiftOn } from "@/lib/week-server"

/**
 * Overtime: checking in to a ticket outside somebody's shift.
 *
 * `classifyOvertime` is the only place that decides it. The API calls it with
 * its own clock and the shift it resolved itself — a client never says
 * whether something was overtime.
 */

/** The hours expected today, as minutes past local midnight. */
export type ShiftToday =
  | { kind: "work"; startMin: number; endMin: number }
  /** A rest day in their week: any work at all is outside the shift. */
  | { kind: "off" }
  /** No hours set anywhere, so nothing can be outside them. */
  | null

export type Overtime = {
  overtime: boolean
  /**
   * How far outside the shift `now` is, in minutes: before the start, or past
   * the end. 0 on a rest day, which has no shift to measure from, and 0 when
   * inside the shift.
   */
  minutes: number
  when: "before" | "after" | "off" | null
}

export function classifyOvertime(
  now: Date,
  shift: ShiftToday,
  timeZone: string
): Overtime {
  if (shift === null) return { overtime: false, minutes: 0, when: null }
  if (shift.kind === "off") return { overtime: true, minutes: 0, when: "off" }

  const at = minutesIntoDay(now, timeZone)
  const { startMin, endMin } = shift

  if (startMin < endMin) {
    if (at < startMin) return { overtime: true, minutes: startMin - at, when: "before" }
    if (at > endMin) return { overtime: true, minutes: at - endMin, when: "after" }
    return { overtime: false, minutes: 0, when: null }
  }

  // A shift that runs past midnight (22:00–06:00): inside is either side of it.
  if (at >= startMin || at <= endMin) return { overtime: false, minutes: 0, when: null }
  const after = at - endMin
  const before = startMin - at
  return after <= before
    ? { overtime: true, minutes: after, when: "after" }
    : { overtime: true, minutes: before, when: "before" }
}

/**
 * The shift that applies to someone at an instant: their own week, else the
 * workspace's, else their standing shift — the same resolution attendance
 * uses (week-server.ts).
 */
export function shiftToday(
  at: Date,
  member: { week?: unknown; shift?: string | null } | null | undefined,
  business: { week?: unknown } | null | undefined,
  timeZone: string
): ShiftToday {
  return shiftOnDay(dayKeyInZone(at, timeZone), member, business)
}

/** The same, for a calendar day ("YYYY-MM-DD" in the workspace's zone). */
export function shiftOnDay(
  day: string,
  member: { week?: unknown; shift?: string | null } | null | undefined,
  business: { week?: unknown } | null | undefined
): ShiftToday {
  if (restsOn(day, member, business)) return { kind: "off" }
  const parsed = parseShift(shiftOn(day, member, business))
  return parsed ? { kind: "work", ...parsed } : null
}

const NO_OVERTIME: Overtime = { overtime: false, minutes: 0, when: null }

/**
 * Leaving a visit, judged against the shift the visit belongs to rather than
 * the calendar day it happens to end on.
 *
 * That shift is the one on the day of the check-in — or the night before's,
 * when that one runs past midnight and was still on at check-in. Measured in
 * instants, so leaving at 00:30 after a 09:00–17:00 day reads as 7½ hours
 * past the end, where minutes-past-midnight would call it early for tomorrow.
 */
export function classifyDeparture(
  checkedInAt: Date,
  now: Date,
  shiftFor: (day: string) => ShiftToday,
  timeZone: string
): Overtime {
  const day = dayKeyInZone(checkedInAt, timeZone)
  const arrived = checkedInAt.getTime()

  const before = addDaysToKey(day, -1)
  const lastNight = shiftFor(before)
  const carried =
    lastNight?.kind === "work" ? shiftWindow(before, lastNight, timeZone) : null

  let window: { start: Date; end: Date }
  if (carried && carried.start.getTime() <= arrived && arrived < carried.end.getTime()) {
    window = carried
  } else {
    const shift = shiftFor(day)
    if (shift === null) return NO_OVERTIME
    if (shift.kind === "off") return { overtime: true, minutes: 0, when: "off" }
    window = shiftWindow(day, shift, timeZone)
  }

  // Whole minutes, the way the clock-face version counts them: 17:00:59 is
  // not yet past a 17:00 end, 17:01 is.
  const past = Math.floor((now.getTime() - window.end.getTime()) / 60_000)
  if (past > 0) return { overtime: true, minutes: past, when: "after" }

  const early = Math.ceil((window.start.getTime() - now.getTime()) / 60_000)
  if (early > 0) return { overtime: true, minutes: early, when: "before" }

  return NO_OVERTIME
}

/**
 * What a departure adds to the day's overtime. Leaving after the shift's end
 * counts the minutes past it; on a rest day there is no end to measure from,
 * so it is the length of the visit. Leaving early is not overtime.
 */
export function departureOvertime(
  checkedInAt: Date,
  now: Date,
  shiftFor: (day: string) => ShiftToday,
  timeZone: string
) {
  const judged = classifyDeparture(checkedInAt, now, shiftFor, timeZone)
  if (judged.when === "after") return { late: true, minutes: judged.minutes }
  if (judged.when === "off") {
    return {
      late: true,
      minutes: Math.max(0, Math.round((now.getTime() - checkedInAt.getTime()) / 60_000)),
    }
  }
  return { late: false, minutes: 0 }
}

/** How the crew is asked, and what the API says when the reason is missing. */
export const OVERTIME_REASON_MESSAGE =
  "You're outside your shift. Say why you're working now."
