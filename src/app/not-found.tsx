import type { Metadata } from "next"
import Link from "next/link"

import { StatusPanel, primaryButtonClass } from "@/components/dashboard/ui"

export const metadata: Metadata = { title: "Page not found" }

/**
 * Any address nothing answers. A workspace's public site lands here too (its
 * host is rewritten under /sites), so the page names no one and points at
 * "/", which is home on either host. Under /dashboard the dashboard's own
 * not-found takes over, inside the shell.
 */
export default function NotFound() {
  return (
    <main className="bg-n-50 flex min-h-screen flex-1 flex-col">
      <StatusPanel
        eyebrow="404 · Not found"
        title="There's nothing at this address"
        message="The link may be out of date, or the address mistyped."
        actions={
          <Link href="/" className={primaryButtonClass}>
            Back to the home page
          </Link>
        }
      />
    </main>
  )
}
