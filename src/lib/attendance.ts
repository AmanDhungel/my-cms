import type { QueryFilter, Types } from "mongoose"

import { HttpError } from "@/lib/api-response"
import {
  addDaysToKey,
  autoCloseOf,
  dayKeyInZone,
  lateByMinutes,
  parseShift,
} from "@/lib/time"
import {
  Attendance,
  LATE_GRACE_MIN,
  type AttendanceDocument,
  type AttendanceSource,
  type AwayReason,
  type ShiftPlace,
} from "@/models/attendance"

type Mark = {
  businessId: string | Types.ObjectId
  userId: string | Types.ObjectId
  at: Date
  source: AttendanceSource
  shift?: string | null
  timeZone: string
  /**
   * Where the day was opened from, when the workspace has an office to
   * measure against. Only ever sent by Start shift; a ticket check-in that
   * opens the day carries none of it.
   */
  place?: {
    place: ShiftPlace
    distanceM: number
    lat: number
    lng: number
    accuracyM?: number
    reason?: AwayReason
    note?: string
  }
}

/**
 * Attendance is reconciled from two inputs: the employee pressing Start/End
 * shift ("manual") and their ticket check-ins ("derived"). Manual always wins;
 * between derived events the earliest arrival and the latest departure win.
 *
 * Every write is guarded by the same condition it depends on, so two check-ins
 * landing at once can't lose one another's update.
 */
export async function markArrival({
  businessId,
  userId,
  at,
  source,
  shift,
  timeZone,
  place,
}: Mark) {
  const day = dayKeyInZone(at, timeZone)
  const record = await ensureDay({ businessId, userId, day, shift })

  const guard: QueryFilter<AttendanceDocument> =
    source === "manual"
      ? {
          $or: [
            { inAt: { $exists: false } },
            { inAt: null },
            { inSource: "derived" },
            { inAt: { $gt: at } },
          ],
        }
      : {
          inSource: { $ne: "manual" },
          $or: [{ inAt: { $exists: false } }, { inAt: null }, { inAt: { $gt: at } }],
        }

  const lateBy = lateByMinutes(at, shift, timeZone, LATE_GRACE_MIN)

  await Attendance.updateOne(
    { _id: record._id, ...guard },
    {
      $set: {
        inAt: at,
        inSource: source,
        lateByMin: lateBy,
        // Written with the arrival it belongs to, under the same guard, so a
        // losing race can't leave a distance from one press on another's time.
        ...(place
          ? {
              inPlace: place.place,
              inDistanceM: place.distanceM,
              inLat: place.lat,
              inLng: place.lng,
              inAccuracyM: place.accuracyM,
              inReason: place.reason,
              inNote: place.note,
            }
          : {}),
        // An approved leave day keeps its status; nothing else overrides it.
        ...(record.status === "leave" ? {} : { status: lateBy > 0 ? "late" : "present" }),
      },
    }
  )

  return Attendance.findById(record._id).orFail()
}

type Departure = Omit<Mark, "shift" | "timeZone" | "place"> & {
  /**
   * The day being closed: the one the visit or shift was opened on, which
   * is not the calendar day of `at` once work runs past midnight.
   */
  day: string
  place?: Omit<NonNullable<Mark["place"]>, "reason" | "note">
}

/**
 * Closes a day somebody opened. It never opens one: with no arrival on that
 * day there is nothing to close, and creating the row here is what used to
 * leave a "present" day with no start after a check-out past midnight. Null
 * when there is no such day.
 */
export async function markDeparture({
  businessId,
  userId,
  at,
  source,
  day,
  place,
}: Departure) {
  const record = await Attendance.findOne({
    business: businessId,
    user: userId,
    day,
    inAt: { $ne: null },
  })
  if (!record) return null

  const guard: QueryFilter<AttendanceDocument> =
    source === "manual"
      ? {
          $or: [
            { outAt: { $exists: false } },
            { outAt: null },
            { outSource: "derived" },
            { outAt: { $lt: at } },
          ],
        }
      : {
          outSource: { $ne: "manual" },
          $or: [
            { outAt: { $exists: false } },
            { outAt: null },
            { outAt: { $lt: at } },
          ],
        }

  await Attendance.updateOne(
    { _id: record._id, ...guard },
    {
      $set: {
        outAt: at,
        outSource: source,
        // Written with the departure it belongs to, under the same guard, so
        // a losing race cannot leave one press’s distance on another’s time.
        ...(place
          ? {
              outPlace: place.place,
              outDistanceM: place.distanceM,
              outLat: place.lat,
              outLng: place.lng,
              outAccuracyM: place.accuracyM,
            }
          : {}),
      },
    }
  )

  return Attendance.findById(record._id).orFail()
}

