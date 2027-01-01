import { CardsSkeleton, HeadingSkeleton } from "@/components/dashboard/skeletons"
import { ByShell } from "@/components/dashboard/shell-role"
import { DashboardMain } from "@/components/dashboard/ui"

export default function Loading() {
  return (
    <ByShell
      owner={
        <DashboardMain className="max-w-[900px] gap-5">
          <HeadingSkeleton />
          <CardsSkeleton cards={4} />
        </DashboardMain>
      }
      crew={<CrewFeedSkeleton />}
    />
  )
}

/** The crew screen's heading over a feed: no stat tiles, unlike the others. */
function CrewFeedSkeleton() {
  return (
    <div className="flex flex-col lg:mx-auto lg:w-full lg:max-w-[1040px] lg:px-8">
      <div className="px-5 pt-4 pb-[18px] lg:px-0 lg:pt-7">
        <HeadingSkeleton actions={false} />
      </div>
      <div className="px-5 pb-6 lg:px-0">
        <CardsSkeleton cards={3} />
      </div>
    </div>
  )
}
