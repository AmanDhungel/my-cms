import type { Metadata } from "next"

import { PeopleView } from "@/components/dashboard/people/people-view"
import { requirePageRole } from "@/lib/auth/page-guards"
import { connectToDatabase } from "@/lib/mongodb"
import { getWorkspace } from "@/lib/workspace"
import { toBusinessDTO } from "@/models/business"
import { Invite, toInviteDTO } from "@/models/invite"
import { User, toUserDTO } from "@/models/user"

export const metadata: Metadata = { title: "People · EMS" }

export default async function PeoplePage() {
  const viewer = await requirePageRole("owner", "supervisor")

  await connectToDatabase()

  const [business, members, invites] = await Promise.all([
    getWorkspace(viewer),
    // Removed people are listed too, greyed out, so the record of who was
    // here doesn't just vanish from the owner's view.
    User.find({ business: viewer.businessId }).sort({ status: 1, createdAt: 1 }),
    // Live invites only: an expired link can't be used, so it isn't pending.
    Invite.find({
      business: viewer.businessId,
      acceptedAt: { $exists: false },
      expiresAt: { $gt: new Date() },
    })
      .sort({ createdAt: -1 })
      .limit(200),
  ])

  return (
    <PeopleView
      canManage={viewer.role === "owner"}
      viewerId={viewer.id}
      ownerId={String(business.owner)}
      members={members.map(toUserDTO)}
      invites={invites.map(toInviteDTO)}
      workspaceWeek={toBusinessDTO(business).week}
      timeZone={business.timeZone}
    />
  )
}
