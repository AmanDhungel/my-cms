/**
 * Outgoing email, through Resend's HTTP API (https://resend.com/docs/api-reference/emails/send-email).
 *
 * A plain fetch rather than an SDK: one endpoint, no new dependency. Unset
 * RESEND_API_KEY or EMAIL_FROM and email is simply off — the callers check
 * `emailConfigured()` and fall back to what EMS did before it sent mail.
 */

export function emailConfigured() {
  return Boolean(process.env.RESEND_API_KEY?.trim() && process.env.EMAIL_FROM?.trim())
}

export type OutgoingEmail = {
  to: string
  subject: string
  text: string
  html: string
}

export async function sendEmail(message: OutgoingEmail) {
  const key = process.env.RESEND_API_KEY?.trim()
  const from = process.env.EMAIL_FROM?.trim()
  if (!key || !from) throw new Error("Email is not configured (RESEND_API_KEY, EMAIL_FROM)")

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from, ...message, to: [message.to] }),
    // A slow provider must not hold the request open indefinitely.
    signal: AbortSignal.timeout(10_000),
  })

  if (!response.ok) {
    // The body names the problem (bad key, unverified domain…) and never
    // carries the message itself.
    const detail = await response.text().catch(() => "")
    throw new Error(`Resend answered ${response.status}: ${detail.slice(0, 300)}`)
  }
}

/** Escapes text for an HTML email body. */
export function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/**
 * The address links in emails point at. Taken from APP_URL, never from the
 * request's Host header: anyone can send a request with a forged Host, and
 * a reset link built from it would deliver the victim's token to the forger.
 * In development, with APP_URL unset, the request's own origin is fine.
 */
export function appUrl(requestOrigin: string): string | null {
  const configured = process.env.APP_URL?.trim()
  if (configured) {
    try {
      return new URL(configured).origin
    } catch {
      return null
    }
  }
  return process.env.NODE_ENV === "development" ? requestOrigin : null
}
