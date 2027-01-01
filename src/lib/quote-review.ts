import { round2 } from "@/lib/billing"
import { connectToDatabase } from "@/lib/mongodb"
import { Bill, hashQuoteToken, type BillDocument } from "@/models/bill"
import { Business } from "@/models/business"
import type { HydratedDocument } from "mongoose"

/**
 * A quotation as its client sees it.
 *
 * Everything here runs for somebody with no session at all, so the rules are
 * strict and all in one place: the token has to match, the link has to be
 * live, and the workspace has to be in good standing. A failure of any of
 * them looks the same from outside — nothing found — because telling a
 * stranger that a token exists but has expired is telling them a token
 * exists.
 *
 * The token itself is stored only as a SHA-256 (models/bill.ts). A link
 * shared before that still has its token in plain text; it keeps working,
 * and is moved over to the hash the first time it is used.
 */

/**
 * How many remarks one quotation holds. Every remark lives inside the bill's
 * own document, which MongoDB caps at 16 MB — past that no save of the bill
 * works at all — so a stranger with the link must not be able to grow it
 * without end. A hundred is far more than any real negotiation runs to.
 */
export const MAX_QUOTE_REMARKS = 100

export type PublicQuoteLine = {
  name: string
  unit: string
  price: number
  qty: number
  discountPct: number
  /** What this line comes to after its own discount. */
  total: number
}

export type PublicQuote = {
  number: string
  business: string
  customer: string
  lines: PublicQuoteLine[]
  subtotal: number
  discountTotal: number
  taxable: number
  vatRate: number
  vatAmount: number
  total: number
  note: string | null
  issuedOn: string
  /** The workspace's zone, so dates read the same on the server and in the browser. */
  timeZone: string
  status: string
  decidedAt: string | null
  clientName: string | null
  remarks: {
    lineIndex: number | null
    text: string
    author: string
    fromClient: boolean
    at: string
  }[]
}

/** The bill behind a token, or null for every reason a stranger gets nothing. */
export async function findQuoteByToken(token: string) {
  if (!token || token.length < 16 || token.length > 128) return null
  await connectToDatabase()

  const tokenHash = hashQuoteToken(token)
  let bill = await Bill.findOne({ "review.tokenHash": tokenHash })
  if (!bill && (await upgradeLegacyToken(token, tokenHash))) {
    bill = await Bill.findOne({ "review.tokenHash": tokenHash })
  }
  if (!bill) return null

  const review = bill.review
  if (!review?.tokenHash || review.revokedAt) return null
  if (review.expiresAt && (review.expiresAt as Date).getTime() < Date.now()) {
    return null
  }
  // A quotation that has since been turned into a real bill is no longer up
  // for discussion.
  if (bill.payment !== "quotation" || bill.status !== "issued") return null

  const business = await Business.findById(bill.business).select(
    "name blockedAt timeZone"
  )
  if (!business || business.blockedAt) return null

  return { bill, businessName: business.name, timeZone: business.timeZone }
}

/**
 * A link shared before tokens were hashed: its plain token is swapped for
 * the hash in one write, so the readable copy doesn't outlive the visit.
 * True when there was one to swap.
 */
async function upgradeLegacyToken(token: string, tokenHash: string) {
  const result = await Bill.updateOne(
    { "review.token": token },
    { $set: { "review.tokenHash": tokenHash }, $unset: { "review.token": "" } }
  )
  return result.modifiedCount === 1
}

/**
 * A line's total after its own discount, rounded step by step exactly as the
 * bill rounds it (models/bill.ts toBillDTO), so the client's page and the
 * workspace's never differ by a paisa.
 */
export function quoteLineTotal(line: { price: number; qty: number; discountPct: number }) {
  const gross = round2(line.price * line.qty)
  return round2(gross - round2((gross * line.discountPct) / 100))
}

/**
 * Why a client's answer can't be taken, or null when it can. Pure: the
 * route checks it against the quotation it loaded, and the write itself
 * repeats the same conditions so a race can't slip past.
 */
export function reviewRefusal(
  current: { status: string; remarks: number; lines: number },
  values: { remark?: string; decision?: string; lineIndex?: number }
): { status: number; message: string } | null {
  // A remark about a line has to be about a line that exists.
  if (values.lineIndex !== undefined && values.lineIndex >= current.lines) {
    return { status: 400, message: "That line isn't on this quotation" }
  }
  if (values.remark && current.remarks >= MAX_QUOTE_REMARKS) {
    return {
      status: 409,
      message: "This quotation can't take any more remarks. Get in touch with them directly.",
    }
  }
  // Saying the same thing again with nothing to add only repeats the owner's
  // notification.
  if (values.decision && !values.remark && current.status === values.decision) {
    return { status: 409, message: "You have already said that." }
  }
  return null
}

export function toPublicQuote(
  bill: HydratedDocument<BillDocument>,
  businessName: string,
  timeZone: string
): PublicQuote {
  return {
    number: bill.number,
    business: businessName,
    customer: bill.customer.name,
    lines: bill.lines.map((line) => ({
      name: line.name,
      unit: line.unit,
      price: line.price,
      qty: line.qty,
      discountPct: line.discountPct,
      total: quoteLineTotal(line),
    })),
    subtotal: bill.subtotal,
    discountTotal: bill.discountTotal,
    taxable: bill.taxable,
    vatRate: bill.vatRate,
    vatAmount: bill.vatAmount,
    total: bill.total,
    note: bill.note ?? null,
    issuedOn: (bill.createdAt as Date).toISOString(),
    timeZone,
    status: bill.review?.status ?? "pending",
    decidedAt: bill.review?.decidedAt
      ? (bill.review.decidedAt as Date).toISOString()
      : null,
    clientName: bill.review?.clientName ?? null,
    remarks: (bill.review?.remarks ?? []).map((one) => ({
      lineIndex: one.lineIndex ?? null,
      text: one.text,
      author: one.author,
      fromClient: one.fromClient,
      at: (one.at as Date).toISOString(),
    })),
  }
}
