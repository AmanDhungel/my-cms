import { z } from "zod"

import { fail, handleApiError, ok, readJson } from "@/lib/api-response"
import { auditLogin, findLoginAccount } from "@/lib/auth/login-audit"
import { loginRefusal, recordLoginFailure, recordLoginSuccess } from "@/lib/auth/login-throttle"
import { startMobileSession } from "@/lib/auth/mobile-sessions"
import { verifyCredentials } from "@/lib/auth/verify-credentials"
import { buildMe } from "@/lib/me"
import { clientIp } from "@/lib/security/client-ip"
import { tooManyMessage } from "@/lib/security/rate-limit"

export const runtime = "nodejs"

/** What the web's login form says for every refusal (src/components/auth/login-form.tsx). */
const LOGIN_REFUSED = "Email or password is incorrect"

/** Strings only: an object such as {"$ne": null} is refused before any query. */
const mobileLoginSchema = z.object({
  email: z.string().max(320),
  password: z.string().max(1024),
  deviceName: z.string().trim().max(120).optional(),
})

/**
 * Mobile sign-in. The same password check as the web (lib/auth/
 * verify-credentials.ts), the same limits and buckets (lib/auth/
 * login-throttle.ts: failures per email+IP and per email, attempts per IP)
 * and the same audit trail; one uniform refusal for a wrong
 * password, an unknown email, a removed or blocked account and a blocked
 * workspace alike.
 */
export async function POST(request: Request) {
  try {
    const values = mobileLoginSchema.parse(await readJson(request))
    const email = values.email.trim().toLowerCase()
    const ip = clientIp(request.headers)

    const [retryAfter, account] = await Promise.all([loginRefusal(email, ip), findLoginAccount(email)])

    if (retryAfter !== null) {
      if (account) void auditLogin(account, "login_rate_limited")
      return fail(tooManyMessage(retryAfter), 429, undefined, { "Retry-After": String(retryAfter) })
    }

    const identity = await verifyCredentials({ email: values.email, password: values.password })
    if (!identity) {
      // Only a failure counts against the address (lib/auth/login-throttle.ts).
      await recordLoginFailure(email, ip)
      if (account) void auditLogin(account, "login_failed")
      return fail(LOGIN_REFUSED, 401)
    }
    await recordLoginSuccess(email, ip).catch(() => undefined)

    const tokens = await startMobileSession(identity, values.deviceName)
    const user = await buildMe({
      id: identity.id,
      name: identity.name,
      email: identity.email,
      role: identity.role,
      businessId: identity.businessId,
    })
    if (account) void auditLogin(account, "login_succeeded")

    return ok({ ...tokens, user })
  } catch (error) {
    return handleApiError(error)
  }
}
