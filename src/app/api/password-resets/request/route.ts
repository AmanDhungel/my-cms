import { after, type NextRequest } from "next/server"
import { z } from "zod"

import { handleApiError, HttpError, ok, readJson } from "@/lib/api-response"
import { createResetLink } from "@/lib/auth/password-resets"
import { appUrl, emailConfigured, escapeHtml, sendEmail } from "@/lib/email"
import { connectToDatabase } from "@/lib/mongodb"
import { clientIp } from "@/lib/security/client-ip"
import { limitBy, enforceLimit } from "@/lib/security/rate-limit"
import { normalizeEmail } from "@/lib/security/rate-rules"
import { isTenantRequest } from "@/lib/tenancy"
import { Business } from "@/models/business"
import { User } from "@/models/user"

export const runtime = "nodejs"

const requestSchema = z.object({ email: z.email("Enter a valid email").max(320) })

/** Every request gets this answer, whether or not the address has an account. */
const SENT =
  "If that address has an EMS account, a reset link is on its way. It works once, for 24 hours."

/**
 * "Forgot password?": emails a one-time reset link (lib/auth/password-resets.ts).
 *
 * The answer never says whether the address has an account, and it comes
 * back before any lookup: the work runs in `after()`, so response time can't
 * tell the two apart either. Receiving the email is the proof of ownership,
 * so this works for owners and super admins as well as crew.
 */
export async function POST(request: NextRequest) {
  try {
    if (isTenantRequest(request)) throw new HttpError(404, "Not found")

    const origin = appUrl(request.nextUrl.origin)
    const devLog = !emailConfigured() && process.env.NODE_ENV === "development"
    if ((!emailConfigured() && !devLog) || !origin) {
      throw new HttpError(
        503,
        "Password reset by email isn't set up here. Ask your workspace's owner for a reset link."
      )
    }

    await enforceLimit("forgotIp", clientIp(request.headers))
    const { email } = requestSchema.parse(await readJson(request))
    const address = normalizeEmail(email)

    after(async () => {
      try {
        // Over the per-address limit: quietly send nothing more.
        if (!(await limitBy("forgotEmail", address)).ok) return

        await connectToDatabase()
        const user = await User.findOne({ email: address }).select(
          "name email status blockedAt business"
        )
        // Only an account that could sign in afterwards gets a link.
        if (!user || user.status !== "active" || user.blockedAt) return
        const business = await Business.findById(user.business).select("blockedAt")
        if (!business || business.blockedAt) return

        const { token } = await createResetLink({
          userId: user._id,
          businessId: user.business,
          // The person asked for it themselves.
          createdBy: user._id,
          byAdmin: false,
        })
        const link = `${origin}/reset/${token}`

        if (devLog) {
          console.info(`[forgot-password] email is not configured; reset link for ${address}: ${link}`)
          return
        }

        await sendEmail({
          to: user.email,
          subject: "Reset your EMS password",
          text: [
            `Hi ${user.name},`,
            "",
            "Someone asked to reset the password for your EMS account. If it was you, open this link to choose a new one:",
            "",
            link,
            "",
            "It works once and expires in 24 hours. Setting a new password signs you out everywhere else.",
            "If you didn't ask for this, ignore this email — your password stays as it is.",
          ].join("\n"),
          html: `<p>Hi ${escapeHtml(user.name)},</p>
<p>Someone asked to reset the password for your EMS account. If it was you, choose a new one here:</p>
<p><a href="${escapeHtml(link)}">Reset your password</a></p>
<p>It works once and expires in 24 hours. Setting a new password signs you out everywhere else.</p>
<p>If you didn't ask for this, ignore this email — your password stays as it is.</p>`,
        })
      } catch (error) {
        console.error("[forgot-password]", error)
      }
    })

    return ok({ message: SENT })
  } catch (error) {
    return handleApiError(error)
  }
}
