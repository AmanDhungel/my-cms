import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { SLUG_HOLD_MS, isValidSlug, nextHeldSlugs, tenantFromHost } from "@/lib/tenancy"

describe("tenant addresses", () => {
  it("refuses punycode and other IDNA-reserved labels", () => {
    assert.equal(isValidSlug("xn--pple-43d"), false)
    assert.equal(isValidSlug("ab--cd"), false)
    assert.equal(isValidSlug("balaju"), true)
    assert.equal(isValidSlug("balaju--logistics"), true, "a double hyphen later on is not IDNA's")
  })

  it("still treats a punycode host as a tenant, so it never serves the app", () => {
    assert.equal(tenantFromHost("xn--pple-43d.localhost:3000"), "xn--pple-43d")
  })
})

describe("holding an address after a rename", () => {
  const now = new Date("2026-12-01T00:00:00Z")

  it("holds the old address for the hold period", () => {
    const held = nextHeldSlugs([], "balaju", "balaju-logistics", now)
    assert.deepEqual(held, [{ slug: "balaju", until: new Date(now.getTime() + SLUG_HOLD_MS) }])
  })

  it("drops a hold that has run out, and one on the address being taken back", () => {
    const past = new Date(now.getTime() - 1)
    const later = new Date(now.getTime() + 1000)
    const held = nextHeldSlugs(
      [
        { slug: "old-one", until: past },
        { slug: "balaju", until: later },
        { slug: "kept", until: later },
      ],
      "balaju-logistics",
      "balaju",
      now
    )
    assert.deepEqual(
      held.map((one) => one.slug),
      ["kept", "balaju-logistics"]
    )
  })

  it("adds nothing when the address doesn't change", () => {
    assert.deepEqual(nextHeldSlugs([], "same", "same", now), [])
  })
})
