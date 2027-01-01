import { NextRequest } from "next/server"

import { handlers } from "@/auth";
import { fail } from "@/lib/api-response";
import { auditLogin, findLoginAccount } from "@/lib/auth/login-audit";
import { loginRefusal, recordLoginFailure, recordLoginSuccess } from "@/lib/auth/login-throttle";
import { clientIp } from "@/lib/security/client-ip";
import { tooManyMessage } from "@/lib/security/rate-limit";
import { isTenantRequest } from "@/lib/tenancy";

// Mongoose and bcrypt need the Node.js runtime.
export const runtime = "nodejs";

/*
 * The proxy is kept off the auth routes (see proxy.ts), so it can't stop a
 * tenant site's host from reaching them. A public site has no sign-in; on
 * such a host these answer 404, and on the platform's own host they are
 * Auth.js's handlers — with the credentials sign-in wrapped in:
 *
 * - input typing: email and password must be strings (an object such as
 *   {"$ne": null} is a 422 before Auth.js or any query sees it);
 * - rate limits (lib/auth/login-throttle.ts): 5 failures per email and IP
 *   together, 50 per email from anywhere and 20 attempts per IP, per 15
 *   minutes (429 + Retry-After, with a `url` the Auth.js client can read).
 *   Failures are counted after the password check, so nobody can lock
 *   someone else out by guessing at their address;
 * - an audit trail of successes, failures and rate-limited attempts for
 *   known accounts. Passwords are never logged.
 */
export function GET(request: NextRequest) {
  if (isTenantRequest(request)) return fail("Not found", 404);
  return handlers.GET(request);
}

export async function POST(request: NextRequest) {
  if (isTenantRequest(request)) return fail("Not found", 404);
  if (!request.nextUrl.pathname.endsWith("/callback/credentials")) {
    return handlers.POST(request);
  }

  // The body is read once, here, and Auth.js gets a fresh request carrying
  // the same text: reading a clone and then the original proved unreliable
  // ("Body is unusable" on some sign-ins).
  const text = await request.text().catch(() => "");
  const body = parseCredentials(text, request.headers.get("content-type") ?? "");
  const origin = request.nextUrl.origin;
  // The Auth.js client parses `url` from the body, so every refusal carries one.
  const refuse = (status: number, error: string, code: string, headers?: Record<string, string>) =>
    Response.json(
      { error: code === "RateLimited" ? error : "Validation failed", url: `${origin}/login?error=${code}&code=${encodeURIComponent(error)}` },
      { status, headers }
    );

  if (!body || typeof body.email !== "string" || typeof body.password !== "string") {
    return refuse(422, "Validation failed", "CredentialsSignin");
  }

  const email = body.email.trim().toLowerCase();
  const ip = clientIp(request.headers);
  const [retryAfter, account] = await Promise.all([loginRefusal(email, ip), findLoginAccount(email)]);

  if (retryAfter !== null) {
    if (account) void auditLogin(account, "login_rate_limited");
    return refuse(429, tooManyMessage(retryAfter), "RateLimited", { "Retry-After": String(retryAfter) });
  }

  const response = await handlers.POST(
    new NextRequest(request.url, { method: "POST", headers: request.headers, body: text })
  );
  // A session cookie in the answer is the only sign of a successful sign-in.
  const signedIn = response.headers
    .getSetCookie()
    .some((cookie) => /authjs\.session-token=[^;]+/.test(cookie));
  // Counted before answering, so the next attempt already sees it. Only a
  // failure counts; forgetting earlier typos must never cost a sign-in.
  if (signedIn) await recordLoginSuccess(email, ip).catch(() => undefined);
  else await recordLoginFailure(email, ip);
  if (account) void auditLogin(account, signedIn ? "login_succeeded" : "login_failed");
  return response;
}

function parseCredentials(text: string, type: string): Record<string, unknown> | null {
  try {
    if (text.length > 16_384) return null;
    if (type.includes("application/json")) {
      const parsed = JSON.parse(text);
      return parsed && typeof parsed === "object" ? parsed : null;
    }
    return Object.fromEntries(new URLSearchParams(text));
  } catch {
    return null;
  }
}
