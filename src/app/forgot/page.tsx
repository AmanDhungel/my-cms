import type { Metadata } from "next"
import Link from "next/link"
import { connection } from "next/server"

import { ForgotPasswordForm } from "@/components/auth/forgot-password-form"
import { SiteHeader } from "@/components/landing/site-header"
import { emailConfigured } from "@/lib/email"

export const metadata: Metadata = {
  title: "Forgot your password · EMS",
  description: "How to get back into your EMS workspace.",
}

/**
 * With email set up (RESEND_API_KEY, EMAIL_FROM, APP_URL), anyone can have a
 * one-time reset link sent to their inbox. Without it — or when the inbox is
 * gone — a link comes from someone who can vouch for you instead.
 */
export default async function ForgotPage() {
  // Read at request time: whether email is on is deployment config.
  await connection()
  const byEmail =
    (emailConfigured() && Boolean(process.env.APP_URL?.trim())) ||
    process.env.NODE_ENV === "development"

  return (
    <>
      <SiteHeader />
      <main className="bg-n-50 flex min-h-[calc(100vh-60px)] items-center justify-center px-6 py-16">
        <div className="border-n-200 flex w-full max-w-[520px] flex-col gap-4 rounded-[14px] border bg-white p-8">
          <p className="text-p-600 font-mono text-xs tracking-[0.08em] uppercase">
            Forgot your password
          </p>
          <h1 className="font-heading m-0 text-[28px] font-bold tracking-[-0.015em]">
            {byEmail ? "Get a reset link" : "Ask for a reset link"}
          </h1>

          {byEmail ? (
            <>
              <p className="text-n-600 m-0 text-[14.5px] leading-relaxed">
                Enter the email you sign in with and we&rsquo;ll send you a link
                to choose a new password.
              </p>
              <ForgotPasswordForm />
            </>
          ) : (
            <p className="text-n-600 m-0 text-[14.5px] leading-relaxed">
              A new password comes through a one-time link, the same way you
              joined.
            </p>
          )}

          <p className="text-n-700 m-0 mt-2 text-[14px] font-semibold">
            {byEmail ? "No longer have that inbox?" : "Who to ask"}
          </p>
          <ul className="text-n-700 m-0 flex list-none flex-col gap-3 p-0 text-[14px] leading-relaxed">
            <li className="border-n-200 rounded-[10px] border px-4 py-3">
              <span className="font-semibold">On a crew?</span> Ask your
              workspace&rsquo;s owner. They can make a reset link for you from
              People and send it over.
            </li>
            <li className="border-n-200 rounded-[10px] border px-4 py-3">
              <span className="font-semibold">The owner?</span> Ask whoever runs
              EMS for your business — the platform&rsquo;s administrator — for
              a reset link.
            </li>
          </ul>
          <p className="text-n-500 m-0 text-[13px] leading-relaxed">
            A link works once and for 24 hours. Setting a new password signs
            you out everywhere else.
          </p>
          <div className="border-n-200 mt-2 flex flex-wrap gap-2.5 border-t pt-5">
            <Link
              href="/login"
              className="border-n-300 text-n-700 hover:bg-n-100 rounded-md border bg-white px-4 py-2.5 text-sm font-semibold"
            >
              Back to log in
            </Link>
          </div>
        </div>
      </main>
    </>
  )
}
