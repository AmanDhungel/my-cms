import type { NextRequest } from "next/server"

import { handleApiError, HttpError, ok } from "@/lib/api-response"
import { logAdminAction } from "@/lib/auth/admin-audit"
import { requireSuperAdmin } from "@/lib/auth/guards"
import { createResetLink } from "@/lib/auth/password-resets"
import { connectToDatabase } from "@/lib/mongodb"
import { enforceLimit } from "@/lib/security/rate-limit"
import { User } from "@/models/user"

export const runtime = "nodejs"

/**
 * A super admin makes a password reset link for any account — the way back
 * in for a workspace's owner, who has nobody above them in the workspace to
 * ask, and for someone let go by one workspace who has to prove their
 * password to join the next. Not for the admin's own account (the profile
 * page changes that) and not for a blocked one, which couldn't sign in
 * either way. Recorded in the admin audit trail.
 */
export async function POST(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireSuperAdmin()
    await enforceLimit("resetLink", admin.id)
    const { id } = await ctx.params

    await connectToDatabase()
    const user = await User.findById(id).select("name email business blockedAt")
    if (!user) throw new HttpError(404, "That account doesn't exist")

    if (String(user._id) === admin.id) {
      throw new HttpError(409, "Change your own password from your profile")
    }
    if (user.blockedAt) {
      throw new HttpError(409, "Unblock the account first — a blocked account can't sign in either way")
    }

    const { token, expiresAt } = await createResetLink({
      userId: user._id,
      businessId: user.business,
      createdBy: admin.id,
      byAdmin: true,
    })

    await logAdminAction(admin, {
      action: "reset_link_created",
      targetKind: "user",
      targetId: user._id,
      targetLabel: user.email,
      detail: `good until ${expiresAt.toISOString()}`,
    })

    return ok(
      {
        url: new URL(`/reset/${token}`, request.nextUrl.origin).toString(),
        expiresAt: expiresAt.toISOString(),
      },
      201
    )
  } catch (error) {
    return handleApiError(error)
  }
}
