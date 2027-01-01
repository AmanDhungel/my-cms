import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { Types } from "mongoose"

import { MAX_QUOTE_REMARKS, quoteLineTotal, reviewRefusal } from "@/lib/quote-review"
import { clientReviewSchema, CLIENT_NAME_MAX } from "@/lib/validations/review"
import { Bill, hashQuoteToken, toBillDTO } from "@/models/bill"

function quotation(review: Record<string, unknown>) {
  return new Bill({
    business: new Types.ObjectId(),
    number: "BILL-0001",
    source: "custom",
    customer: { name: "Sita" },
    lines: [{ name: "Cable", unit: "m", price: 33.33, qty: 3, discountPct: 12.5 }],
    vatRate: 13,
    subtotal: 99.99,
    discountTotal: 12.5,
    taxable: 87.49,
    vatAmount: 11.37,
    total: 98.86,
    payment: "quotation",
    issuedBy: new Types.ObjectId(),
    createdAt: new Date(),
    review,
  })
}

describe("quotation links", () => {
  it("stores only the hash of a new link's token", async () => {
    const bill = quotation({ token: "a".repeat(32), invitedAt: new Date(), status: "pending" })
    await bill.validate()
    assert.equal(bill.review?.token, undefined)
    assert.equal(bill.review?.tokenHash, hashQuoteToken("a".repeat(32)))
    const dto = toBillDTO(bill)
    assert.equal(dto.review?.live, true)
    // What the workspace sees is a fingerprint, never the credential.
    assert.notEqual(dto.review?.token, "a".repeat(32))
    assert.equal(dto.review?.token?.length, 12)
  })

  it("forgets the hash when the link is withdrawn", async () => {
    const bill = quotation({ token: "b".repeat(32), invitedAt: new Date(), status: "pending" })
    await bill.validate()
    // What withdrawing does: on a hashed link review.token is already empty.
    bill.set("review.revokedAt", new Date())
    bill.set("review.token", undefined)
    await bill.validate()
    assert.equal(bill.review?.tokenHash, undefined)
    assert.equal(toBillDTO(bill).review?.live, false)
    assert.equal(toBillDTO(bill).review?.token, null)
  })

  it("leaves the hash alone when something else about the review changes", async () => {
    const bill = quotation({ token: "c".repeat(32), invitedAt: new Date(), status: "pending" })
    await bill.validate()
    bill.set("review.status", "approved")
    await bill.validate()
    assert.equal(bill.review?.tokenHash, hashQuoteToken("c".repeat(32)))
  })

  it("on a stored bill: withdrawing clears the hash, other edits don't touch a legacy token", async () => {
    const stored = (review: Record<string, unknown>) =>
      Bill.hydrate({ ...quotation({}).toObject(), _id: new Types.ObjectId(), review })

    const hashed = stored({ tokenHash: hashQuoteToken("d".repeat(32)), invitedAt: new Date(), status: "pending", remarks: [] })
    hashed.set("review.revokedAt", new Date())
    hashed.set("review.token", undefined)
    await hashed.validate()
    assert.equal(hashed.review?.tokenHash, undefined)

    const legacy = stored({ token: "e".repeat(32), invitedAt: new Date(), status: "pending", remarks: [] })
    legacy.set("review.status", "approved")
    await legacy.validate()
    assert.equal(legacy.review?.token, "e".repeat(32), "upgraded on use, not by an unrelated save")
    assert.equal(toBillDTO(legacy).review?.live, true)
  })

  it("totals a line exactly as the bill does", () => {
    const bill = quotation({})
    for (const line of [
      { price: 33.33, qty: 3, discountPct: 12.5 },
      { price: 0.1, qty: 3, discountPct: 0 },
      { price: 1234.565, qty: 1, discountPct: 7 },
      { price: 19.99, qty: 0.333, discountPct: 33.3 },
    ]) {
      bill.set("lines", [{ name: "x", unit: "pc", ...line }])
      assert.equal(quoteLineTotal(line), toBillDTO(bill).lines[0].net, JSON.stringify(line))
    }
  })
})

describe("a client's answer", () => {
  const current = { status: "pending", remarks: 0, lines: 2 }

  it("takes a remark, a decision, or both", () => {
    assert.equal(reviewRefusal(current, { remark: "Too dear" }), null)
    assert.equal(reviewRefusal(current, { decision: "approved" }), null)
    assert.equal(reviewRefusal(current, { remark: "Fine", decision: "approved" }), null)
  })

  it("refuses a remark on a line that isn't there", () => {
    assert.equal(reviewRefusal(current, { remark: "?", lineIndex: 2 })?.status, 400)
  })

  it("stops taking remarks once the quotation is full", () => {
    const full = { ...current, remarks: MAX_QUOTE_REMARKS }
    assert.equal(reviewRefusal(full, { remark: "One more" })?.status, 409)
    // A decision alone still goes through: it adds nothing to the document.
    assert.equal(reviewRefusal(full, { decision: "approved" }), null)
  })

  it("refuses the same decision again unless it comes with something new", () => {
    const approved = { ...current, status: "approved" }
    assert.equal(reviewRefusal(approved, { decision: "approved" })?.status, 409)
    assert.equal(reviewRefusal(approved, { decision: "approved", remark: "And thanks" }), null)
    assert.equal(reviewRefusal(approved, { decision: "changes_requested" }), null)
  })

  it("clamps the client's name instead of refusing it", () => {
    const parsed = clientReviewSchema.parse({ clientName: `  ${"n".repeat(300)}  `, remark: "Hi" })
    assert.equal(parsed.clientName?.length, CLIENT_NAME_MAX)
    assert.equal(clientReviewSchema.parse({ clientName: "   ", remark: "Hi" }).clientName, undefined)
  })
})
