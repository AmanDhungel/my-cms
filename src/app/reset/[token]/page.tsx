import type { Metadata } from "next"
import Link from "next/link"

import { ResetPasswordForm } from "@/components/auth/reset-password-form"
import { SiteHeader } from "@/components/landing/site-header"
import { findPendingReset } from "@/lib/auth/password-resets"

/** The link decides what renders, so this is never cached. */
export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Set a new password · EMS",
  robots: { index: false, follow: false },
  // The token is in this page's address: never hand it to another site.
  referrer: "no-referrer",
}

export default async function ResetPage({
  params,
}: {
  params: Promise<{ token: string }>
}) {
  const { token } = await params
  // Spent, withdrawn, expired and never-existed all read the same.
  const pending = await findPendingReset(token).catch(() => null)

  return (
    <>
      <SiteHeader />
      <main className="bg-n-50 flex min-h-[calc(100vh-60px)] items-center justify-center px-6 py-16">
        {pending ? (
          <ResetPasswordForm token={token} reset={pending} />
        ) : (
          <div className="flex w-full max-w-[420px] flex-col gap-4">
            <p className="text-s-overdue font-mono text-xs tracking-[0.08em] uppercase">
              Link expired
            </p>
            <h1 className="font-heading m-0 text-[30px] font-bold tracking-[-0.015em]">
              That reset link is no longer valid
            </h1>
            <p className="text-n-600 m-0 text-[14.5px] leading-relaxed">
              A reset link works once and for 24 hours, and a newer one
              replaces it. Ask for a fresh one.
            </p>
            <div className="border-n-300 mt-1 flex flex-col gap-2.5 border-t border-dashed pt-4">
              <Link href="/forgot" className="text-sm font-semibold">
                Who to ask
              </Link>
              <Link href="/login" className="text-n-500 text-[13.5px]">
                ← Back to log in
              </Link>
            </div>
          </div>
        )}
      </main>
    </>
  )
}
