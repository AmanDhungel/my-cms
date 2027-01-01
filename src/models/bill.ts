import { createHash } from "node:crypto"
import {
  Schema,
  type HydratedDocument,
  type InferSchemaType,
  type Model,
} from "mongoose"

import { round2 } from "@/lib/billing"
import { defineModel } from "@/lib/model"
import { settleStatus, type SettleStatus } from "@/lib/settlement"
import { dayKeyInZone } from "@/lib/time"
import {
  BILL_PAYMENTS,
  BILL_SOURCES,
  BILL_STATUSES,
  type BillPayment,
  type BillSource,
  type BillStatus,
} from "@/lib/work-constants"
import { REVIEW_STATUSES, type ReviewStatus } from "@/lib/work-constants"

export {
  BILL_PAYMENTS,
  BILL_SOURCES,
  BILL_STATUSES,
  type BillPayment,
  type BillSource,
  type BillStatus,
}

/**
 * One line of a bill. `item` is set when the line came from inventory, and
 * absent on a custom line typed by hand — that is the only difference between
 * the two kinds once the bill is written.
 *
 * `discountPct` sits on the line rather than in a separate list of discount
 * groups: a group is just "the lines carrying this percentage", so storing it
 * per line keeps the money unambiguous and still rebuilds the groups for the
 * editor.
 */
const lineSchema = new Schema(
  {
    item: { type: Schema.Types.ObjectId, ref: "InventoryItem" },
    name: { type: String, required: true, trim: true, maxlength: 140 },
    unit: { type: String, required: true, trim: true, default: "pcs" },
    price: { type: Number, required: true, min: 0 },
    qty: { type: Number, required: true, min: 0 },
    discountPct: { type: Number, required: true, min: 0, max: 100, default: 0 },
    /**
     * What the goods cost us, copied off the item as the bill was raised.
     *
     * Snapshotted rather than looked up later because the cost of a thing
     * changes with every purchase: asking today what a cable cost would price
     * last year's sale at this year's figure. Absent on bills raised before
     * purchases were recorded, and on custom lines that were never stock.
     */
    cost: { type: Number, min: 0 },
  },
  { _id: false }
)

/** Who the bill is for. A schema of its own so the type comes back required. */
const customerSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 140 },
    phone: { type: String, trim: true, maxlength: 30 },
    email: { type: String, trim: true, lowercase: true, maxlength: 160 },
    address: { type: String, trim: true, maxlength: 200 },
    /** The buyer's PAN, which a tax invoice names alongside the seller's. */
    pan: { type: String, trim: true, maxlength: 30 },
  },
  { _id: false }
)

/**
 * One thing the client said.
 *
 * A remark can point at a line — "this cable price isn't justified" — or at
 * the quotation as a whole. Both sides can write, so the thread reads as a
 * conversation rather than a one-way complaint.
 */
const remarkSchema = new Schema(
  {
    /** Which line it is about. Null means the quotation generally. */
    lineIndex: { type: Number, min: 0 },
    text: { type: String, required: true, trim: true, maxlength: 1500 },
    /** "client" or the name of whoever answered from this side. */
    author: { type: String, required: true, trim: true, maxlength: 140 },
    fromClient: { type: Boolean, required: true, default: true },
    at: { type: Date, required: true },
  },
  { _id: false }
)

