/**
 * Enums shared by the models, the validators and the UI. They live outside
 * `src/models` because importing a *value* from a model file drags mongoose
 * into the client bundle; importing a type from one does not.
 */

/**
 * The ticket lifecycle. "blocked" is a flag on work already under way rather
 * than a stage of its own, which is why the board shows four columns and
 * draws blocked cards inside "In progress".
 */
export const TICKET_STATUSES = [
  "pending",
  "in_progress",
  "in_review",
  "blocked",
  "done",
  "cancelled",
] as const
export type TicketStatus = (typeof TICKET_STATUSES)[number]

export const TICKET_PRIORITIES = ["normal", "high", "critical"] as const
export type TicketPriority = (typeof TICKET_PRIORITIES)[number]

/** Radius the owner gets if they don't set one, in metres. */
export const DEFAULT_RADIUS_M = 50

export const CHECK_IN_TYPES = ["in", "out"] as const
export type CheckInType = (typeof CHECK_IN_TYPES)[number]

export const ATTENDANCE_STATUSES = [
  "present",
  "late",
  "leave",
  "absent",
] as const
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number]

/**
 * "manual" is the employee pressing Start/End shift, "derived" comes from a
 * ticket check-in, and "auto" is the system closing a day at the end of the
 * shift because nobody closed it themselves.
 */
export const ATTENDANCE_SOURCES = ["manual", "derived", "auto"] as const
export type AttendanceSource = (typeof ATTENDANCE_SOURCES)[number]

/** Minutes after shift start that still count as on time. */
export const LATE_GRACE_MIN = 10

export const REQUEST_KINDS = ["leave", "advance", "material"] as const
export type RequestKind = (typeof REQUEST_KINDS)[number]

export const REQUEST_STATUSES = ["pending", "approved", "rejected"] as const
export type RequestStatus = (typeof REQUEST_STATUSES)[number]

export const PROJECT_STATUSES = ["active", "archived"] as const
export type ProjectStatus = (typeof PROJECT_STATUSES)[number]

export const NOTIFICATION_KINDS = [
  "check_in",
  "check_out",
  "ticket_blocked",
  "ticket_in_review",
  "ticket_done",
  "ticket_assigned",
  "request_raised",
  "request_decided",
  "member_joined",
] as const
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number]

export const MEMBER_STATUSES = ["active", "removed"] as const
export type MemberStatus = (typeof MEMBER_STATUSES)[number]

/** How long before a ticket starts that its check-in becomes available. */
export const CHECK_IN_OPENS_MIN = 10

/**
 * How an item is counted. Stock is meaningless without it — "12" of a cable
 * could be twelve reels or twelve metres.
 */
export const ITEM_UNITS = [
  "pcs",
  "box",
  "set",
  "pair",
  "kg",
  "g",
  "l",
  "m",
  "roll",
] as const
export type ItemUnit = (typeof ITEM_UNITS)[number]

/**
 * Where a bill's lines came from. A custom bill is typed by hand; an
 * inventory bill draws its lines — and its prices — from stock, and selling
 * one moves that stock.
 */
export const BILL_SOURCES = ["custom", "inventory"] as const
export type BillSource = (typeof BILL_SOURCES)[number]

/** A bill is never deleted. Voiding one puts any stock it took back. */
export const BILL_STATUSES = ["issued", "void"] as const
export type BillStatus = (typeof BILL_STATUSES)[number]

/**
 * How a bill was settled. "cheque" is its own state rather than a kind of
 * paid: the bill is handed over, but the money isn't in the bank until the
 * cheque clears. "quotation" is a price offered but not yet sold — it earns
 * nothing and, unlike the other three, takes nothing off the shelf.
 */
export const BILL_PAYMENTS = ["paid", "unpaid", "cheque", "quotation"] as const
export type BillPayment = (typeof BILL_PAYMENTS)[number]

/**
 * Which way the money went. "in" is money other people paid us, "out" is
 * money we paid a company or a person.
 */
export const PAYMENT_DIRECTIONS = ["in", "out"] as const
export type PaymentDirection = (typeof PAYMENT_DIRECTIONS)[number]

/** How it moved. A cheque or a transfer usually carries a reference. */
export const PAYMENT_METHODS = ["cash", "cheque", "bank", "online"] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

/**
 * What a client has said about a quotation.
 *
 * "changes_requested" is not a rejection: it is the normal middle of a
 * negotiation, and treating it as a no would end conversations that were
 * about to become orders.
 */
export const REVIEW_STATUSES = [
  "pending",
  "approved",
  "changes_requested",
] as const
export type ReviewStatus = (typeof REVIEW_STATUSES)[number]

/**
 * Where a repair has got to.
 *
 * "awaiting_parts" earns its place beside "repairing": an item stuck waiting
 * for a component is somebody's job to chase, and one actually on the bench
 * is not — lumping them together hides the only one that needs a phone call.
 */
export const MAINTENANCE_STATUSES = [
  "received",
  "diagnosing",
  "awaiting_parts",
  "repairing",
  "repaired",
  "returned",
  "scrapped",
] as const
export type MaintenanceStatus = (typeof MAINTENANCE_STATUSES)[number]

/**
 * Why a ticket cannot go on.
 *
 * A reason on its own is worth more than a free-text note: the owner can see
 * at a glance that three jobs are stopped for want of material and one is
 * waiting on the client, which is two different problems with two different
 * fixes. The note says the rest.
 */
export const BLOCKER_REASONS = [
  "material",
  "equipment",
  "access",
  "client",
  "weather",
  "permit",
  "payment",
  "other",
] as const
export type BlockerReason = (typeof BLOCKER_REASONS)[number]

