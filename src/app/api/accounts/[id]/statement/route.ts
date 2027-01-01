import type { NextRequest } from "next/server"
import { Types } from "mongoose"

import { handleApiError, HttpError, ok } from "@/lib/api-response"
import { requireRole } from "@/lib/auth/guards"
import { fromPaisa, maskAccountNumber, toPaisa } from "@/lib/allocations"
import { runBackFrom } from "@/lib/account-statement"
import { connectToDatabase } from "@/lib/mongodb"
import { dayKeyInZone, dayRangeInZone } from "@/lib/time"
import { getWorkspace } from "@/lib/workspace"
import { Account } from "@/models/account"
import { Payment } from "@/models/payment"
import { PaymentAllocation } from "@/models/payment-allocation"

export const runtime = "nodejs"

const DAY = /^\d{4}-\d{2}-\d{2}$/
/** Rows sent back; the balances always cover everything. */
const LIMIT = 1000

const PAYMENT_FIELDS = {
  direction: 1,
  amount: 1,
  method: 1,
  party: 1,
  reference: 1,
  paidOn: 1,
  createdAt: 1,
  bill: 1,
} as const

type PaymentRow = {
  _id: Types.ObjectId
  direction: string
  amount: number
  method: string
  party: string
  reference?: string | null
  paidOn: Date
  createdAt: Date
  bill?: Types.ObjectId | null
}

/**
 * One account's statement: its opening balance, every money in and out
 * through it with the balance after each, and the closing balance — the
 * same rows (PaymentAllocation, and older payments that name the account)
 * its balance on the Accounts tab is added up from. Owner only.
 *
 *   ?from=&to=   an optional period; before it rolls into the opening row
 *
 * The balances cover every movement; the rows are the period's newest
 * LIMIT, and `truncated` says when there are older ones not sent.
 */
