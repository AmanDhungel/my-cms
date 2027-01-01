import {
  Schema,
  model,
  models,
  type HydratedDocument,
  type InferSchemaType,
  type Model,
} from "mongoose"

import {
  ATTENDANCE_SOURCES,
  ATTENDANCE_STATUSES,
  AWAY_REASONS,
  LATE_GRACE_MIN,
  SHIFT_PLACES,
  type AttendanceSource,
  type AttendanceStatus,
  type AwayReason,
  type ShiftPlace,
} from "@/lib/work-constants"

export {
  ATTENDANCE_SOURCES,
  ATTENDANCE_STATUSES,
  AWAY_REASONS,
  LATE_GRACE_MIN,
  SHIFT_PLACES,
  type AttendanceSource,
  type AttendanceStatus,
  type AwayReason,
  type ShiftPlace,
}

const attendanceSchema = new Schema(
  {
    business: { type: Schema.Types.ObjectId, ref: "Business", required: true },
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },

    /** "YYYY-MM-DD" in the workspace's time zone, not the server's. */
    day: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },

    inAt: { type: Date },
    outAt: { type: Date },

    /**
     * "manual" means the employee pressed Start/End shift; "derived" means it
     * came from a ticket check-in. Manual always wins on reconcile.
     */
    inSource: { type: String, enum: ATTENDANCE_SOURCES },
    outSource: { type: String, enum: ATTENDANCE_SOURCES },

    status: {
      type: String,
      required: true,
      enum: ATTENDANCE_STATUSES,
      default: "present",
    },
    lateByMin: { type: Number, default: 0, min: 0 },

    /**
     * Where the day was opened from, measured against the office at the time.
     * Absent on a workspace that has never pinned one.
     */
    inPlace: { type: String, enum: SHIFT_PLACES },
    inDistanceM: { type: Number, min: 0 },
    inLat: { type: Number, min: -90, max: 90 },
    inLng: { type: Number, min: -180, max: 180 },
    inAccuracyM: { type: Number, min: 0 },
    /** Required by the API when the distance puts them outside the outer ring. */
    inReason: { type: String, enum: AWAY_REASONS },
    inNote: { type: String, trim: true, maxlength: 500 },

    /**
     * Where the day was closed from. Recorded best-effort: ending a shift is
     * never refused and never asks for a reason, so a phone that will not give
     * a fix simply leaves these empty.
     */
    outPlace: { type: String, enum: SHIFT_PLACES },
    outDistanceM: { type: Number, min: 0 },
    outLat: { type: Number, min: -90, max: 90 },
    outLng: { type: Number, min: -180, max: 180 },
    outAccuracyM: { type: Number, min: 0 },

    /** Snapshot, so editing someone's shift doesn't rewrite their history. */
    shift: { type: String, trim: true, maxlength: 32 },

    /**
     * A ticket check-in or check-out outside the shift that day (see
     * lib/overtime.ts). Absent on every day before overtime existed, which
     * reads as "no overtime" — no migration.
     */
    overtime: { type: Boolean },
    /** The most recent reason given for it that day. */
    overtimeReason: { type: String, trim: true, maxlength: 500 },
    /** Minutes worked past the shift end, the longest of the day's check-outs. */
    overtimeMinutes: { type: Number, min: 0 },
  },
  { timestamps: true }
)

// One row per person per day *per workspace*: someone who moves between
// workspaces keeps each one's history apart. This replaced a unique
// { user, day } — scripts/migrate-attendance-keys.mjs drops that one, and the
// code works with or without it still in place.
attendanceSchema.index({ business: 1, user: 1, day: 1 }, { unique: true })
attendanceSchema.index({ business: 1, day: -1 })

export type AttendanceDocument = InferSchemaType<typeof attendanceSchema>

export const Attendance: Model<AttendanceDocument> =
  (models.Attendance as Model<AttendanceDocument>) ??
  model<AttendanceDocument>("Attendance", attendanceSchema)

export type AttendanceDTO = {
  id: string
  day: string
  inAt: string | null
  outAt: string | null
  inSource: AttendanceSource | null
  outSource: AttendanceSource | null
  status: AttendanceStatus
  lateByMin: number
  shift: string | null
  inPlace: ShiftPlace | null
  inDistanceM: number | null
  inLat: number | null
  inLng: number | null
  inAccuracyM: number | null
  inReason: AwayReason | null
  inNote: string | null
  outPlace: ShiftPlace | null
  outDistanceM: number | null
  outLat: number | null
  outLng: number | null
  outAccuracyM: number | null
  overtime: boolean
  overtimeReason: string | null
  overtimeMinutes: number
}

export function toAttendanceDTO(
  record: HydratedDocument<AttendanceDocument>
): AttendanceDTO {
  return {
    id: String(record._id),
    day: record.day,
    inAt: record.inAt ? record.inAt.toISOString() : null,
    outAt: record.outAt ? record.outAt.toISOString() : null,
    inSource: record.inSource ?? null,
    outSource: record.outSource ?? null,
    status: record.status,
    lateByMin: record.lateByMin ?? 0,
    shift: record.shift ?? null,
    inPlace: (record.inPlace as ShiftPlace) ?? null,
    inDistanceM: record.inDistanceM ?? null,
    inLat: record.inLat ?? null,
    inLng: record.inLng ?? null,
    inAccuracyM: record.inAccuracyM ?? null,
    inReason: (record.inReason as AwayReason) ?? null,
    inNote: record.inNote ?? null,
    outPlace: (record.outPlace as ShiftPlace) ?? null,
    outDistanceM: record.outDistanceM ?? null,
    outLat: record.outLat ?? null,
    outLng: record.outLng ?? null,
    outAccuracyM: record.outAccuracyM ?? null,
    overtime: record.overtime ?? false,
    overtimeReason: record.overtimeReason ?? null,
    overtimeMinutes: record.overtimeMinutes ?? 0,
  }
}
