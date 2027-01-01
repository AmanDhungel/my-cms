import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { returnPath } from "@/lib/security/safe-url"

describe("where sign-in returns to", () => {
  it("keeps a same-site path", () => {
    assert.equal(returnPath("/dashboard/sales/42?tab=review", "ems.test"), "/dashboard/sales/42?tab=review")
  })

  it("reduces the gate's absolute address on this host to its path", () => {
    assert.equal(returnPath("https://ems.test/admin", "ems.test"), "/admin")
    assert.equal(returnPath("http://localhost:3000/dashboard/people", "localhost:3000"), "/dashboard/people")
  })

  it("refuses anywhere else", () => {
    assert.equal(returnPath("https://evil.test/dashboard", "ems.test"), null)
    assert.equal(returnPath("//evil.test/x", "ems.test"), null)
    assert.equal(returnPath("/\\evil.test", "ems.test"), null)
    assert.equal(returnPath("javascript:alert(1)", "ems.test"), null)
    assert.equal(returnPath("https://ems.test/x", null), null)
  })

  it("never sends you back to the login page", () => {
    assert.equal(returnPath("/login", "ems.test"), null)
    assert.equal(returnPath("https://ems.test/login?callbackUrl=%2Fadmin", "ems.test"), null)
    assert.equal(returnPath("", "ems.test"), null)
    assert.equal(returnPath(undefined, "ems.test"), null)
  })
})
