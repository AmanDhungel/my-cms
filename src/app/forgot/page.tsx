import type { Metadata } from "next"
import Link from "next/link"

import { SiteHeader } from "@/components/landing/site-header"

export const metadata: Metadata = {
  title: "Forgot your password · EMS",
  description: "How to get back into your EMS workspace.",
}

/**
 * There is no "email me a link" here, because EMS sends no email. A reset
 * works the way joining does: someone who can vouch for you makes a
 * one-time link and hands it over.
 */
export default function ForgotPage() {
  return (
    <>
      <SiteHeader />
      <main className="bg-n-50 flex min-h-[calc(100vh-60px)] items-center justify-center px-6 py-16">
        <div className="border-n-200 flex w-full max-w-[520px] flex-col gap-4 rounded-[14px] border bg-white p-8">
          <p className="text-p-600 font-mono text-xs tracking-[0.08em] uppercase">
            Forgot your password
          </p>
          <h1 className="font-heading m-0 text-[28px] font-bold tracking-[-0.015em]">
            Ask for a reset link
          </h1>
          <p className="text-n-600 m-0 text-[14.5px] leading-relaxed">
            EMS doesn&rsquo;t send email, so a new password comes through a
            one-time link, the same way you joined.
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
              className="bg-p-500 rounded-md px-4 py-2.5 text-sm font-semibold text-white hover:brightness-[1.06]"
            >
              Back to log in
            </Link>
          </div>
        </div>
      </main>
    </>
  )
}
