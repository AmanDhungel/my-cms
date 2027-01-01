/**
 * Where a sale (or a purchase on credit) stands: Paid, Partly paid, Unpaid
 * or Overdue — and how many days past its due date it is.
 *
 * Dates are "YYYY-MM-DD" day keys in the workspace's zone, so "overdue"
 * flips at the workspace's midnight, not the server's. Money is whole paisa.
 *
 * The due date is the one the bill was given, or — for a bill that has none,
 * which is every bill raised before due dates existed — the day it was
 * raised. Parties carry no credit terms in this app, so nothing is added to
 * that. The same rule feeds the status chip and the aging report, so the two
 * can never disagree about whether a bill is late.
 *
 * Pure: shared by the routes, the screens and the unit tests.
 */

export type SettleStatus = "paid" | "partly_paid" | "unpaid" | "overdue"

export const SETTLE_LABELS: Record<SettleStatus, string> = {
  paid: "Paid",
  partly_paid: "Partly paid",
  unpaid: "Unpaid",
  overdue: "Overdue",
}

/** The day a record falls due: its own due date, else the day it was made. */
export function dueOn(record: { dueOn?: string | null; on: string }): string {
  return record.dueOn || record.on
}

/** Whole days from `due` to `today`; 0 on the day, negative before it. */
export function daysPastDue(due: string, today: string): number {
  const ms = Date.parse(`${today}T00:00:00Z`) - Date.parse(`${due}T00:00:00Z`)
  return Math.round(ms / 86_400_000)
}

/**
 * The chip for one record. `due` is what is still owed on it (after any
 * "marked paid" flag), `paid` what has actually come in against it.
 */
export function settleStatus(input: {
  totalPaisa: number
  paidPaisa: number
  duePaisa: number
  dueOn: string
  today: string
}): SettleStatus {
  if (input.duePaisa <= 0) return "paid"
  if (daysPastDue(input.dueOn, input.today) > 0) return "overdue"
  return input.paidPaisa > 0 ? "partly_paid" : "unpaid"
}

/**
 * How much of a purchase is paid at the time it is recorded or edited, in
 * paisa.
 *
 * - `paidNow` sent: exactly that (the form's "Paid now").
 * - not sent, new record: all of it — how every expense was recorded before
 *   purchases on credit existed, and what an older client still means.
 * - not sent, an edit: a record that was paid in full stays paid in full at
 *   its new amount; one on credit keeps what was paid, never more than the
 *   new amount. An older client editing a credit purchase can't settle it by
 *   accident.
 *
 * `laterPaisa` is what later payments against the purchase (the Payments
 * page) have already paid: "in full" counts them, and what is paid at the
 * time never takes the total past the amount.
 */
export function purchasePaidPaisa(input: {
  amountPaisa: number
  paidNowPaisa?: number
  previous?: { amountPaisa: number; paidPaisa: number }
  laterPaisa?: number
}): number {
  if (input.paidNowPaisa !== undefined) return input.paidNowPaisa
  const later = input.laterPaisa ?? 0
  const room = Math.max(0, input.amountPaisa - later)
  if (!input.previous) return room
  if (input.previous.paidPaisa + later >= input.previous.amountPaisa) return room
  return Math.min(input.previous.paidPaisa, room)
}

/**
 * What an edit to a purchase may not do once later payments have been made
 * against it: come to less than they paid, or pay at the time more than is
 * left after them. Null when it is fine; otherwise the field and message.
 */
export function purchaseEditProblem(input: {
  amountPaisa: number
  paidPaisa: number
  laterPaisa: number
}): { field: "amount" | "paidNow"; message: string } | null {
  const rupees = (paisa: number) =>
    (paisa / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  if (input.laterPaisa > input.amountPaisa) {
    return {
      field: "amount",
      message: `${rupees(input.laterPaisa)} has already been paid against this purchase on the Payments page, so it can't come to less than that`,
    }
  }
  if (input.paidPaisa + input.laterPaisa > input.amountPaisa) {
    return {
      field: "paidNow",
      message:
        input.laterPaisa > 0
          ? `Only ${rupees(input.amountPaisa - input.laterPaisa)} is left to pay — ${rupees(input.laterPaisa)} was paid against it later`
          : "That is more than it comes to",
    }
  }
  return null
}

/**
 * What a bill's flag should be once its payments add up to `paidPaisa`, or
 * null to leave it (lib/payments.ts syncBillPayment).
 *
 * Covered in full: paid, and remembered as settled by payments. Short of the
 * total: owing again — but only a bill the payments settled. One marked paid
 * by hand (or before the marker existed) keeps the owner's word for it,
 * unless some payment is still against it, which is how the old rule
 * recognised a bill the ledger had settled.
 */
export function nextBillPayment(input: {
  payment: string
  settledByPayments?: boolean | null
  totalPaisa: number
  paidPaisa: number
}): { payment: "paid" | "unpaid"; settledByPayments: boolean } | null {
  if (input.payment === "quotation") return null
  if (input.paidPaisa >= input.totalPaisa) {
    // Already paid — by the ledger, or by the owner's hand, whose word stays.
    if (input.payment === "paid") return null
    return { payment: "paid", settledByPayments: true }
  }
  if (input.payment !== "paid") return null
  if (input.settledByPayments || input.paidPaisa > 0) {
    return { payment: "unpaid", settledByPayments: false }
  }
  return null
}
