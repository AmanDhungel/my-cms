/**
 * The pure half of the rate limiter (lib/security/rate-limit.ts): windows,
 * waits and keys. No database and no framework imports, so the unit tests
 * can load it.
 */

export type LimitResult = { ok: boolean; retryAfter: number; count: number }

/**
 * The fixed window `now` falls in: where it starts and ends, and how many
 * whole seconds (at least one) until the next one opens.
 */
export function windowOf(now: number, windowSec: number) {
  const windowMs = windowSec * 1000
  const start = Math.floor(now / windowMs) * windowMs
  const end = start + windowMs
  return { start, end, retryAfter: Math.max(1, Math.ceil((end - now) / 1000)) }
}

/** The longest wait among the refusals, or null when none of them refused. */
export function longestWait(results: readonly LimitResult[]): number | null {
  const refused = results.filter((result) => !result.ok)
  return refused.length > 0 ? Math.max(...refused.map((result) => result.retryAfter)) : null
}

export function normalizeEmail(email: string) {
  return email.trim().toLowerCase()
}

/**
 * The key failed sign-ins are counted under for the strict limit: the
 * address and the IP together, so a stranger guessing at somebody's address
 * fills a bucket of their own rather than the owner's.
 */
export function loginFailureKey(email: string, ip: string) {
  return `${normalizeEmail(email)}|${ip}`
}
