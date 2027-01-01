import { randomBytes } from "node:crypto"
import type { Types } from "mongoose"

import { logActivity } from "@/lib/activity"
import { HttpError } from "@/lib/api-response"
import { revokeMobileAccess } from "@/lib/auth/mobile-sessions"
import { hashPassword } from "@/lib/auth/password"
import { connectToDatabase } from "@/lib/mongodb"
import { Business } from "@/models/business"
import { hashInviteToken } from "@/models/invite"
import {
  PASSWORD_RESET_TTL_MS,
  PasswordReset,
  resetLinkUsable,
} from "@/models/password-reset"
import { User } from "@/models/user"

/**
 * Password reset links (models/password-reset.ts).
 *
 * The same model as invite links: 256 random bits handed over once, only the
 * SHA-256 kept, a day to live, spent by one atomic write. Who may make one
 * is the routes' business (an owner for their own crew, a super admin for
 * anyone); what a link may do is decided here.
 */

type Id = string | Types.ObjectId

/** Every refusal reads the same, so a token can't be probed for near-misses. */
const NO_LONGER_VALID = "That reset link is no longer valid"

/**
 * A fresh link for one account. Any older link for it stops working now —
 * only the newest one handed out is good.
 */
export async function createResetLink(input: {
  userId: Id
  businessId: Id
  createdBy: Id
  byAdmin: boolean
}) {
  await connectToDatabase()
  const token = randomBytes(32).toString("base64url")
  const now = new Date()
  const expiresAt = new Date(now.getTime() + PASSWORD_RESET_TTL_MS)

  await PasswordReset.updateMany(
    { user: input.userId, usedAt: null, revokedAt: null },
    { $set: { revokedAt: now } }
  )
  await PasswordReset.create({
    user: input.userId,
    business: input.businessId,
    tokenHash: hashInviteToken(token),
    createdBy: input.createdBy,
    byAdmin: input.byAdmin,
    expiresAt,
  })

  return { token, expiresAt }
}

export type PendingReset = {
  name: string
  email: string
  expiresAt: string
}

/**
 * The link behind a raw token and the account it is for, or null for every
 * reason it no longer works: spent, withdrawn, expired, never existed, the
 * account blocked or moved to another workspace since, or its workspace
 * blocked. A link made by an owner also needs the account still active in
 * their workspace; one from a super admin may reach an account that was let
 * go, so it can prove its password when another workspace invites it.
 */
async function loadReset(token: string) {
  if (!token || token.length < 32 || token.length > 128) return null
  await connectToDatabase()

  const row = await PasswordReset.findOne({ tokenHash: hashInviteToken(token) })
  if (!row || !resetLinkUsable(row)) return null

  const user = await User.findById(row.user).select("name email status blockedAt business")
  if (!user || user.blockedAt) return null
  if (String(user.business) !== String(row.business)) return null
  if (user.status === "removed" && !row.byAdmin) return null

  const business = await Business.findById(row.business).select("blockedAt")
  if (business?.blockedAt) return null

  return { row, user }
}

export async function findPendingReset(token: string): Promise<PendingReset | null> {
  const found = await loadReset(token)
  if (!found) return null
  return {
    name: found.user.name,
    email: found.user.email,
    expiresAt: found.row.expiresAt.toISOString(),
  }
}

/**
 * Sets the new password and spends the link. Every session the account had
 * ends with it — web cookies through sessionsValidAfter, mobile tokens
 * through revokeMobileAccess — because whoever needed a reset may not be the
 * only one who knew the old password.
 */
export async function consumeResetLink(token: string, password: string) {
  const found = await loadReset(token)
  if (!found) throw new HttpError(404, NO_LONGER_VALID)
  const { row, user } = found

  // Hashed before the link is claimed: the slow part can't leave a link
  // spent with no password set behind it.
  const passwordHash = await hashPassword(password)
  const now = new Date()

  // Claiming it is one atomic write, so two submissions racing with the same
  // link can't both set a password.
  const claimed = await PasswordReset.findOneAndUpdate(
    { _id: row._id, usedAt: null, revokedAt: null, expiresAt: { $gt: now } },
    { $set: { usedAt: now } }
  )
  if (!claimed) throw new HttpError(404, NO_LONGER_VALID)

  const updated = await User.updateOne(
    { _id: user._id, business: row.business, blockedAt: null },
    { $set: { passwordHash, sessionsValidAfter: now } }
  )
  if (updated.matchedCount !== 1) throw new HttpError(404, NO_LONGER_VALID)
  await revokeMobileAccess([user._id])

  // The person themselves is the actor: they chose the password.
  void logActivity({
    businessId: row.business,
    action: "password_changed",
    actorId: user._id,
    actorName: user.name,
    subject: user.name,
    detail: "with a reset link",
    targetKind: "member",
    targetId: user._id,
    href: "/dashboard/people",
  })

  return { email: user.email, active: user.status === "active" }
}
