import type { Types } from "mongoose"

import type { SuperAdmin } from "@/lib/auth/guards"
import { AdminAudit, type AdminAction, type AdminTarget } from "@/models/admin-audit"

export type AdminEvent = {
  action: AdminAction
  targetKind: AdminTarget
  targetId: string | Types.ObjectId
  targetLabel?: string
  before?: string
  after?: string
  detail?: string
}

/**
 * Records something a super admin just did (models/admin-audit.ts).
 *
 * Awaited by the routes, so the row exists before they answer, but a failure
 * here is logged and swallowed: an audit write that fails must not undo a
 * block that has already happened — least of all one made in a hurry.
 */
export async function logAdminAction(admin: SuperAdmin, event: AdminEvent) {
  try {
    await AdminAudit.create({
      actor: admin.id,
      actorEmail: admin.email,
      ...event,
      at: new Date(),
    })
  } catch (error) {
    console.error("[admin-audit]", error)
  }
}
