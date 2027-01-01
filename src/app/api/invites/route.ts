import type { NextRequest } from "next/server"

import { fail, handleApiError, ok, readJson } from "@/lib/api-response"
import { requireRole } from "@/lib/auth/guards"
import { isSuperAdmin, SUPER_ADMIN_ADDRESS_MESSAGE } from "@/lib/auth/super-admin"
import { connectToDatabase } from "@/lib/mongodb"
import { composeShift, inviteSchema } from "@/lib/validations/auth"
import {
  INVITE_TTL_MS,
  Invite,
  createInviteToken,
  toInviteDTO,
} from "@/models/invite"
import { User } from "@/models/user"

export const runtime = "nodejs"

/**
 * Live invites for the workspace, newest first. Supervisors read them too —
 * the People page already shows them the same list (src/app/dashboard/
 * people/page.tsx:14-37); creating one stays owner-only (POST below).
 */
export async function GET() {
  try {
    const owner = await requireRole("owner", "supervisor")
    await connectToDatabase()

    // Live ones only: an expired link can't be used, and re-inviting the
    // address replaces it. Bounded, since nothing else removes them.
    const invites = await Invite.find({
      business: owner.businessId,
      acceptedAt: { $exists: false },
      expiresAt: { $gt: new Date() },
    })
      .sort({ createdAt: -1 })
      .limit(200)

    return ok({ invites: invites.map(toInviteDTO) })
  } catch (error) {
    return handleApiError(error)
  }
}

/**
 * The only route that can create a crew account. The raw token is returned
 * exactly once — only its hash is stored, so it can never be read back.
 */
export async function POST(request: NextRequest) {
  try {
    const owner = await requireRole("owner")
    const values = inviteSchema.parse(await readJson(request))
    const email = values.email.toLowerCase()

    if (isSuperAdmin(email)) {
      return fail(SUPER_ADMIN_ADDRESS_MESSAGE, 422, {
        email: [SUPER_ADMIN_ADDRESS_MESSAGE],
      })
    }

    await connectToDatabase()

    // A removed account is invitable — that is how someone rejoins, here or
    // at another workspace. An active one is already somewhere.
    if (await User.exists({ email, status: { $ne: "removed" } })) {
      return fail("Someone already signs in with that email", 409, {
        email: ["Someone already signs in with that email"],
      })
    }

    // Replace any unaccepted invite for this email so a re-invite reissues
    // the link instead of tripping the one-live-invite index.
    await Invite.deleteOne({
      business: owner.businessId,
      email,
      acceptedAt: { $exists: false },
    })

    const { token, tokenHash } = createInviteToken()

    const invite = await Invite.create({
      business: owner.businessId,
      name: values.name,
      email,
      phone: values.phone,
      role: values.role,
      shift: composeShift(values.shiftStart, values.shiftEnd),
      message: values.message,
      tokenHash,
      invitedBy: owner.id,
      expiresAt: new Date(Date.now() + INVITE_TTL_MS),
    })

    return ok(
      {
        invite: toInviteDTO(invite),
        // Hand this to the invitee. It is not recoverable afterwards.
        joinUrl: new URL(`/join/${token}`, request.nextUrl.origin).toString(),
      },
      201
    )
  } catch (error) {
    return handleApiError(error)
  }
}
