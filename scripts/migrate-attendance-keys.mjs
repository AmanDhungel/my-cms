/**
 * Moves attendance and roster rows onto per-workspace keys.
 *
 *   node scripts/migrate-attendance-keys.mjs          # report only
 *   node scripts/migrate-attendance-keys.mjs --write  # apply
 *
 * Both collections were unique on { user, day }, which reaches across
 * workspaces: someone who moved from one to another could not have a row in
 * the new one for a day the old one had already recorded. The models now
 * declare { business, user, day } instead. Mongoose builds that index by
 * itself but never drops the old one, so this does: it makes sure the new
 * index exists first (so uniqueness is never unguarded), then drops the old.
 *
 * Safe to run more than once, and safe either side of the deploy: the code
 * scopes every read and write by workspace and treats a collision with the
 * old index as a refusal, so it works with or without the old index present.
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

const OLD_KEY = { user: 1, day: 1 }
const NEW_KEY = { business: 1, user: 1, day: 1 }

const sameKey = (a, b) => JSON.stringify(a) === JSON.stringify(b)

await mongoose.connect(uri, { dbName })
const db = mongoose.connection.db

for (const name of ["attendances", "schedules"]) {
  console.log(`\n${name}`)

  const exists = await db.listCollections({ name }).hasNext()
  if (!exists) {
    console.log("  no such collection yet — nothing to do")
    continue
  }

  const collection = db.collection(name)
  const indexes = await collection.indexes()
  const old = indexes.find((one) => sameKey(one.key, OLD_KEY) && one.unique)
  const current = indexes.find((one) => sameKey(one.key, NEW_KEY) && one.unique)

  // The old index already guarantees (user, day) is unique, so (business,
  // user, day) can't hold duplicates — but say so rather than assume it.
  const clashes = await collection
    .aggregate([
      { $group: { _id: { business: "$business", user: "$user", day: "$day" }, n: { $sum: 1 } } },
      { $match: { n: { $gt: 1 } } },
      { $limit: 5 },
    ])
    .toArray()

  if (clashes.length > 0) {
    console.log(`  ${clashes.length}+ duplicate (business, user, day) groups — fix these first:`)
    for (const one of clashes) console.log(`    ${JSON.stringify(one._id)} × ${one.n}`)
    continue
  }

  if (current) {
    console.log(`  new index present: ${current.name}`)
  } else {
    console.log("  new index missing: will create { business: 1, user: 1, day: 1 } unique")
    if (write) {
      const created = await collection.createIndex(NEW_KEY, { unique: true })
      console.log(`  created ${created}`)
    }
  }

  if (old) {
    console.log(`  old index present: ${old.name} — will drop`)
    if (write) {
      await collection.dropIndex(old.name)
      console.log(`  dropped ${old.name}`)
    }
  } else {
    console.log("  old index already gone")
  }
}

console.log(write ? "\napplied" : "\ndry run — nothing written. re-run with --write to apply")

await mongoose.disconnect()
