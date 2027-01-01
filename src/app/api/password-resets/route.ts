import type { NextRequest } from "next/server"
import { z } from "zod"

import { logActivity } from "@/lib/activity"
import { handleApiError, HttpError, ok, readJson } from "@/lib/api-response"
import { requireRole } from "@/lib/auth/guards"
import { createResetLink } from "@/lib/auth/password-resets"
import { isSuperAdmin } from "@/lib/auth/super-admin"
import { connectToDatabase } from "@/lib/mongodb"
import { enforceLimit } from "@/lib/security/rate-limit"
import { getWorkspace } from "@/lib/workspace"
import { User } from "@/models/user"

export const runtime = "nodejs"

const resetLinkSchema = z.object({ userId: z.string().trim().min(1).max(64) })

/**
 * An owner makes a password reset link for someone on their crew.
 *
 * EMS sends no email, so this is how a forgotten password gets fixed: the
 * owner hands the link over the way they handed over the invite. Only for an
 * active member of their own workspace, never for themselves (that is the
 * profile page's job), never for an address that administers the platform,
 * and an owner's link only from the workspace's own owner — a co-owner can't
 * take over the account that runs the workspace.
 */
export async function POST(request: NextRequest) {
  try {
    const viewer = await requireRole("owner")
    await enforceLimit("resetLink", viewer.id)
    const { userId } = resetLinkSchema.parse(await readJson(request))

    if (userId === viewer.id) {
      throw new HttpError(409, "Change your own password from your profile")
    }

    await connectToDatabase()
    const [member, business] = await Promise.all([
      User.findOne({ _id: userId, business: viewer.businessId }).select(
        "name email role status blockedAt"
      ),
      getWorkspace(viewer),
    ])

    if (!member || member.status !== "active") {
      throw new HttpError(404, "That person isn't in this workspace")
    }
    if (isSuperAdmin(member.email)) {
      throw new HttpError(
        403,
        "That account administers the platform; its password can't be reset from a workspace"
      )
    }
    if (member.role === "owner" && String(business.owner) !== viewer.id) {
      throw new HttpError(403, "Only the workspace's owner can do that for another owner")
    }
    if (member.blockedAt) {
      throw new HttpError(409, "That account is blocked, so it can't sign in either way")
    }

    const { token, expiresAt } = await createResetLink({
      userId: member._id,
      businessId: viewer.businessId,
      createdBy: viewer.id,
      byAdmin: false,
    })

    void logActivity({
      businessId: viewer.businessId,
      action: "member_updated",
      actorId: viewer.id,
      actorName: viewer.name,
      subject: member.name,
      detail: "made a password reset link",
      targetKind: "member",
      targetId: member._id,
      href: "/dashboard/people",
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
