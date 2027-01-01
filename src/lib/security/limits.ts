/**
 * Every rate limit in the app, in one place. `max` requests per `windowSec`
 * seconds, counted per key (an email, an IP, a user) in a fixed window.
 */
export const RATE_LIMITS = {
  /**
   * Failed sign-ins, per email address and client IP together: the strict
   * one. Keyed on both so a stranger guessing from elsewhere can't lock the
   * owner of the address out (lib/auth/login-throttle.ts).
   */
  loginFailures: { max: 5, windowSec: 15 * 60 },
  /**
   * Failed sign-ins, per email address from anywhere: a loose ceiling on a
   * guess spread over many IPs, set well above anything a person types.
   */
  loginEmail: { max: 50, windowSec: 15 * 60 },
  /** Sign-in attempts, per client IP, whatever their outcome. */
  loginIp: { max: 20, windowSec: 15 * 60 },
  /** Opening a workspace, per client IP. */
  register: { max: 5, windowSec: 60 * 60 },
  /** Accepting an invite (which sets a password), per client IP. */
  inviteAccept: { max: 5, windowSec: 60 * 60 },
  /** Changing a password, or proving one to rejoin, per account. */
  password: { max: 5, windowSec: 60 * 60 },
  /** Making password reset links, per signed-in owner or super admin. */
  resetLink: { max: 20, windowSec: 60 * 60 },
  /** Setting a new password through a reset link, per client IP. */
  resetAccept: { max: 10, windowSec: 60 * 60 },
  /** "Forgot password?" requests, per client IP. */
  forgotIp: { max: 10, windowSec: 60 * 60 },
  /** "Forgot password?" emails, per address — nobody's inbox gets flooded. */
  forgotEmail: { max: 3, windowSec: 60 * 60 },
  /** Picture uploads, per user. */
  uploads: { max: 60, windowSec: 10 * 60 },
  /** Picture deletes, per user (the route is outside the proxy's limits). */
  uploadDeletes: { max: 60, windowSec: 10 * 60 },
  /** Ticket check-ins and check-outs, per user. */
  checkIn: { max: 30, windowSec: 10 * 60 },
  /** Place searches on the ticket map, per user (a GET the proxy doesn't count). */
  geocode: { max: 30, windowSec: 10 * 60 },
  /** Public pages with no session (a quote link, a tenant's site), per IP. */
  publicPage: { max: 120, windowSec: 60 },
  /** Every other signed-in POST / PUT / PATCH / DELETE, per session. */
  mutation: { max: 300, windowSec: 10 * 60 },
} as const

export type RateLimitName = keyof typeof RATE_LIMITS
