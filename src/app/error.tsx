"use client"

import { RouteError } from "@/components/dashboard/route-error"

/**
 * Anything outside the dashboard that threw — sign-in, the marketing pages,
 * a workspace's public site. "/" is home on each of those hosts.
 */
export default function RootError({
  error,
  retry,
}: {
  error: unknown
  retry: () => void
}) {
  return (
    <main className="bg-n-50 flex min-h-screen flex-1 flex-col">
      <RouteError
        error={error}
        retry={retry}
        home="/"
        homeLabel="Back to the home page"
      />
    </main>
  )
}
