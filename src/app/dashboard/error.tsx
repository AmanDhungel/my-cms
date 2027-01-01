"use client"

import { RouteError } from "@/components/dashboard/route-error"

/**
 * A page under /dashboard that threw. The layout above this boundary still
 * renders, so the sidebar and header stay and the way out is right there.
 */
export default function DashboardError({
  error,
  retry,
}: {
  error: unknown
  retry: () => void
}) {
  return (
    <RouteError
      error={error}
      retry={retry}
      home="/dashboard"
      homeLabel="Back to the dashboard"
    />
  )
}
