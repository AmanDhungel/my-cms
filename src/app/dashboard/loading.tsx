import {
  HeadingSkeleton,
  PhoneScreenSkeleton,
  RowsSkeleton,
  StatGridSkeleton,
} from "@/components/dashboard/skeletons"
import { ByShell } from "@/components/dashboard/shell-role"
import { DashboardMain } from "@/components/dashboard/ui"

/**
 * Shown on the first navigation into the dashboard, before the server
 * component's data resolves, and for any route without a loading file of its
 * own. The crew get their phone-screen shape, the owner side its page frame.
 */
export default function Loading() {
  return (
    <ByShell
      owner={
        <DashboardMain>
          <HeadingSkeleton />
          <StatGridSkeleton />
          <RowsSkeleton rows={4} />
        </DashboardMain>
      }
      crew={<PhoneScreenSkeleton />}
    />
  )
}
