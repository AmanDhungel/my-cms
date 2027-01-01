import { Types } from "mongoose"

import { handleApiError, HttpError, ok, readJson } from "@/lib/api-response"
import { findPendingInvite } from "@/lib/auth/invites"
import { hashPassword, verifyPassword } from "@/lib/auth/password"
import { revokeMobileAccess } from "@/lib/auth/mobile-sessions"
import { isSuperAdmin, SUPER_ADMIN_ADDRESS_MESSAGE } from "@/lib/auth/super-admin"
import { connectToDatabase } from "@/lib/mongodb"
import { logActivity } from "@/lib/activity"
import { notifySupervisors } from "@/lib/notify"
import { acceptInviteSchema, adoptInviteSchema } from "@/lib/validations/auth"
import { Invite } from "@/models/invite"
import { User, toUserDTO } from "@/models/user"
import { enforceLimit } from "@/lib/security/rate-limit"
import { clientIp } from "@/lib/security/client-ip"

export const runtime = "nodejs"

/**
 * Public, but only reachable with a valid token — this is how every
 * non-owner account comes into existence.
 *
 * When the address already has an account (let go by another workspace),
 * the link alone is not enough to take it over: whoever holds it has to
 * know that account's current password, which it keeps.
 */
export async function POST(
  request: Request,
  ctx: RouteContext<"/api/invites/[token]/accept">
) {
  try {
    // Accepting sets a password, so it is limited per IP like registering.
    await enforceLimit("inviteAccept", clientIp(request.headers))
    const { token } = await ctx.params
    const body = await readJson(request)
    const invite = await findPendingInvite(token)
    // An invite can't mint an administrator account (lib/auth/super-admin.ts).
    if (isSuperAdmin(invite.email)) {
      throw new HttpError(403, SUPER_ADMIN_ADDRESS_MESSAGE)
    }

    const connection = await connectToDatabase()

    const existing = await User.findOne({ email: invite.email }).select(
      "status blockedAt +passwordHash"
    )

    // An active account already belongs somewhere; a removed one is free to be
    // adopted, which is how someone let go by one workspace joins another.
    if (existing && existing.status !== "removed") {
      throw new HttpError(409, "That email already has an account")
    }

    // A new account chooses its password; an adopted one proves the one it
    // has, so holding the link is never enough to take somebody's account.
    let passwordHash: string | undefined
    if (existing) {
      const { currentPassword } = adoptInviteSchema.parse(body)
      // Per account as well as per IP: guesses at one account's password
      // stop here whichever addresses they come from.
      await enforceLimit("password", `adopt:${String(existing._id)}`)
      if (!(await verifyPassword(currentPassword, existing.passwordHash))) {
        throw new HttpError(422, "Validation failed", {
          currentPassword: ["That isn't the password this account uses"],
        })
      }
      // A super admin's block is not a workspace matter; joining another
      // workspace doesn't lift it.
      if (existing.blockedAt) {
        throw new HttpError(403, "This account has been blocked")
      }
    } else {
      passwordHash = await hashPassword(acceptInviteSchema.parse(body).password)
    }

    const userId = existing?._id ?? new Types.ObjectId()
    const session = await connection.startSession()

    try {
      await session.withTransaction(async () => {
        // Claim the invite first: a second request racing this one finds
        // nothing to modify and the whole transaction rolls back.
        const claimed = await Invite.updateOne(
          { _id: invite.id, acceptedAt: { $exists: false } },
          { $set: { acceptedAt: new Date(), acceptedBy: userId } },
          { session }
        )

        if (claimed.modifiedCount !== 1) {
          throw new HttpError(409, "That invite has already been used")
        }

        const membership = {
          name: invite.name,
          email: invite.email,
          phone: invite.phone,
          role: invite.role,
          business: invite.businessId,
          shift: invite.shift,
          status: "active" as const,
        }

        if (existing) {
          // Guarded on "removed" so two racing invites can't both adopt them.
          const adopted = await User.updateOne(
            { _id: userId, status: "removed" },
            // Sessions from before the adoption belong to whoever held the
            // account then; they stop working now (lib/auth/guards.ts). The
            // password stays as proven; the old workspace's personal week
            // goes, so the new one's standard week applies.
            {
              $set: { ...membership, sessionsValidAfter: new Date() },
              $unset: { removedAt: "", week: "" },
            },
            { session }
          )

          if (adopted.modifiedCount !== 1) {
            throw new HttpError(409, "That email already has an account")
          }
        } else {
          await User.create([{ _id: userId, ...membership, passwordHash }], { session })
        }
      })
    } finally {
      await session.endSession()
    }

    const user = await User.findById(userId).orFail()
    // An adopted account starts clean: tokens from its old life stop here,
    // as its old web sessions do through sessionsValidAfter.
    if (existing) await revokeMobileAccess([userId])

    // The new member is their own actor here — nobody else pressed anything.
    await logActivity({
      businessId: invite.businessId,
      action: "member_joined",
      actorId: user._id,
      actorName: user.name,
      subject: user.name,
      detail: `${invite.role}${invite.shift ? ` · shift ${invite.shift}` : ""}`,
      targetKind: "member",
      targetId: user._id,
      href: "/dashboard/people",
    })

    await notifySupervisors({
      businessId: invite.businessId,
      kind: "member_joined",
      title: `${invite.name} joined the workspace`,
      body: `${invite.role} · shift ${invite.shift}`,
      href: "/dashboard/people",
    })

    return ok({ user: toUserDTO(user) }, 201)
  } catch (error) {
    return handleApiError(error)
  }
}
