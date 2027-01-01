import { Schema, type InferSchemaType, type Model } from "mongoose"

import { defineModel } from "@/lib/model"

/** A day: long enough to pass a link on, short enough not to linger. */
export const PASSWORD_RESET_TTL_MS = 24 * 60 * 60 * 1000

/**
 * A one-time link that sets a new password for one account.
 *
 * Three ways one comes about: the person asks for it on /forgot and it is
 * emailed to them (when email is configured — `createdBy` is then the
 * account itself); an owner makes it for a member of their workspace; or a
 * super admin makes it for any account. The last two are passed on the way
 * invite links are.
 */
const passwordResetSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    /** The account's workspace when the link was made; a move voids it. */
    business: { type: Schema.Types.ObjectId, ref: "Business", required: true },
    /**
     * Only the hash is stored. The raw token (256 random bits) exists once,
     * in the link handed over — a database leak can't be replayed into
     * anyone's account.
     */
    tokenHash: { type: String, required: true, unique: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    /** Made from the admin area rather than by the workspace's owner. */
    byAdmin: { type: Boolean, required: true, default: false },
    expiresAt: { type: Date, required: true },
    /** Set by the one atomic write that spends it. */
    usedAt: { type: Date },
    /** A newer link for the same account withdraws this one. */
    revokedAt: { type: Date },
  },
  { timestamps: true }
)

passwordResetSchema.index({ user: 1, usedAt: 1, revokedAt: 1 })
// Rows go a month after they stop working; nothing needs them after that.
passwordResetSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 })

export type PasswordResetDocument = InferSchemaType<typeof passwordResetSchema>

export const PasswordReset: Model<PasswordResetDocument> =
  defineModel<PasswordResetDocument>("PasswordReset", passwordResetSchema)

/** Whether a link still works: unspent, not withdrawn, not past its day. */
export function resetLinkUsable(
  row: { usedAt?: Date | null; revokedAt?: Date | null; expiresAt: Date },
  now = Date.now()
) {
  return !row.usedAt && !row.revokedAt && row.expiresAt.getTime() > now
}
