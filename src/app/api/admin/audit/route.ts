import { handleApiError, ok } from "@/lib/api-response"
import { requireSuperAdmin } from "@/lib/auth/guards"
import { connectToDatabase } from "@/lib/mongodb"
import { AdminAudit, toAdminAuditDTO } from "@/models/admin-audit"

export const runtime = "nodejs"

/**
 * What super admins have changed lately: blocks and unblocks, workspace
 * invites made and withdrawn, reset links made. Newest first; the trail
 * itself is never edited from here.
 */
export async function GET() {
  try {
    await requireSuperAdmin()
    await connectToDatabase()

    const rows = await AdminAudit.find().sort({ at: -1 }).limit(200)
    return ok({ entries: rows.map(toAdminAuditDTO) })
  } catch (error) {
    return handleApiError(error)
  }
}
