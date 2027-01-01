import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { RATE_LIMITS } from "@/lib/security/limits"
import { loginFailureKey, longestWait, normalizeEmail, windowOf } from "@/lib/security/rate-rules"

describe("sign-in throttling", () => {
  it("keys the strict limit on the address and the IP together", () => {
    assert.equal(loginFailureKey(" Riya@Example.com ", "10.0.0.1"), "riya@example.com|10.0.0.1")
    // The same address from somewhere else is a different bucket, which is
    // what keeps a stranger's guesses from locking its owner out.
    assert.notEqual(loginFailureKey("riya@example.com", "10.0.0.1"), loginFailureKey("riya@example.com", "10.0.0.2"))
    assert.equal(normalizeEmail("  A@B.CO "), "a@b.co")
  })

  it("keeps the per-address ceiling far looser than the per-browser one", () => {
    assert.ok(RATE_LIMITS.loginEmail.max >= 5 * RATE_LIMITS.loginFailures.max)
    assert.equal(RATE_LIMITS.loginFailures.max, 5)
  })

  it("waits for the longest of the limits that refused, and not at all otherwise", () => {
    assert.equal(longestWait([{ ok: true, retryAfter: 900, count: 1 }]), null)
    assert.equal(
      longestWait([
        { ok: false, retryAfter: 120, count: 6 },
        { ok: true, retryAfter: 900, count: 1 },
        { ok: false, retryAfter: 300, count: 21 },
      ]),
      300
    )
  })

  it("places a moment in its fixed window", () => {
    const window = windowOf(15 * 60 * 1000 * 3 + 1_500, 15 * 60)
    assert.equal(window.start, 15 * 60 * 1000 * 3)
    assert.equal(window.end, 15 * 60 * 1000 * 4)
    assert.equal(window.retryAfter, 15 * 60 - 1)
    // Never "try again in 0 seconds".
    assert.equal(windowOf(59_999, 60).retryAfter, 1)
  })
})
