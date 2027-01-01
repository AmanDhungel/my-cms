import {
  Schema,
  type HydratedDocument,
  type InferSchemaType,
  type Model,
} from "mongoose"

import { defineModel } from "@/lib/model"

import { dayKeyInZone } from "@/lib/time"
import {
  PAYMENT_DIRECTIONS,
  PAYMENT_METHODS,
  type PaymentDirection,
  type PaymentMethod,
} from "@/lib/work-constants"

export {
  PAYMENT_DIRECTIONS,
  PAYMENT_METHODS,
  type PaymentDirection,
  type PaymentMethod,
}

/**
 * One movement of money in or out of the business: what you paid a supplier,
 * or what a customer paid you. Kept apart from a bill's own paid/unpaid state
 * — a bill is what was charged, this is what actually changed hands.
 */
const paymentSchema = new Schema(
  {
    business: { type: Schema.Types.ObjectId, ref: "Business", required: true },
    direction: { type: String, required: true, enum: PAYMENT_DIRECTIONS },
    /**
     * The company or person on the other side, as typed.
     *
     * Kept as text alongside the reference, and snapshotted the same way a
     * bill snapshots its customer: a party renamed or removed next year must
     * not rewrite what a receipt said at the time.
     */
    party: { type: String, required: true, trim: true, maxlength: 140 },
    /** The party's own record, when one was chosen. This is what a ledger reads. */
    partyRef: { type: Schema.Types.ObjectId, ref: "Customer" },
    amount: { type: Number, required: true, min: 0 },
    method: {
      type: String,
      required: true,
      enum: PAYMENT_METHODS,
      default: "cash",
    },
    /** Cheque number, transaction id — whatever identifies it at the bank. */
    reference: { type: String, trim: true, maxlength: 60 },
    note: { type: String, trim: true, maxlength: 500 },
    /**
     * The day the money moved, stored as the start of that day in the
     * workspace's zone so it reads back as the same date it was entered as.
     */
    paidOn: { type: Date, required: true },
    /**
     * Which bank, wallet or drawer it moved through.
     *
     * Optional, because the ledger predates accounts and those rows are still
     * true — they simply cannot be attributed to one. Everything entered from
     * now on names one.
     */
    account: { type: Schema.Types.ObjectId, ref: "Account" },
    /**
     * True once the accounts this moved through are recorded as
     * PaymentAllocation rows. A balance then reads those rows, not
     * `account` above — which stays set when there is exactly one, for
     * whatever still reads it, and is empty for a split. Absent on every
     * payment from before allocations, which keep counting against
     * `account` as they always did.
     */
    allocated: { type: Boolean },
    /** Set when the payment was recorded against a bill. */
    bill: { type: Schema.Types.ObjectId, ref: "Bill" },
    /**
     * Set when this row is the cash side of an expense rather than something
     * entered here by hand. It is what lets a report count the money once:
     * the expense ledger already knows about these, so an expense report adds
     * only the payments-out that have no expense behind them.
     */
    expense: { type: Schema.Types.ObjectId, ref: "Expense" },
    /**
     * Set on a later payment that settles (part of) a purchase made on credit.
     * The purchase is already counted as spent, so reports skip these the
     * same way they skip an expense's own cash row (`expense` above).
     */
    purchase: { type: Schema.Types.ObjectId, ref: "Expense" },
    recordedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true }
)

paymentSchema.index({ business: 1, paidOn: -1 })
paymentSchema.index({ business: 1, party: 1 })
// The ledger's own query: everything one party has ever paid or been paid.
paymentSchema.index({ business: 1, partyRef: 1, paidOn: -1 })
// What a bank or wallet has seen, for its running balance.
paymentSchema.index({ business: 1, account: 1 })
// A bill's own payments (the bill page and syncBillPayment).
paymentSchema.index({ bill: 1, direction: 1 })
// What has been paid since against a purchase on credit (lib/purchases-server.ts).
paymentSchema.index({ business: 1, purchase: 1 })

export type PaymentDocument = InferSchemaType<typeof paymentSchema>

export const Payment: Model<PaymentDocument> =
  defineModel<PaymentDocument>("Payment", paymentSchema)

export type PaymentDTO = {
  id: string
  direction: PaymentDirection
  party: string
  partyId: string | null
  accountId: string | null
  amount: number
  method: PaymentMethod
  reference: string | null
  note: string | null
  /** "YYYY-MM-DD" in the workspace's zone, which is how it was entered. */
  paidOn: string
  bill: { id: string; number: string } | null
  /** Set when this is the cash side of an expense, which is edited from there. */
  expenseId: string | null
  /** Set when it pays off a purchase made on credit. */
  purchaseId?: string | null
  createdAt: string
  /**
   * The accounts it moved through and how much through each. Empty for cash
   * and for a payment recorded before allocations (then `accountId` says
   * where it went). Present only where a route loaded them.
   */
  allocations?: { accountId: string; amount: number }[]
}

type MaybePopulated =
  | { _id: unknown; number?: string }
  | Schema.Types.ObjectId
  | null
  | undefined

/** The bill is a plain id unless the query populated it. */
function numbered(ref: MaybePopulated) {
  if (!ref) return null
  if (typeof ref === "object" && "number" in ref) {
    return { id: String(ref._id), number: ref.number ?? "" }
  }
  return { id: String(ref), number: "" }
}

export function toPaymentDTO(
  payment: HydratedDocument<PaymentDocument>,
  timeZone: string,
  allocations?: { accountId: string; amount: number }[]
): PaymentDTO {
  return {
    id: String(payment._id),
    direction: payment.direction as PaymentDirection,
    party: payment.party,
    partyId: payment.partyRef ? String(payment.partyRef) : null,
    accountId: payment.account ? String(payment.account) : null,
    amount: payment.amount,
    method: payment.method as PaymentMethod,
    reference: payment.reference ?? null,
    note: payment.note ?? null,
    paidOn: dayKeyInZone(payment.paidOn, timeZone),
    bill: numbered(payment.bill as MaybePopulated),
    expenseId: payment.expense ? String(payment.expense) : null,
    purchaseId: payment.purchase ? String(payment.purchase) : null,
    createdAt: (payment.createdAt as Date).toISOString(),
    ...(allocations ? { allocations } : {}),
  }
}
