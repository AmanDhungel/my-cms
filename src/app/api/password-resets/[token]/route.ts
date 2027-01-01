import { handleApiError, ok, readJson } from "@/lib/api-response"
import { consumeResetLink } from "@/lib/auth/password-resets"
import { clientIp } from "@/lib/security/client-ip"
import { enforceLimit } from "@/lib/security/rate-limit"
import { newPasswordSchema } from "@/lib/validations/auth"

export const runtime = "nodejs"

/**
 * Public: the token in the address is the whole credential. Sets the new
 * password and spends the link (lib/auth/password-resets.ts). Limited per IP
 * here and in the proxy, and same-origin like every other write.
 */
export async function POST(
  request: Request,
  ctx: { params: Promise<{ token: string }> }
) {
  try {
    await enforceLimit("resetAccept", clientIp(request.headers))
    const { token } = await ctx.params
    const values = newPasswordSchema.parse(await readJson(request))

    const result = await consumeResetLink(token, values.password)
    return ok({ email: result.email, active: result.active })
  } catch (error) {
    return handleApiError(error)
  }
}
