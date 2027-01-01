import { redirect } from "next/navigation";

import { EmployeeShell } from "@/components/dashboard/employee-shell";
import { FirstRunModules } from "@/components/dashboard/modules/modules-chooser";
import { OwnerShell } from "@/components/dashboard/owner-shell";
import { loadViewer } from "@/lib/auth/page-guards";
import { isSuperAdmin } from "@/lib/auth/super-admin";
import { Bill } from "@/models/bill";
import { rememberedWorkspace } from "@/lib/auth/membership";
import { Business } from "@/models/business";
import { Customer } from "@/models/customer";
import { InventoryItem } from "@/models/inventory-item";
import { Invite } from "@/models/invite";
import { Notification } from "@/models/notification";
import { Expense } from "@/models/expense";
import { MaintenanceItem } from "@/models/maintenance";
import { Payment } from "@/models/payment";
import { Project } from "@/models/project";
import { WorkRequest } from "@/models/request";
import { Ticket } from "@/models/ticket";
import { User } from "@/models/user";
import { servedUrl } from "@/lib/storage/urls"
import { needsModuleChooser, resolveModules } from "@/lib/modules";

/** Sessions are per-request; nothing under /dashboard may be cached. */
export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: LayoutProps<"/dashboard">) {
  // `proxy.ts` already blocks anonymous requests; `loadViewer` is the second
  // gate, and the one that re-checks membership against the database so a
  // still-valid token can't outlive being removed.
  const me = await loadViewer();

  // Already read with the membership check (lib/auth/membership.ts).
  const business =
    rememberedWorkspace(me) ?? (await Business.findById(me.businessId));

  if (!business) {
    redirect("/login");
  }

  const viewer = {
    name: me.name,
    email: me.email,
    role: me.role,
    businessName: business.name,
    businessLogo: servedUrl(business.logo?.url ?? null),
    superAdmin: isSuperAdmin(me.email),
  };

  if (me.role === "employee") {
    const [shift, unread] = await Promise.all([
      User.findById(me.id).select("shift"),
      // Seeds the crew's bell; the shell polls it from there.
      Notification.countDocuments({
        business: business._id,
        user: me.id,
        readAt: { $exists: false },
      }),
    ]);
    return (
      <EmployeeShell
        viewer={{ ...viewer, shift: shift?.shift ?? null }}
        unread={unread}>
        {children}
      </EmployeeShell>
    );
  }

  /*
   * Asked once: until the owner (or a super admin) has chosen which sections
   * the workspace uses, they get the chooser instead of the dashboard. It is
   * decided here, on the server, so the full sidebar never flashes up first.
   * A supervisor is never asked and sees everything until a choice is made —
   * which is also how every workspace behaved before sections existed.
   */
  if (
    needsModuleChooser({
      modulesConfiguredAt: business.modulesConfiguredAt,
      role: me.role,
      superAdmin: viewer.superAdmin,
    })
  ) {
    return <FirstRunModules role={me.role} businessName={business.name} />;
  }
  const modules = resolveModules(business.enabledModules);

  const [
    people,
    pendingInvites,
    projects,
    tickets,
    inventory,
    sales,
    customers,
    payments,
    expenses,
    maintenance,
    approvals,
    unread,
  ] = await Promise.all([
    User.countDocuments({ business: business._id, status: "active" }),
    Invite.countDocuments({
      business: business._id,
      acceptedAt: { $exists: false },
    }),
    Project.countDocuments({ business: business._id, status: "active" }),
    Ticket.countDocuments({
      business: business._id,
      status: { $nin: ["done", "cancelled"] },
    }),
    InventoryItem.countDocuments({ business: business._id }),
    Bill.countDocuments({ business: business._id, status: "issued" }),
    Customer.countDocuments({ business: business._id }),
    Payment.countDocuments({ business: business._id }),
    Expense.countDocuments({ business: business._id }),
    // Only what is still on the bench; returned items are history.
    MaintenanceItem.countDocuments({
      business: business._id,
      status: { $nin: ["returned", "scrapped"] },
    }),
    WorkRequest.countDocuments({
      business: business._id,
      status: "pending",
    }),
    Notification.countDocuments({
      business: business._id,
      user: me.id,
      readAt: { $exists: false },
    }),
  ]);

  return (
    <OwnerShell
      viewer={viewer}
      modules={modules}
      counts={{
        people,
        pendingInvites,
        projects,
        tickets,
        inventory,
        sales,
        customers,
        payments,
        expenses,
        maintenance,
        approvals,
        unread,
      }}>
      {children}
    </OwnerShell>
  );
}