/**
 * Upserts the day row. The unique (business, user, day) index is what makes
 * this safe: a racing insert loses with a duplicate-key error and we read the
 * winner.
 *
 * Scoped by workspace, so someone who moved here never lands on a row they
 * left behind in their old one. Until scripts/migrate-attendance-keys.mjs has
 * swapped the old (user, day) index out, that same move can still collide
 * with the old row; it is refused rather than written into the other
 * workspace.
 */
async function ensureDay({
  businessId,
  userId,
  day,
  shift,
}: {
  businessId: string | Types.ObjectId
  userId: string | Types.ObjectId
  day: string
  shift?: string | null
}) {
  const key = { business: businessId, user: userId, day }
  try {
    return await Attendance.findOneAndUpdate(
      key,
      {
        $setOnInsert: {
          business: businessId,
          user: userId,
          day,
          shift: shift ?? null,
          status: "present",
          lateByMin: 0,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).orFail()
  } catch (error) {
    if (!isDuplicateKey(error)) throw error
    const winner = await Attendance.findOne(key)
    if (winner) return winner
    throw new HttpError(
      409,
      "This day is already recorded under your previous workspace. Ask your owner to look at it."
    )
  }
}

export function isDuplicateKey(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code: unknown }).code === 11000
  )
}

/**
 * Closes days that were opened but never ended, once the person's shift is
 * over. There's no scheduler here, so this runs lazily whenever attendance is
 * read — which is the moment anyone would notice the day still hanging open.
 *
 * Manual and derived departures are left alone; this only fills the gap.
 */
export async function autoCloseFinishedShifts({
  businessId,
  userId,
  fallbackShift,
  timeZone,
  also,
}: {
  businessId: string | Types.ObjectId
  userId: string | Types.ObjectId
  fallbackShift?: string | null
  timeZone: string
  also?: DayRange
}) {
  await autoCloseFinishedShiftsFor(businessId, [{ userId, fallbackShift }], timeZone, also)
}

/** How far back every read looks for days left open. */
const RECENT_DAYS = 45

type DayRange = { from: string; to: string }

/**
 * The same, for a whole crew at once: one read for everyone's open days
 * instead of one per person (the crew view used to make one per member).
 *
 * Only recent days — plus `also`, the day or month actually being read — so
 * a busy workspace isn't rescanned back to its first day on every visit. The
 * (business, user, day) index answers it.
 */
export async function autoCloseFinishedShiftsFor(
  businessId: string | Types.ObjectId,
  people: { userId: string | Types.ObjectId; fallbackShift?: string | null }[],
  timeZone: string,
  also?: DayRange
) {
  if (people.length === 0) return
  const fallbackOf = new Map(people.map((one) => [String(one.userId), one.fallbackShift]))

  const since = addDaysToKey(dayKeyInZone(new Date(), timeZone), -RECENT_DAYS)

  const open = await Attendance.find({
    business: businessId,
    user: people.length === 1 ? people[0].userId : { $in: people.map((one) => one.userId) },
    $or: [
      { day: { $gte: since } },
      ...(also ? [{ day: { $gte: also.from, $lte: also.to } }] : []),
    ],
    inAt: { $ne: null },
    outAt: { $exists: false },
  })

  const now = Date.now()

  for (const record of open) {
    // The row's own snapshot wins: editing someone's shift shouldn't rewrite
    // how a day that already happened gets closed.
    const parsed = parseShift(record.shift ?? fallbackOf.get(String(record.user)))
    if (!parsed || !record.inAt) continue

    const close = autoCloseOf(record.day, record.inAt, parsed, timeZone)
    if (close.due.getTime() > now) continue

    await Attendance.updateOne(
      { _id: record._id, outAt: { $exists: false } },
      { $set: { outAt: close.outAt, outSource: "auto" } }
    )
  }
}
