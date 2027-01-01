import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { PASSWORD_RESET_TTL_MS, resetLinkUsable } from "@/models/password-reset"
import { adoptInviteSchema, changePasswordSchema, newPasswordSchema } from "@/lib/validations/auth"

describe("password reset links", () => {
  const now = Date.parse("2026-12-01T10:00:00Z")
  const expiresAt = new Date(now + PASSWORD_RESET_TTL_MS)

  it("last a day", () => {
    assert.equal(PASSWORD_RESET_TTL_MS, 24 * 60 * 60 * 1000)
  })

  it("work until spent, withdrawn or out of time", () => {
    assert.equal(resetLinkUsable({ expiresAt }, now), true)
    assert.equal(resetLinkUsable({ expiresAt, usedAt: new Date(now) }, now), false)
    assert.equal(resetLinkUsable({ expiresAt, revokedAt: new Date(now) }, now), false)
    assert.equal(resetLinkUsable({ expiresAt }, expiresAt.getTime()), false)
  })

  it("ask for a password as long as a changed one", () => {
    assert.equal(newPasswordSchema.safeParse({ password: "short", confirm: "short" }).success, false)
    assert.equal(newPasswordSchema.safeParse({ password: "long enough!", confirm: "long enough?" }).success, false)
    assert.equal(newPasswordSchema.safeParse({ password: "long enough!", confirm: "long enough!" }).success, true)
    assert.equal(
      changePasswordSchema.safeParse({ currentPassword: "x", newPassword: "long enough!", confirm: "long enough!" }).success,
      true
    )
  })

  it("make joining with an existing account prove its password", () => {
    assert.equal(adoptInviteSchema.safeParse({ currentPassword: "", terms: true }).success, false)
    assert.equal(adoptInviteSchema.safeParse({ currentPassword: "theirs", terms: true }).success, true)
  })
})