export async function GET(request: NextRequest, ctx: RouteContext<"/api/accounts/[id]/statement">) {
  try {
    const viewer = await requireRole("owner")
    const { id } = await ctx.params
    const params = request.nextUrl.searchParams
    const from = params.get("from")
    const to = params.get("to")
    if ((from && !DAY.test(from)) || (to && !DAY.test(to))) {
      throw new HttpError(422, "Pick a date", { from: ["Pick a date"] })
    }
    await connectToDatabase()
    const business = await getWorkspace(viewer)
    const zone = business.timeZone
    const account = await Account.findOne({ _id: id, business: viewer.businessId })
    if (!account) throw new HttpError(404, "That account doesn't exist")

    const business_ = new Types.ObjectId(viewer.businessId)
    const fromStart = from ? dayRangeInZone(from, zone).start : null
    const toEnd = to ? dayRangeInZone(to, zone).end : null

    /*
     * The balances come from grouped sums, not from reading every row: what
     * moved before the period (the opening), within it, and after it. Only
     * the newest LIMIT movements of the period are then read, with the
     * balance after each worked back from the closing one.
     */
    const side = (paidOn: string) => ({
      before: fromStart ? { $lt: [paidOn, fromStart] } : false,
      after: toEnd ? { $gte: [paidOn, toEnd] } : false,
      direction: "$direction",
    })
    const sums = {
      paisa: { $sum: { $round: [{ $multiply: ["$amount", 100] }, 0] } },
      n: { $sum: 1 },
    }
    type Sum = { _id: { before: boolean; after: boolean; direction: string }; paisa: number; n: number }
    const paymentsCollection = Payment.collection.name
    const inPeriod: Record<string, unknown> = {}
    if (fromStart) inPeriod.$gte = fromStart
    if (toEnd) inPeriod.$lt = toEnd
    const periodMatch = fromStart || toEnd ? { paidOn: inPeriod } : {}

    const [allocatedSums, legacySums, allocatedRows, legacyRows] = await Promise.all([
      PaymentAllocation.aggregate<Sum>([
        { $match: { business: business_, account: account._id } },
        {
          $lookup: {
            from: paymentsCollection,
            localField: "payment",
            foreignField: "_id",
            pipeline: [{ $project: { paidOn: 1 } }],
            as: "p",
          },
        },
        { $unwind: "$p" },
        { $group: { _id: side("$p.paidOn"), ...sums } },
      ]),
      Payment.aggregate<Sum>([
        { $match: { business: business_, account: account._id, allocated: { $ne: true } } },
        { $group: { _id: side("$paidOn"), ...sums } },
      ]),
      PaymentAllocation.aggregate<{ amount: number; p: PaymentRow }>([
        { $match: { business: business_, account: account._id } },
        {
          $lookup: {
            from: paymentsCollection,
            localField: "payment",
            foreignField: "_id",
            pipeline: [{ $project: PAYMENT_FIELDS }],
            as: "p",
          },
        },
        { $unwind: "$p" },
        ...(fromStart || toEnd ? [{ $match: { "p.paidOn": inPeriod } }] : []),
        { $sort: { "p.paidOn": -1, "p.createdAt": -1 } },
        { $limit: LIMIT },
        { $project: { amount: 1, p: 1 } },
      ]),
      Payment.find({
        business: viewer.businessId,
        account: account._id,
        allocated: { $ne: true },
        ...periodMatch,
      })
        .select(Object.keys(PAYMENT_FIELDS).join(" "))
        .sort({ paidOn: -1, createdAt: -1 })
        .limit(LIMIT)
        .lean<PaymentRow[]>(),
    ])

    let opening = toPaisa(account.openingBalance ?? 0)
    let moneyIn = 0
    let moneyOut = 0
    let count = 0
    for (const sum of [...allocatedSums, ...legacySums]) {
      const signed = sum._id.direction === "in" ? sum.paisa : -sum.paisa
      if (sum._id.before) opening += signed
      else if (!sum._id.after) {
        count += sum.n
        if (sum._id.direction === "in") moneyIn += sum.paisa
        else moneyOut += sum.paisa
      }
    }
    const closing = opening + moneyIn - moneyOut

    const movements = [
      ...allocatedRows.map((row) => ({
        payment: row.p,
        paisa: toPaisa(row.amount),
        split: (row.p.amount ?? 0) !== row.amount,
      })),
      ...legacyRows.map((payment) => ({ payment, paisa: toPaisa(payment.amount), split: false })),
    ]
      .map(({ payment, paisa, split }) => ({
        id: String(payment._id),
        on: dayKeyInZone(payment.paidOn, zone),
        at: (payment.createdAt as Date).getTime(),
        direction: payment.direction as "in" | "out",
        paisa,
        what: `${payment.direction === "in" ? "Money in" : "Money out"} — ${payment.party}`,
        detail: [payment.method, payment.reference, split ? "part of a split" : null].filter(Boolean).join(" · "),
        href: payment.bill ? `/dashboard/sales/${String(payment.bill)}` : "/dashboard/payments",
      }))
      // Newest first, then only as many as are sent.
      .sort((a, b) => (a.on !== b.on ? (a.on < b.on ? 1 : -1) : b.at - a.at))
      .slice(0, LIMIT)

    const statement = { opening, closing, moneyIn, moneyOut, rows: runBackFrom(closing, movements).rows }
    return ok({
      account: {
        id: String(account._id),
        name: account.name,
        number: maskAccountNumber(account.reference),
        openingBalance: account.openingBalance ?? 0,
        openedOn: account.openedOn ? dayKeyInZone(account.openedOn, zone) : null,
        archived: Boolean(account.archivedAt),
      },
      today: dayKeyInZone(new Date(), zone),
      opening: fromPaisa(statement.opening),
      closing: fromPaisa(statement.closing),
      moneyIn: fromPaisa(statement.moneyIn),
      moneyOut: fromPaisa(statement.moneyOut),
      rows: statement.rows.map(({ paisa, running, at, ...row }) => ({
        ...row,
        amount: fromPaisa(paisa),
        running: fromPaisa(running),
        at,
      })),
      // How many movements the period holds; the rows are its newest LIMIT.
      count,
      truncated: count > statement.rows.length,
    })
  } catch (error) {
    return handleApiError(error)
  }
}