const billSchema = new Schema(
  {
    business: { type: Schema.Types.ObjectId, ref: "Business", required: true },
    /** Handed out by an atomic $inc on the workspace, e.g. BILL-0007. */
    number: { type: String, required: true, trim: true },
    source: { type: String, required: true, enum: BILL_SOURCES },
    customer: { type: customerSchema, required: true },
    /**
     * The customer record this was raised for, when one was picked. The
     * embedded copy above is what prints; this is what lets a customer's
     * whole history be added up.
     */
    customerRef: { type: Schema.Types.ObjectId, ref: "Customer" },
    lines: {
      type: [lineSchema],
      required: true,
      validate: {
        validator: (list: unknown[]) => list.length > 0,
        message: "A bill needs at least one line",
      },
    },
    /**
     * Snapshots of the rate and the arithmetic. A bill is a record of what was
     * charged, so it must never re-compute from today's settings.
     */
    vatRate: { type: Number, required: true, min: 0, max: 100, default: 0 },
    subtotal: { type: Number, required: true, min: 0 },
    discountTotal: { type: Number, required: true, min: 0 },
    taxable: { type: Number, required: true, min: 0 },
    vatAmount: { type: Number, required: true, min: 0 },
    total: { type: Number, required: true, min: 0 },
    /** Settled, not settled, or handed over against a cheque. */
    payment: {
      type: String,
      required: true,
      enum: BILL_PAYMENTS,
      default: "unpaid",
    },
    /**
     * True when "paid" was reached by recorded payments covering the total
     * (lib/payments.ts syncBillPayment), so it reopens if they stop covering
     * it. Absent when the owner marked it paid by hand, and on every bill
     * from before this existed — those stay paid as they always have.
     */
    settledByPayments: { type: Boolean },
    /** Only kept while the bill is on cheque, for reconciling it later. */
    chequeNo: { type: String, trim: true, maxlength: 40 },
    note: { type: String, trim: true, maxlength: 500 },
    /**
     * The client's own view of this quotation.
     *
     * Present only once it has been shared. The token is the whole of the
     * client's credential — long, random and revocable — because asking
     * somebody to make an account to look at one price list is how a
     * quotation goes unanswered.
     */
    review: {
      /**
       * Only links shared before tokens were hashed still carry this, in
       * plain text; each is moved into tokenHash on its next use
       * (lib/quote-review.ts). Anything written here now is hashed on save
       * — see the hook below.
       */
      token: { type: String, trim: true, maxlength: 64 },
      /**
       * SHA-256 of the link's token. The raw token exists once, in the link
       * handed over — a database leak can't be replayed into quotations.
       */
      tokenHash: { type: String, trim: true, maxlength: 64 },
      /** The email address or phone number it was sent to. */
      invitedTo: { type: String, trim: true, maxlength: 160 },
      invitedAt: { type: Date },
      expiresAt: { type: Date },
      revokedAt: { type: Date },
      status: {
        type: String,
        enum: REVIEW_STATUSES,
        default: "pending",
      },
      decidedAt: { type: Date },
      /** Who they said they were when they answered. */
      clientName: { type: String, trim: true, maxlength: 140 },
      remarks: { type: [remarkSchema], default: [] },
    },

    status: {
      type: String,
      required: true,
      enum: BILL_STATUSES,
      default: "issued",
    },
    issuedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    /**
     * When the money is due, as the start of that day in the workspace's
     * zone. Absent on every bill raised before due dates existed: those fall
     * due the day they were raised (lib/settlement.ts).
     */
    dueDate: { type: Date },
    /** The estimate this sale was converted from, if any (models/estimate.ts). */
    estimateRef: { type: Schema.Types.ObjectId, ref: "Estimate" },
    voidedAt: { type: Date },
    voidedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
)

// The token is the only way a client's request finds its quotation: by its
// hash, or as plain text on a link shared before hashing.
billSchema.index({ "review.tokenHash": 1 }, { sparse: true })
billSchema.index({ "review.token": 1 }, { sparse: true })
billSchema.index({ business: 1, number: 1 }, { unique: true })
billSchema.index({ business: 1, createdAt: -1 })
// A customer's ledger.
billSchema.index({ business: 1, customerRef: 1, createdAt: 1 })

/** How a quotation link's token is stored and looked up. */
export function hashQuoteToken(token: string) {
  return createHash("sha256").update(token).digest("hex")
}

/*
 * A raw link token is never what gets stored. Whatever writes review.token
 * (sharing a quotation does), the save keeps only its hash, in
 * review.tokenHash; clearing the token clears the hash with it. A withdrawn
 * link keeps no hash either — withdrawing clears review.token, which on a
 * hashed link is already empty, so that alone wouldn't reach the hash.
 */
billSchema.pre("validate", function () {
  if (this.isModified("review.token")) {
    const raw = this.get("review.token") as string | null | undefined
    if (raw) {
      this.set("review.tokenHash", hashQuoteToken(raw))
      this.set("review.token", undefined)
    } else if (!this.isModified("review.tokenHash")) {
      // Cleared on purpose — unless this hook just moved it into the hash
      // and is running again before the save (an explicit validate()).
      this.set("review.tokenHash", undefined)
    }
  }
  if (this.get("review.revokedAt") && this.get("review.tokenHash")) {
    this.set("review.tokenHash", undefined)
  }
})

export type BillDocument = InferSchemaType<typeof billSchema>

/** Once per process, and never with a stale schema (lib/model.ts). */
export const Bill: Model<BillDocument> = defineModel<BillDocument>("Bill", billSchema)

export type BillLineDTO = {
  itemId: string | null
  name: string
  unit: string
  price: number
  qty: number
  discountPct: number
  /** price × qty, before its discount. */
  gross: number
  /** What the discount took off this line. */
  discount: number
  /** What the customer pays for this line, before VAT. */
  net: number
}

export type BillReviewDTO = {
  status: ReviewStatus
  invitedTo: string | null
  invitedAt: string | null
  expiresAt: string | null
  revoked: boolean
  decidedAt: string | null
  clientName: string | null
  remarks: {
    lineIndex: number | null
    text: string
    author: string
    fromClient: boolean
    at: string
  }[]
  /**
   * Not the credential: that exists once, in the link handed over when it
   * was made. A short fingerprint of the live link, null once withdrawn.
   */
  token: string | null
  /** Whether a link is out there that still works (expiry aside). */
  live: boolean
}

export type BillDTO = {
  review: BillReviewDTO | null
  id: string
  number: string
  source: BillSource
  customer: {
    name: string
    phone: string | null
    email: string | null
    address: string | null
    pan: string | null
  }
  customerId: string | null
  lines: BillLineDTO[]
  vatRate: number
  subtotal: number
  discountTotal: number
  taxable: number
  vatAmount: number
  total: number
  note: string | null
  /** Money actually received against it, from the payments ledger. */
  paid: number
  /** What is still owed. Zero on a quotation, which owes nothing yet. */
  due: number
  payment: BillPayment
  chequeNo: string | null
  status: BillStatus
  issuedBy: string
  createdAt: string
  voidedAt: string | null
  /** "YYYY-MM-DD" it falls due, in the workspace's zone; null = the day it was raised. */
  dueOn?: string | null
  /** Paid / Partly paid / Unpaid / Overdue, where a route knew the date. */
  settlement?: SettleStatus | null
  /** The estimate it was converted from. */
  estimateId?: string | null
}

export function toBillDTO(
  bill: HydratedDocument<BillDocument>,
  /** Summed from the payments pointing at this bill. */
  paid = 0,
  /** The workspace's zone and today, for the due date and the status chip. */
  context?: { timeZone: string; today: string }
): BillDTO {
  const dto = toBillDTOCore(bill, paid)
  if (!context) return dto
  const raised = dayKeyInZone(bill.createdAt as Date, context.timeZone)
  const due = bill.dueDate ? dayKeyInZone(bill.dueDate, context.timeZone) : null
  return {
    ...dto,
    dueOn: due,
    estimateId: bill.estimateRef ? String(bill.estimateRef) : null,
    // Not money either way yet, or no longer: no chip.
    settlement:
      bill.payment === "quotation" || bill.status === "void"
        ? null
        : settleStatus({
            totalPaisa: Math.round(dto.total * 100),
            paidPaisa: Math.round(dto.paid * 100),
            duePaisa: Math.round(dto.due * 100),
            dueOn: due ?? raised,
            today: context.today,
          }),
  }
}

function toBillDTOCore(
  bill: HydratedDocument<BillDocument>,
  paid: number
): BillDTO {
  return {
    review: toReviewDTO(bill),
    id: String(bill._id),
    number: bill.number,
    source: bill.source as BillSource,
    customerId: bill.customerRef ? String(bill.customerRef) : null,
    customer: {
      name: bill.customer.name,
      phone: bill.customer.phone ?? null,
      email: bill.customer.email ?? null,
      address: bill.customer.address ?? null,
      pan: bill.customer.pan ?? null,
    },
    lines: bill.lines.map((line) => {
      const gross = round2(line.price * line.qty)
      const discount = round2((gross * line.discountPct) / 100)
      return {
        itemId: line.item ? String(line.item) : null,
        name: line.name,
        unit: line.unit,
        price: line.price,
        qty: line.qty,
        discountPct: line.discountPct,
        gross,
        discount,
        net: round2(gross - discount),
      }
    }),
    vatRate: bill.vatRate,
    subtotal: bill.subtotal,
    discountTotal: bill.discountTotal,
    taxable: bill.taxable,
    vatAmount: bill.vatAmount,
    total: bill.total,
    note: bill.note ?? null,
    paid: round2(paid),
    /**
     * Nothing is owed on a quotation, on a void bill, or on one the owner has
     * marked paid — that flag is their word for it, whether or not the money
     * went through the ledger. Everything else owes its total less what has
     * actually come in, which is what makes instalments work.
     */
    due:
      bill.payment === "quotation" ||
      bill.payment === "paid" ||
      bill.status === "void"
        ? 0
        : round2(Math.max(0, bill.total - paid)),
    payment: bill.payment as BillPayment,
    chequeNo: bill.chequeNo ?? null,
    status: bill.status as BillStatus,
    issuedBy: String(bill.issuedBy),
    createdAt: (bill.createdAt as Date).toISOString(),
    voidedAt: bill.voidedAt ? bill.voidedAt.toISOString() : null,
  }
}

/**
 * The review thread, or null when the quotation has never been shared.
 *
 * A revoked link reads as revoked rather than disappearing: the remarks are
 * still worth having, and "we withdrew this" is different from "we never
 * sent it".
 */
function toReviewDTO(
  bill: HydratedDocument<BillDocument>
): BillReviewDTO | null {
  const review = bill.review
  if (!review?.invitedAt) return null

  return {
    status: (review.status ?? "pending") as ReviewStatus,
    invitedTo: review.invitedTo ?? null,
    invitedAt: (review.invitedAt as Date).toISOString(),
    expiresAt: review.expiresAt
      ? (review.expiresAt as Date).toISOString()
      : null,
    revoked: Boolean(review.revokedAt),
    decidedAt: review.decidedAt
      ? (review.decidedAt as Date).toISOString()
      : null,
    clientName: review.clientName ?? null,
    remarks: (review.remarks ?? []).map((one) => ({
      lineIndex: one.lineIndex ?? null,
      text: one.text,
      author: one.author,
      fromClient: one.fromClient,
      at: (one.at as Date).toISOString(),
    })),
    token: linkFingerprint(review),
    live: Boolean(!review.revokedAt && (review.tokenHash || review.token)),
  }
}

function linkFingerprint(review: { token?: string | null; tokenHash?: string | null }) {
  const hash = review.tokenHash || (review.token ? hashQuoteToken(review.token) : null)
  return hash ? hash.slice(0, 12) : null
}
