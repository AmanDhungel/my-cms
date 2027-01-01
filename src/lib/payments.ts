import { Types, type ClientSession } from "mongoose"

import { HttpError } from "@/lib/api-response"
import { fromPaisa, toPaisa } from "@/lib/allocations"
import { round2 } from "@/lib/billing"
import { nextBillPayment } from "@/lib/settlement"
import { Bill } from "@/models/bill"
import { Payment } from "@/models/payment"

/**
 * How much has actually been received against each bill, keyed by bill id.
 * Bills are paid in instalments as often as not, so what is owed is the total
 * less this — never a flag on the bill on its own.
 */
export async function paidByBill(businessId: string) {
  const rows = await Payment.aggregate<{ _id: unknown; paid: number }>([
    {
      $match: {
        business: new Types.ObjectId(businessId),
        direction: "in",
        bill: { $ne: null },
      },
    },
    { $group: { _id: "$bill", paid: { $sum: "$amount" } } },
  ])

  return new Map(rows.map((row) => [String(row._id), round2(row.paid)]))
}

/** The same, for just these bills — a page of them, or the open ones. */
export async function paidForBills(
  businessId: string,
  billIds: readonly Types.ObjectId[]
) {
  if (billIds.length === 0) return new Map<string, number>()
  const rows = await Payment.aggregate<{ _id: unknown; paid: number }>([
    {
      $match: {
        business: new Types.ObjectId(businessId),
        direction: "in",
        bill: { $in: billIds },
      },
    },
    { $group: { _id: "$bill", paid: { $sum: "$amount" } } },
  ])
  return new Map(rows.map((row) => [String(row._id), round2(row.paid)]))
}

/**
 * Every issued bill still owing — unpaid or on a cheque — with what has come
 * in on it and what is left, in paisa. Read by the totals below; a bill
 * marked paid (or a quotation, or void) owes nothing, as on BillDTO.
 */
export async function openBillDues(businessId: string) {
  const bills = await Bill.find({
    business: businessId,
    status: "issued",
    payment: { $in: ["unpaid", "cheque"] },
  })
    .select("customerRef customer.name total payment")
    .lean()
  const paid = await paidForBills(
    businessId,
    bills.map((bill) => bill._id)
  )
  return bills.map((bill) => {
    const paidPaisa = toPaisa(paid.get(String(bill._id)) ?? 0)
    return {
      id: String(bill._id),
      customerRef: bill.customerRef ? String(bill.customerRef) : null,
      name: bill.customer?.name ?? "",
      payment: bill.payment,
      paidPaisa,
      duePaisa: Math.max(0, toPaisa(bill.total) - paidPaisa),
    }
  })
}

export type SalesSummary = {
  /** Every bill on record, void and quotations included. */
  count: number
  /** Issued sales (not quotations, not void), and what they came to. */
  bills: number
  quotations: number
  billed: number
  vat: number
  /** Still owed on unpaid bills; cheques are counted apart. */
  owed: number
  onCheque: number
  chequeDue: number
  /** Bills with some money in and some still to come. */
  partPaid: number
}

/**
 * The Sales tab's figures over every bill, not just the page the list
 * loads — a workspace past a couple of hundred bills would otherwise see
 * its totals quietly stop growing.
 */
export async function salesSummary(businessId: string): Promise<SalesSummary> {
  const paisa = (field: string) => ({
    $sum: { $round: [{ $multiply: [field, 100] }, 0] },
  })
  const [groups, open] = await Promise.all([
    Bill.aggregate<{
      _id: { status: string; payment: string }
      n: number
      total: number
      vat: number
    }>([
      { $match: { business: new Types.ObjectId(businessId) } },
      {
        $group: {
          _id: { status: "$status", payment: "$payment" },
          n: { $sum: 1 },
          total: paisa("$total"),
          vat: paisa("$vatAmount"),
        },
      },
    ]),
    openBillDues(businessId),
  ])

  let count = 0
  let bills = 0
  let quotations = 0
  let billed = 0
  let vat = 0
  for (const group of groups) {
    count += group.n
    if (group._id.status !== "issued") continue
    if (group._id.payment === "quotation") {
      quotations += group.n
      continue
    }
    bills += group.n
    billed += group.total
    vat += group.vat
  }

  const unpaid = open.filter((bill) => bill.payment === "unpaid")
  const cheques = open.filter((bill) => bill.payment === "cheque")
  return {
    count,
    bills,
    quotations,
    billed: fromPaisa(billed),
    vat: fromPaisa(vat),
    owed: fromPaisa(unpaid.reduce((sum, bill) => sum + bill.duePaisa, 0)),
    onCheque: cheques.length,
    chequeDue: fromPaisa(cheques.reduce((sum, bill) => sum + bill.duePaisa, 0)),
    partPaid: open.filter((bill) => bill.paidPaisa > 0 && bill.duePaisa > 0).length,
  }
}

