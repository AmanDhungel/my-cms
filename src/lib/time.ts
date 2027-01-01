/**
 * Attendance is keyed by calendar day and judged against a shift, so both have
 * to be computed in the workspace's zone rather than the server's.
 */

/** Zones offered in organization settings. */
export const TIME_ZONES = [
  "Asia/Kathmandu",
  "Asia/Kolkata",
  "Asia/Dhaka",
  "Asia/Dubai",
  "Asia/Singapore",
  "Europe/London",
  "America/New_York",
  "UTC",
] as const

export function isValidTimeZone(zone: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/** "YYYY-MM-DD" for `date` as seen in `zone`. */
export function dayKeyInZone(date: Date, zone: string) {
  // "en-CA" formats as YYYY-MM-DD, which is exactly the key shape we store.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date)
}

/** Minutes past local midnight for `date` in `zone`. */
export function minutesIntoDay(date: Date, zone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date)

  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0")
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0")
  return hour * 60 + minute
}

/**
 * "08:00–17:00" (en dash, as the shift options are written) -> minute offsets.
 * A hyphen is accepted too, since hand-entered values drift.
 */
export function parseShift(shift?: string | null) {
  if (!shift) return null

  const match = shift.match(/^\s*(\d{1,2}):(\d{2})\s*[–—-]\s*(\d{1,2}):(\d{2})\s*$/)
  if (!match) return null

  const startMin = Number(match[1]) * 60 + Number(match[2])
  const endMin = Number(match[3]) * 60 + Number(match[4])
  return { startMin, endMin }
}

/**
 * How many minutes past the shift start (beyond the grace period) an arrival
 * was. 0 when on time, when there's no shift, or when the shift is unparseable.
 */
export function lateByMinutes(
  arrivedAt: Date,
  shift: string | null | undefined,
  zone: string,
  graceMin: number
) {
  const parsed = parseShift(shift)
  if (!parsed) return 0

  const arrived = minutesIntoDay(arrivedAt, zone)
  const late = arrived - (parsed.startMin + graceMin)
  return late > 0 ? late : 0
}

/** "14:32" in the workspace's zone. */
export function clockInZone(date: Date, zone: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date)
}

/** The zone's UTC offset, in ms, at a given instant. */
function offsetMsAt(instant: Date, zone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant)

  const at = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? "0")

  const asIfUtc = Date.UTC(
    at("year"),
    at("month") - 1,
    at("day"),
    at("hour"),
    at("minute"),
    at("second")
  )

  // Round to the second: formatToParts drops sub-second precision.
  return asIfUtc - Math.floor(instant.getTime() / 1000) * 1000
}

/**
 * Start and end instants of a "YYYY-MM-DD" key, as seen in `zone`.
 * Used to scope "today's tickets" queries to the workspace's calendar day.
 */
export function dayRangeInZone(dayKey: string, zone: string) {
  const [year, month, day] = dayKey.split("-").map(Number)
  const wallClock = Date.UTC(year, month - 1, day, 0, 0, 0, 0)

  // Solve instant = wallClock - offset(instant). One correction pass settles
  // it; a second covers the rare case of a DST change during that day.
  let start = new Date(wallClock - offsetMsAt(new Date(wallClock), zone))
  start = new Date(wallClock - offsetMsAt(start, zone))

  const nextDay = new Date(wallClock + 24 * 60 * 60 * 1000)
  let end = new Date(nextDay.getTime() - offsetMsAt(nextDay, zone))
  end = new Date(nextDay.getTime() - offsetMsAt(end, zone))

  return { start, end }
}

/**
 * The instant a wall-clock time on a day falls at in `zone` — `minutes` past
 * that day's midnight, which may run past 24h into the next day. Solved the
 * same way as `dayRangeInZone`, so a DST day still lands on the right hour.
 */
export function instantInZone(dayKey: string, minutes: number, zone: string) {
  const [year, month, day] = dayKey.split("-").map(Number)
  const wallClock = Date.UTC(year, month - 1, day, 0, minutes, 0, 0)

  let at = new Date(wallClock - offsetMsAt(new Date(wallClock), zone))
  at = new Date(wallClock - offsetMsAt(at, zone))
  return at
}

/**
 * When a day's shift starts and ends. One that ends at or before its start
 * (22:00–06:00) ends on the next calendar day — the day it belongs to is
 * still the one it started on.
 */
export function shiftWindow(
  dayKey: string,
  shift: { startMin: number; endMin: number },
  zone: string
) {
  const overnight = shift.endMin <= shift.startMin
  return {
    start: instantInZone(dayKey, shift.startMin, zone),
    end: instantInZone(dayKey, shift.endMin + (overnight ? 24 * 60 : 0), zone),
  }
}

/**
 * When a day left open is closed automatically (`due`), and the departure it
 * is given (`outAt`).
 *
 * Normally both are the shift's end — the next morning for one that runs past
 * midnight. A day opened after its shift had already ended is closed at its
 * own arrival once that calendar day is over: zero hours rather than a
 * departure before the arrival, and never while they may still be working.
 */
export function autoCloseOf(
  dayKey: string,
  inAt: Date,
  shift: { startMin: number; endMin: number },
  zone: string
) {
  const { end } = shiftWindow(dayKey, shift, zone)
  if (inAt.getTime() <= end.getTime()) return { outAt: end, due: end }

  const dayOver = dayRangeInZone(dayKey, zone).end
  return {
    outAt: inAt,
    due: new Date(Math.max(dayOver.getTime(), inAt.getTime())),
  }
}

/** Day keys are plain calendar dates, so UTC arithmetic can't drift them. */
export function addDaysToKey(dayKey: string, delta: number) {
  const [year, month, day] = dayKey.split("-").map(Number)
  return new Date(Date.UTC(year, month - 1, day + delta)).toISOString().slice(0, 10)
}

/**
 * A report's "from" / "to" filter, read in the workspace's zone. A bare
 * "YYYY-MM-DD" means that whole calendar day where the business is — not UTC
 * midnight, and not the server's own idea of the end of the day. Anything
 * else that parses as a date is taken as the instant it names.
 */
export function rangeBoundInZone(
  value: string | null | undefined,
  edge: "start" | "end",
  zone: string
) {
  if (!value) return null

  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const { start, end } = dayRangeInZone(value, zone)
    if (Number.isNaN(start.getTime())) return null
    // The last millisecond of the day, so `$lte` keeps meaning "on or before".
    return edge === "start" ? start : new Date(end.getTime() - 1)
  }

  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? null : new Date(parsed)
}

/** "8 min" / "1h 05m" — lateness reads badly as a raw minute count. */
export function formatMinutes(total: number) {
  if (total < 60) return `${total} min`
  const hours = Math.floor(total / 60)
  const minutes = total % 60
  return minutes === 0 ? `${hours}h` : `${hours}h ${String(minutes).padStart(2, "0")}m`
}
