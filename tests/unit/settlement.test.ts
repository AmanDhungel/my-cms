import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  daysPastDue,
  dueOn,
  nextBillPayment,
  purchaseEditProblem,
  purchasePaidPaisa,
  settleStatus,
} from "@/lib/settlement"
import { hasPaisaPrecision } from "@/lib/validations/money"

const status = (total: number, paid: number, due: number, dueDay: string, today: string) =>
  settleStatus({ totalPaisa: total, paidPaisa: paid, duePaisa: due, dueOn: dueDay, today })

describe("payment status chip", () => {
  it("is Paid once nothing is due, however it got there", () => {
    assert.equal(status(1000, 1000, 0, "2026-01-01", "2026-12-31"), "paid")
    // Marked paid by hand, no money recorded: still settled.
    assert.equal(status(1000, 0, 0, "2026-01-01", "2026-12-31"), "paid")
  })

  it("is Unpaid or Partly paid until the due date, then Overdue", () => {
    assert.equal(status(1000, 0, 1000, "2026-10-20", "2026-10-11"), "unpaid")
    assert.equal(status(1000, 400, 600, "2026-10-20", "2026-10-11"), "partly_paid")
    assert.equal(status(1000, 400, 600, "2026-10-20", "2026-10-20"), "partly_paid", "on the due day it is not late yet")
    assert.equal(status(1000, 400, 600, "2026-10-20", "2026-10-21"), "overdue")
    assert.equal(status(1000, 0, 1000, "2026-10-20", "2026-10-21"), "overdue")
  })

  it("falls due the day it was raised when it has no due date", () => {
    assert.equal(dueOn({ on: "2026-10-01" }), "2026-10-01")
    assert.equal(dueOn({ on: "2026-10-01", dueOn: null }), "2026-10-01")
    assert.equal(dueOn({ on: "2026-10-01", dueOn: "2026-10-15" }), "2026-10-15")
  })

  it("counts days across month and year ends", () => {
    assert.equal(daysPastDue("2026-10-11", "2026-10-11"), 0)
    assert.equal(daysPastDue("2026-12-31", "2027-01-01"), 1)
    assert.equal(daysPastDue("2026-10-11", "2026-10-01"), -10)
    assert.equal(daysPastDue("2026-02-28", "2026-03-01"), 1)
  })
})

describe("paid now on a purchase", () => {
  it("is all of it when nothing says otherwise (how every expense was recorded)", () => {
    assert.equal(purchasePaidPaisa({ amountPaisa: 5000 }), 5000)
  })

  it("is what the form says", () => {
    assert.equal(purchasePaidPaisa({ amountPaisa: 5000, paidNowPaisa: 2000 }), 2000)
    assert.equal(purchasePaidPaisa({ amountPaisa: 5000, paidNowPaisa: 0 }), 0)
  })

  it("on an edit from an older client: paid in full stays paid in full at the new amount", () => {
    assert.equal(
      purchasePaidPaisa({ amountPaisa: 7000, previous: { amountPaisa: 5000, paidPaisa: 5000 } }),
      7000
    )
  })

  it("on an edit from an older client: a credit purchase keeps what was paid, never more than the amount", () => {
    assert.equal(
      purchasePaidPaisa({ amountPaisa: 7000, previous: { amountPaisa: 5000, paidPaisa: 2000 } }),
      2000
    )
    assert.equal(
      purchasePaidPaisa({ amountPaisa: 1500, previous: { amountPaisa: 5000, paidPaisa: 2000 } }),
      1500
    )
  })
})

describe("paid now on a purchase with later payments against it", () => {
  it("paid in full stays in full, less what was paid since", () => {
    // 5,000, of which 2,000 at the time and 3,000 later: settled. Raised to
    // 7,000, "in full" at the time is 7,000 − 3,000, not 7,000 again.
    assert.equal(
      purchasePaidPaisa({
        amountPaisa: 7000,
        laterPaisa: 3000,
        previous: { amountPaisa: 5000, paidPaisa: 2000 },
      }),
      4000
    )
  })

  it("a credit purchase keeps its part, within what is left after them", () => {
    assert.equal(
      purchasePaidPaisa({
        amountPaisa: 5000,
        laterPaisa: 1000,
        previous: { amountPaisa: 5000, paidPaisa: 2000 },
      }),
      2000
    )
    assert.equal(
      purchasePaidPaisa({
        amountPaisa: 2500,
        laterPaisa: 1000,
        previous: { amountPaisa: 5000, paidPaisa: 2000 },
      }),
      1500
    )
  })

  it("refuses an amount below what was paid since, or paying past the total", () => {
    assert.equal(purchaseEditProblem({ amountPaisa: 5000, paidPaisa: 2000, laterPaisa: 3000 }), null)
    assert.equal(
      purchaseEditProblem({ amountPaisa: 2000, paidPaisa: 0, laterPaisa: 3000 })?.field,
      "amount"
    )
    const over = purchaseEditProblem({ amountPaisa: 5000, paidPaisa: 2500, laterPaisa: 3000 })
    assert.equal(over?.field, "paidNow")
    assert.match(over?.message ?? "", /Only 20\.00 is left to pay — 30\.00 was paid/)
    assert.equal(
      purchaseEditProblem({ amountPaisa: 5000, paidPaisa: 5001, laterPaisa: 0 })?.message,
      "That is more than it comes to"
    )
  })
})

describe("a bill's flag after its payments change", () => {
  const bill = { totalPaisa: 10000 }

  it("is paid, and remembered as settled by payments, once they cover it", () => {
    assert.deepEqual(
      nextBillPayment({ ...bill, payment: "unpaid", paidPaisa: 10000 }),
      { payment: "paid", settledByPayments: true }
    )
    assert.deepEqual(
      nextBillPayment({ ...bill, payment: "cheque", paidPaisa: 12000 }),
      { payment: "paid", settledByPayments: true }
    )
  })

  it("reopens a bill the payments settled when the only one goes", () => {
    assert.deepEqual(
      nextBillPayment({ ...bill, payment: "paid", settledByPayments: true, paidPaisa: 0 }),
      { payment: "unpaid", settledByPayments: false }
    )
  })

  it("keeps the old rule for a bill marked paid by hand", () => {
    // No payment behind it at all: the owner's word stands.
    assert.equal(nextBillPayment({ ...bill, payment: "paid", paidPaisa: 0 }), null)
    // Some payment still against it: owing again, as before.
    assert.deepEqual(nextBillPayment({ ...bill, payment: "paid", paidPaisa: 4000 }), {
      payment: "unpaid",
      settledByPayments: false,
    })
    // Covered, and already paid: nothing to change.
    assert.equal(nextBillPayment({ ...bill, payment: "paid", paidPaisa: 10000 }), null)
  })

  it("leaves quotations and unpaid bills short of the total alone", () => {
    assert.equal(nextBillPayment({ ...bill, payment: "quotation", paidPaisa: 10000 }), null)
    assert.equal(nextBillPayment({ ...bill, payment: "unpaid", paidPaisa: 4000 }), null)
  })
})

describe("money to two decimals", () => {
  it("accepts rupees and paisa, refuses anything finer", () => {
    assert.equal(hasPaisaPrecision(10), true)
    assert.equal(hasPaisaPrecision(10.5), true)
    assert.equal(hasPaisaPrecision(0.1 + 0.2), true)
    assert.equal(hasPaisaPrecision(1234567.89), true)
    assert.equal(hasPaisaPrecision(10.005), false)
    assert.equal(hasPaisaPrecision(0.001), false)
  })
})