/** What has come in against one bill, in paisa, optionally leaving one payment out. */
async function receivedOnBill(
  billId: Types.ObjectId,
  session?: ClientSession,
  except?: Types.ObjectId | string
) {
  const match: Record<string, unknown> = { bill: billId, direction: "in" }
  if (except) match._id = { $ne: new Types.ObjectId(String(except)) }
  const rows = await Payment.aggregate<{ paisa: number }>([
    { $match: match },
    {
      $group: {
        _id: null,
        paisa: { $sum: { $round: [{ $multiply: ["$amount", 100] }, 0] } },
      },
    },
  ]).session(session ?? null)
  return rows[0]?.paisa ?? 0
}

/**
 * Brings a bill's paid/unpaid flag back in line with its ledger: settled once
 * the instalments cover it, owing again if one of them is deleted or moved —
 * including the only one. Quotations are left alone — accepting one is a
 * decision, not an arithmetic result.
 */
export async function syncBillPayment(
  billId: Types.ObjectId | string,
  session?: ClientSession
) {
  const bill = await Bill.findById(billId).session(session ?? null)
  if (!bill || bill.status === "void" || bill.payment === "quotation") return

  const next = nextBillPayment({
    payment: bill.payment,
    settledByPayments: bill.settledByPayments,
    totalPaisa: toPaisa(bill.total),
    paidPaisa: await receivedOnBill(bill._id, session),
  })
  if (!next) return

  bill.payment = next.payment
  // Unset rather than false, so an unpaid bill reads as every other one.
  bill.settledByPayments = next.settledByPayments || undefined
  await bill.save({ session })
}

/**
 * A bill a payment may be put against: this workspace's, not void, no
 * longer a quotation (accepting one moves stock, which belongs on the bill),
 * and — when an amount is given — with at least that much still to come in
 * on it. `except` leaves a payment being edited out of what is already in.
 *
 * Run it again inside the transaction that writes the payment, with its
 * session: the bill is touched there, so two instalments racing for the same
 * balance conflict and one of them retries against the other's total.
 *
 * `kept`: the payment being edited is already against this bill. It isn't
 * refused for the bill having been voided (or turned back into a quotation)
 * since — correcting its date is still fine — and on a void bill, which
 * owes nothing, there is no balance to cap it at.
 */
export async function assertPayableBill(
  businessId: string,
  billId: string,
  options: {
    amountPaisa?: number
    except?: Types.ObjectId | string
    session?: ClientSession
    kept?: boolean
  } = {}
) {
  const session = options.session ?? null
  const bill = await Bill.findOne({ _id: billId, business: businessId }).session(session)

  if (!bill) throw new HttpError(404, "That bill doesn't exist")
  if (bill.status === "void") {
    if (options.kept) return bill
    throw new HttpError(409, `${bill.number} is void`)
  }
  if (bill.payment === "quotation" && !options.kept) {
    throw new HttpError(
      409,
      `${bill.number} is still a quotation. Accept it on the bill first, so the stock moves with it.`
    )
  }
  if (options.amountPaisa !== undefined) {
    const owed =
      toPaisa(bill.total) - (await receivedOnBill(bill._id, options.session, options.except))
    if (options.amountPaisa > owed) {
      const message =
        owed <= 0
          ? `${bill.number} has been paid in full already`
          : `Only ${(owed / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })} is still to come in on ${bill.number}`
      throw new HttpError(422, message, { amount: [message] })
    }
  }
  if (options.session) {
    // A write, not a read, so a concurrent payment against this bill
    // conflicts with this one instead of both passing the check above.
    await Bill.updateOne(
      { _id: bill._id },
      { $set: { updatedAt: new Date() } },
      { session: options.session, timestamps: false }
    )
  }
  return bill
}
