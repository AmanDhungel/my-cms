import Link from "next/link"

import { StatusPanel, primaryButtonClass } from "@/components/dashboard/ui"

/**
 * A record that isn't there (or isn't this workspace's), or a dashboard
 * address that doesn't exist (see [...missing]). Drawn inside the shell, so
 * the sidebar is still there to go somewhere else.
 */
export default function DashboardNotFound() {
  return (
    <StatusPanel
      eyebrow="404 · Not found"
      title="That isn't here"
      message="It may have been deleted, belong to another workspace, or the link may be out of date."
      actions={
        <Link href="/dashboard" className={primaryButtonClass}>
          Back to the dashboard
        </Link>
      }
    />
  )
}