/**
 * Where money sits. A wallet and a bank behave identically here; they are
 * told apart so the list reads like the business does.
 */
export const ACCOUNT_KINDS = ["bank", "wallet", "cash"] as const
export type AccountKind = (typeof ACCOUNT_KINDS)[number]

/**
 * Which side of the business someone sits on.
 *
 * The same shop often sells to you and buys from you, so "both" is a real
 * answer rather than a fudge — and a ledger that could only see one direction
 * would be telling half the story about them.
 */
export const PARTY_KINDS = ["customer", "vendor", "both"] as const
export type PartyKind = (typeof PARTY_KINDS)[number]

/**
 * What the money was spent on.
 *
 * "stock" is the odd one out and deliberately first: buying goods from a
 * vendor is not a cost of running the month, it is stock you now hold, so it
 * raises the shelf and only becomes a cost once the goods are sold. Every
 * other kind is spent the moment it is paid.
 */
export const EXPENSE_KINDS = [
  "stock",
  "salary",
  "commission",
  "contractor",
  "rent",
  "utilities",
  "fuel",
  "vehicle",
  "tools",
  "repairs",
  "office",
  "marketing",
  "travel",
  "food",
  "training",
  "professional",
  "insurance",
  "tax",
  "bank",
  "software",
  "other",
] as const
export type ExpenseKind = (typeof EXPENSE_KINDS)[number]

/**
 * How far from the office a shift may be opened without explanation.
 * A city GPS fix is easily tens of metres out, so there are two rings: inside
 * the first you are at the office, inside the second you are near enough that
 * nobody should be made to justify it, and beyond it a reason is required.
 */
export const OFFICE_RADIUS_M = 100
export const AWAY_RADIUS_M = 300

/** Where a shift was opened from, once measured against the office. */
export const SHIFT_PLACES = ["office", "near", "away"] as const
export type ShiftPlace = (typeof SHIFT_PLACES)[number]

/** Why someone is starting their day somewhere other than the office. */
export const AWAY_REASONS = [
  "wfh",
  "site_visit",
  "client_meeting",
  "field_work",
  "delivery",
  "travel",
  "training",
  "other",
] as const
export type AwayReason = (typeof AWAY_REASONS)[number]

/**
 * Everything the activity log records. A notification is addressed to someone
 * and deliberately skips the actor; a log entry is the opposite — one row per
 * event, including the owner's own, so the day can be read back as it happened.
 */
export const ACTIVITY_ACTIONS = [
  "ticket_created",
  "ticket_updated",
  "ticket_status",
  "ticket_checked_in",
  "ticket_checked_out",
  "project_created",
  "project_updated",
  "project_archived",
  "project_reopened",
  "shift_started",
  "shift_ended",
  "request_raised",
  "request_decided",
  "member_joined",
  "member_updated",
  "member_removed",
  "operation_created",
  "operation_updated",
  "operation_status",
  "operation_deleted",
  "schedule_set",
  "schedule_cleared",
  "expense_recorded",
  "expense_updated",
  "expense_deleted",
  "site_published",
  "site_unpublished",
  "maintenance_received",
  "maintenance_updated",
  "maintenance_status",
  "maintenance_deleted",
  "quote_shared",
  "quote_reviewed",
  "quote_revoked",
  "item_created",
  "item_updated",
  // Security audit trail (additive). Never carries a password, token or key.
  "login_succeeded",
  "login_failed",
  "login_rate_limited",
  "record_deleted",
  "image_deleted",
  "role_changed",
  "password_changed",
  "logo_changed",
] as const
export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number]

/** What an entry points at, so the log can link back to it. */
export const ACTIVITY_TARGETS = [
  "ticket",
  "project",
  "request",
  "member",
  "operation",
  "schedule",
  "expense",
  "site",
  "maintenance",
  "quote",
  "account",
  "image",
  "item",
] as const
export type ActivityTarget = (typeof ACTIVITY_TARGETS)[number]

/**
 * The dated things a workspace runs on, beyond its tickets. One shape covers
 * all four — a title, a time, people, a state — so they share a model, an
 * API and a calendar; only the words on screen differ per kind.
 */
export const OPERATION_KINDS = [
  "meeting",
  "installation",
  "follow_up",
  "deadline",
] as const
export type OperationKind = (typeof OPERATION_KINDS)[number]

/**
 * Three states, read differently per kind: a meeting is held, an installation
 * is installed, a follow-up is done and a deadline is met.
 */
export const OPERATION_STATUSES = ["scheduled", "done", "cancelled"] as const
export type OperationStatus = (typeof OPERATION_STATUSES)[number]

/** What a rostered day is. "off" and "leave" carry no hours. */
export const SCHEDULE_KINDS = [
  "work",
  "off",
  "leave",
  "training",
  "overtime",
] as const
export type ScheduleKind = (typeof SCHEDULE_KINDS)[number]

/**
 * What a day of a repeating week can be. Deliberately narrower than
 * SCHEDULE_KINDS: leave and training are things that happen to a particular
 * day, not a standing rule about every Tuesday.
 */
export const PATTERN_KINDS = ["work", "off"] as const
export type PatternKind = (typeof PATTERN_KINDS)[number]

/**
 * A week runs Monday-first here — index 0 is Monday — because that is how the
 * roster grid and the attendance calendar are already drawn. JavaScript's own
 * `getDay()` is Sunday-first, so it is converted, never used raw.
 */
export const WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const
export const WEEKDAYS_SHORT = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"] as const
