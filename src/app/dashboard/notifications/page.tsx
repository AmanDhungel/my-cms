import type { Metadata } from "next"

import { NotificationsView } from "@/components/dashboard/notifications-view"
import { loadViewer } from "@/lib/auth/page-guards"
import { connectToDatabase } from "@/lib/mongodb"
import { getWorkspace } from "@/lib/workspace"

export const metadata: Metadata = { title: "Notifications · EMS" }

/**
 * Everyone's own feed. The crew are notified too — work assigned to them,
 * requests decided, tickets signed off — so the page serves every role and
 * only its frame changes.
 */
export default async function NotificationsPage() {
  const viewer = await loadViewer()

  await connectToDatabase()
  const business = await getWorkspace(viewer)

  return (
    <NotificationsView
      timeZone={business.timeZone}
      canSeeLogs={viewer.role === "owner"}
      crew={viewer.role === "employee"}
    />
  )
}
