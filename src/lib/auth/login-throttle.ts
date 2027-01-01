import { clearBy, limitBy, peekBy } from "@/lib/security/rate-limit"
import { loginFailureKey, longestWait, normalizeEmail } from "@/lib/security/rate-rules"

/**
 * Sign-in throttling, shared by the web and mobile logins.
 *
 * Counting every attempt against the address let anyone lock anyone out:
 * five wrong guesses at someone's email and the real owner couldn't sign in
 * for fifteen minutes. So:
 *
 * - the strict limit (loginFailures) is keyed on the email *and* the IP, so
 *   a stranger's guesses only lock the stranger out;
 * - a much looser per-email ceiling (loginEmail) still caps a guess spread
 *   over many IPs;
 * - both are only looked at before the password check and counted after a
 *   failure, so signing in successfully never spends them;
 * - the per-IP limit (loginIp) counts every attempt, as before — the IP is
 *   the guesser's own.
 */

/**
 * Whether this attempt may go ahead. Null when it may; otherwise the seconds
 * to wait. Spends one of the IP's attempts, nothing of the address's.
 */
export async function loginRefusal(email: string, ip: string): Promise<number | null> {
  const address = normalizeEmail(email)
  const results = await Promise.all([
    limitBy("loginIp", ip),
    peekBy("loginFailures", loginFailureKey(address, ip)),
    peekBy("loginEmail", address),
  ])
  return longestWait(results)
}

/** A wrong password (or any refusal): counted against the address. */
export async function recordLoginFailure(email: string, ip: string) {
  const address = normalizeEmail(email)
  await Promise.all([
    limitBy("loginFailures", loginFailureKey(address, ip)),
    limitBy("loginEmail", address),
  ])
}

/**
 * A successful sign-in forgets this browser's earlier typos, so one more
 * slip later doesn't lock its owner out. The per-email ceiling is left as
 * it is: it is somebody else's guesses that fill that one.
 */
export async function recordLoginSuccess(email: string, ip: string) {
  await clearBy("loginFailures", loginFailureKey(email, ip))
}
