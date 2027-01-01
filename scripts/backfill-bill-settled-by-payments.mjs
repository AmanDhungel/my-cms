/**
 * Marks bills that their payments settled, so they reopen when those
 * payments go (lib/payments.ts syncBillPayment, Bill.settledByPayments).
 *
 *   node scripts/backfill-bill-settled-by-payments.mjs          # report only
 *   node scripts/backfill-bill-settled-by-payments.mjs --write  # apply
 *
 * Optional. Without it, bills settled before the marker existed keep the old
 * rule: deleting their *only* payment leaves them reading "paid". With it,
 * every issued bill marked paid whose recorded payments cover its total is
 * treated as settled by them. A bill marked paid by hand and only later
 * covered by payments is marked too — the payments are there, so if they go
 * the bill is owed again, which is what the ledger says.
 *
 * Additive and idempotent: one boolean is set, nothing else is touched, and
 * `$unset: { settledByPayments: "" }` on the same bills undoes it.
 */
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, resolve } from "node:path"

import mongoose from "mongoose"

const here = dirname(fileURLToPath(import.meta.url))
const env = readFileSync(resolve(here, "..", ".env.local"), "utf8")
const uri = env.match(/^MONGODB_URI\s*=\s*"?([^"\r\n]+)"?/m)?.[1]
const dbName = env.match(/^MONGODB_DB\s*=\s*"?([^"\r\n]+)"?/m)?.[1]

if (!uri) {
  console.error("No MONGODB_URI in .env.local")
  process.exit(1)
}

const write = process.argv.includes("--write")

await mongoose.connect(uri, { dbName })
const bills = mongoose.connection.db.collection("bills")
const payments = mongoose.connection.db.collection("payments")

const candidates = await bills
  .find(
    { status: "issued", payment: "paid", settledByPayments: { $exists: false } },
    { projection: { number: 1, total: 1, business: 1 } }
  )
  .toArray()

console.log(`bills marked paid without the marker: ${candidates.length}`)

// Whole paisa, the way the app sums money.
const received = new Map(
  (
    await payments
      .aggregate([
        { $match: { direction: "in", bill: { $in: candidates.map((bill) => bill._id) } } },
        {
          $group: {
            _id: "$bill",
            paisa: { $sum: { $round: [{ $multiply: ["$amount", 100] }, 0] } },
          },
        },
      ])
      .toArray()
  ).map((row) => [String(row._id), row.paisa])
)

let marked = 0
for (const bill of candidates) {
  const paid = received.get(String(bill._id)) ?? 0
  if (paid < Math.round(bill.total * 100)) continue
  marked += 1
  console.log(`  ${bill.business} ${bill.number} — covered by its payments`)
  if (write) {
    await bills.updateOne(
      { _id: bill._id, settledByPayments: { $exists: false } },
      { $set: { settledByPayments: true } }
    )
  }
}

console.log(
  write
    ? `applied: ${marked} bill(s) marked as settled by their payments`
    : `dry run — ${marked} bill(s) would be marked. re-run with --write to apply`
)

await mongoose.disconnect()
