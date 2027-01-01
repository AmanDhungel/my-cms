import type { Metadata } from "next"

import { AdminView } from "@/components/admin/admin-view"
import { requireSuperAdminPage } from "@/lib/auth/page-guards"

/** Nothing here may be cached: it is the whole system, per request. */
export const dynamic = "force-dynamic"

export const metadata: Metadata = { title: "Super admin · EMS" }

export default async function AdminPage() {
  // The email is read from the row rather than the token, and checked against
  // the environment — the database has no say in who is a super admin. A
  // session from before a password change is refused here too.
  const me = await requireSuperAdminPage()

  return <AdminView admin={me} />
}
