"use client"

import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query"
import { toast } from "sonner"

import { ApiRequestError, apiFetch, buildQueryString } from "@/lib/api-client"
import { NAV_COUNTS_KEY } from "@/lib/query-client"
import type { Fix } from "@/lib/geolocation"
import type { AttendanceDTO } from "@/models/attendance"
import type { CheckInDTO } from "@/models/check-in"
import type { CategoryDTO } from "@/models/inventory-category"
import type { AdminBusiness, AdminProject, AdminUser } from "@/lib/admin"
import type { WorkspaceInviteDTO } from "@/models/workspace-invite"
import type { AdminAuditDTO } from "@/models/admin-audit"
import type { BillDTO } from "@/models/bill"
import type { CustomerDTO } from "@/models/customer"
import type { PartyStanding } from "@/lib/ledger"
import type { SalesSummary } from "@/lib/payments"
import type { ItemDTO } from "@/models/inventory-item"
import type { ExpenseDTO } from "@/models/expense"
import type { AccountDTO } from "@/models/account"
import type { MaintenanceDTO } from "@/models/maintenance"
import type { PartyLedger } from "@/lib/ledger"
import type { SiteDTO } from "@/models/site"
import type { PaymentDTO } from "@/models/payment"
import type { ActivityDTO } from "@/models/activity"
import type { ReportColumn, ReportChartData } from "@/lib/reports"
import type { WeekPattern } from "@/lib/week"
import type { OperationDTO } from "@/models/operation"
import type { ScheduleDTO } from "@/models/schedule"
import type { NotificationDTO } from "@/models/notification"
import type { ProjectDTO } from "@/models/project"
import type { RequestDTO } from "@/models/request"
import type {
  BillPayment,
  ProjectStatus,
  RequestStatus,
} from "@/lib/work-constants"
import type { TicketDTO } from "@/models/ticket"
import type { ModuleKey, ModuleState } from "@/lib/modules"
import type { SettleStatus } from "@/lib/settlement"
import type { EstimateDTO } from "@/models/estimate"
import type { UserDTO } from "@/models/user"

export type TicketScope =
  | "today"
  | "in_progress"
  | "in_review"
  | "upcoming"
  | "done"
  | "all"
  | "mine"

/** One place for every key, so invalidation can't drift from the fetches. */
export const keys = {
  tickets: (scope: TicketScope, projectId?: string) =>
    ["tickets", scope, projectId ?? "all"] as const,
  ticket: (id: string) => ["ticket", id] as const,
  attendance: (month?: string, userId?: string) =>
    ["attendance", month ?? "current", userId ?? "me"] as const,
  crewAttendance: (day?: string) => ["attendance", "crew", day ?? "today"] as const,
  visits: (day?: string) => ["attendance", "visits", day ?? "today"] as const,
  activity: (day?: string) => ["activity", day ?? "today"] as const,
  operations: (kind?: string) => ["operations", kind ?? "all"] as const,
  schedules: (from?: string) => ["schedules", from ?? "this-week"] as const,
  calendar: (month?: string) => ["calendar", month ?? "this-month"] as const,
  report: (slug: string, filters: string) => ["report", slug, filters] as const,
  requests: (status?: RequestStatus) => ["requests", status ?? "all"] as const,
  people: (includeRemoved?: boolean) =>
    ["people", includeRemoved ? "all" : "active"] as const,
  projects: (status?: string) => ["projects", status ?? "all"] as const,
  notifications: (unread?: boolean) =>
    ["notifications", unread ? "unread" : "all"] as const,
  unreadCount: () => ["notifications", "count"] as const,
  navCounts: () => NAV_COUNTS_KEY,
  inventoryItems: () => ["inventory", "items"] as const,
  inventoryCategories: () => ["inventory", "categories"] as const,
  bills: () => ["bills"] as const,
  payments: () => ["payments"] as const,
  expenses: () => ["expenses"] as const,
  site: () => ["site"] as const,
  accounts: () => ["accounts"] as const,
  maintenance: () => ["maintenance"] as const,
  partyLedger: (id: string) => ["customers", id, "ledger"] as const,
  customers: () => ["customers"] as const,
  adminOverview: () => ["admin", "overview"] as const,
}

type TicketsResponse = {
  tickets: TicketDTO[]
  /** Totals across the whole scope; the list itself caps closed tickets. */
  counts?: { open: number; inReview: number; blocked: number; done: number }
  /** Closed tickets left out of `tickets` because they are older. */
  closedHidden?: number
}
type TicketResponse = { ticket: TicketDTO; history: CheckInDTO[] }
type AttendanceResponse = {
  month: string
  today: string
  timeZone: string
  week: WeekPattern | null
  days: AttendanceDTO[]
  summary: { present: number; late: number; leave: number; absent: number }
}
type RequestsResponse = {
  requests: RequestDTO[]
  counts: { pending: number; approved: number; rejected: number }
}
type CheckInResponse = {
  ticket: TicketDTO
  checkIn: CheckInDTO
  /** Null when a departure found no arrival to close for that day. */
  attendance: AttendanceDTO | null
}

export function useTickets(scope: TicketScope, projectId?: string) {
  return useQuery({
    queryKey: keys.tickets(scope, projectId),
    queryFn: () =>
      apiFetch<TicketsResponse>(
        `/api/tickets${buildQueryString({ scope, projectId })}`
      ),
  })
}

export function useTicket(id: string) {
  return useQuery({
    queryKey: keys.ticket(id),
    queryFn: () => apiFetch<TicketResponse>(`/api/tickets/${id}`),
  })
}

export function useAttendance(month?: string, userId?: string) {
  return useQuery({
    queryKey: keys.attendance(month, userId),
    queryFn: () =>
      apiFetch<AttendanceResponse>(
        `/api/attendance${buildQueryString({ month, userId })}`
      ),
  })
}

export function useRequests(status?: RequestStatus) {
  return useQuery({
    queryKey: keys.requests(status),
    queryFn: () =>
      apiFetch<RequestsResponse>(
        `/api/requests${buildQueryString({ status })}`
      ),
  })
}

export function usePeople(includeRemoved = false) {
  return useQuery({
    queryKey: keys.people(includeRemoved),
    queryFn: () =>
      apiFetch<{ members: UserDTO[] }>(
        `/api/people${includeRemoved ? "?includeRemoved=1" : ""}`
      ),
  })
}

/**
 * Check in / out. `mutate` is a no-op while one is already in flight, which is
 * the client half of the double-submit guard — the server holds the other half
 * by rejecting a second check-in with 409.
 */
export function useCheckIn(ticketId: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: Fix & { reason?: string; overtimeReason?: string }) =>
      apiFetch<CheckInResponse>(`/api/tickets/${ticketId}/check-in`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateWork(client),
  })
}

export function useCheckOut(ticketId: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: Fix & { reason?: string; overtimeReason?: string }) =>
      apiFetch<CheckInResponse>(`/api/tickets/${ticketId}/check-out`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateWork(client),
  })
}

export function useTicketMaterials(ticketId: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ ticket: TicketDTO }>(
        `/api/tickets/${ticketId}/materials`,
        { method: "PUT", body: JSON.stringify(body) }
      ),
    onSuccess: ({ ticket }) => {
      // Put the saved list straight into every cached copy, so a dialog
      // reopened before the refetch lands doesn't save over it with old lines.
      client.setQueryData<TicketResponse>(keys.ticket(ticket.id), (old) =>
        old ? { ...old, ticket } : old
      )
      client.setQueriesData<TicketsResponse>({ queryKey: ["tickets"] }, (old) =>
        old
          ? {
              ...old,
              tickets: old.tickets.map((row) =>
                row.id === ticket.id ? ticket : row
              ),
            }
          : old
      )
      invalidateWork(client)
    },
  })
}

export function useTicketStatus(ticketId: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: {
      status: string
      blockedReason?: string
      /** What kind of problem, so the owner can sort by cause. */
      blockerReason?: string
      /** What the job is short of, when the cause is material. */
      needs?: { name: string; qty?: number; unit?: string }[]
      /** The sender's own completion photos, the whole list in order. */
      photos?: { url: string }[]
      /** When closing the visit counts as overtime (the server decides). */
      overtimeReason?: string
    }) =>
      apiFetch<{ ticket: TicketDTO }>(`/api/tickets/${ticketId}/status`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateWork(client),
  })
}

/**
 * Start / end shift. A start carries the position and, when the workspace has
 * an office and the person is outside its outer ring, the reason why.
 */
export function useShiftAction() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: {
      action: "start" | "end"
      lat?: number
      lng?: number
      accuracyM?: number
      reason?: string
      note?: string
    }) =>
      apiFetch<{ attendance: AttendanceDTO }>("/api/attendance", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["attendance"] })
    },
  })
}

export function useCreateRequest() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ request: RequestDTO }>("/api/requests", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["requests"] })
    },
  })
}

export function useDecideRequest(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: { status: "approved" | "rejected"; decisionNote?: string }) =>
      apiFetch<{ request: RequestDTO }>(`/api/requests/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["requests"] })
      void client.invalidateQueries({ queryKey: ["attendance"] })
    },
  })
}

export function useCreateTicket() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ ticket: TicketDTO }>("/api/tickets", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateWork(client),
  })
}

/**
 * A check-in moves a ticket, the day's attendance, and every ticket list —
 * plus the project cards (ticket counts) and the calendar that show them.
 */
function invalidateWork(client: QueryClient) {
  void client.invalidateQueries({ queryKey: ["tickets"] })
  void client.invalidateQueries({ queryKey: ["ticket"] })
  void client.invalidateQueries({ queryKey: ["attendance"] })
  void client.invalidateQueries({ queryKey: ["projects"] })
  void client.invalidateQueries({ queryKey: ["calendar"] })
}

/** Turns an API failure into a toast, and hands field errors back to a form. */
export function reportMutationError(
  error: unknown,
  setFieldError?: (path: string, message: string) => void
) {
  if (error instanceof ApiRequestError) {
    if (setFieldError) {
      for (const [path, messages] of Object.entries(error.fieldErrors ?? {})) {
        setFieldError(path, messages[0])
      }
    }
    toast.error(error.message)
    return
  }

  toast.error(
    error instanceof Error ? error.message : "Could not reach the server"
  )
}

export type ProjectWithCounts = ProjectDTO & {
  tickets: { total: number; open: number; blocked: number; done: number }
}

export function useProjects(status?: ProjectStatus) {
  return useQuery({
    queryKey: keys.projects(status),
    queryFn: () =>
      apiFetch<{ projects: ProjectWithCounts[] }>(
        `/api/projects${buildQueryString({ status })}`
      ),
  })
}

export function useCreateProject() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ project: ProjectDTO }>("/api/projects", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["projects"] })
    },
  })
}

export function useSetProjectStatus(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (status: ProjectStatus) =>
      apiFetch<{ project: ProjectDTO }>(`/api/projects/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      }),
    // Archiving cancels the project's open tickets and reopening restores
    // them, so everything that shows tickets moves.
    onSuccess: () => invalidateWork(client),
  })
}

export function useNotifications(unreadOnly = false) {
  return useQuery({
    queryKey: keys.notifications(unreadOnly),
    queryFn: () =>
      apiFetch<{ notifications: NotificationDTO[]; unread: number }>(
        `/api/notifications${unreadOnly ? "?unread=1" : ""}`
      ),
    // The unread badge should not go stale while someone reads the page.
    refetchInterval: 60_000,
  })
}

export function useMarkRead() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (id?: string) =>
      apiFetch<{ marked: number; unread: number }>("/api/notifications", {
        method: "POST",
        body: JSON.stringify(id ? { id } : {}),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["notifications"] })
    },
  })
}

/**
 * Just the badge number. Shares the "notifications" key prefix, so marking
 * anything read invalidates it along with the feed itself. The shell seeds
 * it from the server render; a page below it can read the same number
 * without a seed of its own.
 */
export function useUnreadCount(initial?: number) {
  return useQuery({
    queryKey: keys.unreadCount(),
    queryFn: () =>
      apiFetch<{ unread: number }>("/api/notifications?count=1"),
    initialData: initial === undefined ? undefined : { unread: initial },
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  })
}

/** The owner / supervisor sidebar badges, as /api/nav-counts returns them. */
export type NavCounts = {
  people: number
  pendingInvites: number
  projects: number
  tickets: number
  inventory: number
  sales: number
  customers: number
  payments: number
  expenses: number
  maintenance: number
  approvals: number
  unread: number
}

/**
 * The sidebar badges. A layout isn't re-rendered on navigation, so the
 * server's numbers would otherwise stay as they were on the first load:
 * they seed this, it polls, and every successful mutation marks it stale
 * (lib/query-client.ts) so a count moves as soon as the work does.
 */
export function useNavCounts(initial: NavCounts) {
  return useQuery({
    queryKey: keys.navCounts(),
    queryFn: async () =>
      (await apiFetch<{ counts: NavCounts }>("/api/nav-counts")).counts,
    initialData: initial,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  })
}

export function useUpdateTicket(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ ticket: TicketDTO }>(`/api/tickets/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateWork(client),
  })
}

export function useUpdateProject(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ project: ProjectDTO }>(`/api/projects/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["projects"] })
      void client.invalidateQueries({ queryKey: ["tickets"] })
    },
  })
}

export function useUpdateMember(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ member: UserDTO }>(`/api/people/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidatePeople(client),
  })
}

/** Removal cancels their unstarted tickets, so ticket lists move too. */
export function useRemoveMember(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: () =>
      apiFetch<{
        member: UserDTO
        cancelledTickets: number
        /** Shared tickets they were taken off; the rest of the crew carries on. */
        handedOverTickets?: number
      }>(
        `/api/people/${id}`,
        { method: "DELETE" }
      ),
    onSuccess: () => {
      invalidatePeople(client)
      void client.invalidateQueries({ queryKey: ["tickets"] })
    },
  })
}

function invalidatePeople(client: QueryClient) {
  void client.invalidateQueries({ queryKey: ["people"] })
}

/**
 * Board moves: the id comes with the call rather than the hook, so one
 * mutation serves every card instead of one hook per ticket.
 */
export function useMoveTicket() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      apiFetch<{ ticket: TicketDTO }>(`/api/tickets/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => invalidateWork(client),
  })
}

/* ---------------------------------------------------------------- inventory */

export type CategoryWithCount = CategoryDTO & { items: number }

/** `enabled: false` keeps a custom bill from fetching stock it never uses. */
export function useInventoryItems(enabled = true) {
  return useQuery({
    queryKey: keys.inventoryItems(),
    queryFn: () => apiFetch<{ items: ItemDTO[] }>("/api/inventory/items"),
    enabled,
  })
}

export function useInventoryCategories() {
  return useQuery({
    queryKey: keys.inventoryCategories(),
    queryFn: () =>
      apiFetch<{ categories: CategoryWithCount[] }>(
        "/api/inventory/categories"
      ),
  })
}

export function useCreateItem() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ item: ItemDTO }>("/api/inventory/items", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateInventory(client),
  })
}

export function useUpdateItem(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ item: ItemDTO }>(`/api/inventory/items/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateInventory(client),
  })
}

export function useDeleteItem(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: () =>
      apiFetch<{ id: string }>(`/api/inventory/items/${id}`, {
        method: "DELETE",
      }),
    onSuccess: () => invalidateInventory(client),
  })
}

export function useCreateCategory() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ category: CategoryDTO }>("/api/inventory/categories", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateInventory(client),
  })
}

export function useUpdateCategory(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ category: CategoryDTO }>(`/api/inventory/categories/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateInventory(client),
  })
}

export function useDeleteCategory(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: () =>
      apiFetch<{ id: string }>(`/api/inventory/categories/${id}`, {
        method: "DELETE",
      }),
    onSuccess: () => invalidateInventory(client),
  })
}

/**
 * Items and categories share the "inventory" prefix: renaming a category
 * changes what the item rows read, and adding an item changes the counts the
 * categories tab shows, so both lists move together.
 */
function invalidateInventory(client: QueryClient) {
  void client.invalidateQueries({ queryKey: ["inventory"] })
}

/* -------------------------------------------------------------------- bills */

export function useBills() {
  return useQuery({
    queryKey: keys.bills(),
    // `summary` is worked out over every bill; `bills` is the latest 200.
    queryFn: () =>
      apiFetch<{ bills: BillDTO[]; summary?: SalesSummary; truncated?: boolean }>(
        "/api/bills"
      ),
  })
}

/**
 * Bills still owing, however old, for a payment to be put against — matched
 * on number or customer name when `search` is given.
 */
export function useOpenBills(search: string, enabled = true) {
  const q = search.trim()
  return useQuery({
    queryKey: ["bills", "open", q],
    queryFn: () =>
      apiFetch<{ bills: BillDTO[] }>(
        `/api/bills?open=1${q ? `&q=${encodeURIComponent(q)}` : ""}`
      ),
    enabled,
    placeholderData: (previous) => previous,
  })
}

export function useCreateBill() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ bill: BillDTO }>("/api/bills", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateSales(client),
  })
}

export function useVoidBill(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: () =>
      apiFetch<{ bill: BillDTO }>(`/api/bills/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "void" }),
      }),
    onSuccess: () => invalidateSales(client),
  })
}

/** A sale moves stock, so the inventory lists are no longer current either. */
function invalidateSales(client: QueryClient) {
  void client.invalidateQueries({ queryKey: ["bills"] })
  void client.invalidateQueries({ queryKey: ["inventory"] })
  // A sale can take money at the till (an account and a party move), and is
  // what every party balance is built from.
  void client.invalidateQueries({ queryKey: ["payments"] })
  void client.invalidateQueries({ queryKey: ["accounts"] })
  void client.invalidateQueries({ queryKey: ["khata"] })
  void client.invalidateQueries({ queryKey: ["customers"] })
  void client.invalidateQueries({ queryKey: ["estimates"] })
}

/** Marking a bill paid, unpaid or on cheque after it was raised. */
export function useSetBillPayment(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: { payment: BillPayment; chequeNo?: string }) =>
      apiFetch<{ bill: BillDTO }>(`/api/bills/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    // Accepting a quotation (or turning a sale back into one) moves stock,
    // and every change moves the party's balance.
    onSuccess: () => invalidateSales(client),
  })
}

/* ----------------------------------------------------------------- payments */

export function usePayments() {
  return useQuery({
    queryKey: keys.payments(),
    queryFn: () => apiFetch<{ payments: PaymentDTO[] }>("/api/payments"),
  })
}

export function useCreatePayment() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ payment: PaymentDTO }>("/api/payments", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateMoney(client),
  })
}

export function useUpdatePayment(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ payment: PaymentDTO }>(`/api/payments/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateMoney(client),
  })
}

export function useDeletePayment(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: () =>
      apiFetch<{ id: string }>(`/api/payments/${id}`, { method: "DELETE" }),
    onSuccess: () => invalidateMoney(client),
  })
}

/**
 * A payment can settle a bill, so the bills list moves with the ledger; and
 * it moves the balance of every account it went through.
 */
function invalidateMoney(client: QueryClient) {
  void client.invalidateQueries({ queryKey: ["payments"] })
  void client.invalidateQueries({ queryKey: ["bills"] })
  void client.invalidateQueries({ queryKey: ["accounts"] })
  // Every party balance and statement is read from the same rows.
  void client.invalidateQueries({ queryKey: ["khata"] })
  void client.invalidateQueries({ queryKey: ["customers"] })
}

/* ----------------------------------------------------------------- expenses */

export function useExpenses() {
  return useQuery({
    queryKey: keys.expenses(),
    queryFn: () => apiFetch<{ expenses: ExpenseDTO[] }>("/api/expenses"),
  })
}

export function useCreateExpense() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ expense: ExpenseDTO }>("/api/expenses", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateSpend(client),
  })
}

export function useUpdateExpense(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ expense: ExpenseDTO }>(`/api/expenses/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateSpend(client),
  })
}

export function useDeleteExpense(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: () =>
      apiFetch<{ id: string }>(`/api/expenses/${id}`, { method: "DELETE" }),
    onSuccess: () => invalidateSpend(client),
  })
}

/**
 * A stock purchase raises the shelf and mirrors itself onto the cash ledger,
 * so recording one moves the inventory and the payments lists as well as its
 * own.
 */
function invalidateSpend(client: QueryClient) {
  void client.invalidateQueries({ queryKey: ["expenses"] })
  void client.invalidateQueries({ queryKey: ["payments"] })
  void client.invalidateQueries({ queryKey: ["inventory"] })
  // The money came out of an account, whose balance shows on the Accounts tab.
  void client.invalidateQueries({ queryKey: ["accounts"] })
  void client.invalidateQueries({ queryKey: ["khata"] })
  void client.invalidateQueries({ queryKey: ["customers"] })
}

/* -------------------------------------------------------------- maintenance */

export function useMaintenance() {
  return useQuery({
    queryKey: keys.maintenance(),
    queryFn: () =>
      apiFetch<{ items: MaintenanceDTO[]; uploads: boolean }>(
        "/api/maintenance"
      ),
  })
}

export function useCreateMaintenance() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ item: MaintenanceDTO }>("/api/maintenance", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.maintenance() })
    },
  })
}

export function useUpdateMaintenance(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ item: MaintenanceDTO }>(`/api/maintenance/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.maintenance() })
    },
  })
}

export function useDeleteMaintenance(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: () =>
      apiFetch<{ id: string }>(`/api/maintenance/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.maintenance() })
    },
  })
}

/* ----------------------------------------------------------------- accounts */

export function useAccounts(enabled = true) {
  return useQuery({
    queryKey: keys.accounts(),
    queryFn: () => apiFetch<{ accounts: AccountDTO[] }>("/api/accounts"),
    enabled,
    /*
     * Owner-only, so a supervisor gets a 403 — which is the right answer, not
     * a failure. Retrying it would make three requests to be told the same
     * thing, and the picker hides itself instead.
     */
    retry: false,
  })
}

export function useCreateAccount() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ account: AccountDTO }>("/api/accounts", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateAccounts(client),
  })
}

export function useUpdateAccount(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ account: AccountDTO }>(`/api/accounts/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateAccounts(client),
  })
}

export function useCloseAccount(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: () =>
      apiFetch<{ id: string; archived: boolean; movements: number }>(
        `/api/accounts/${id}`,
        { method: "DELETE" }
      ),
    onSuccess: () => invalidateAccounts(client),
  })
}

/** A balance is derived from the ledger, so both move together. */
function invalidateAccounts(client: QueryClient) {
  void client.invalidateQueries({ queryKey: ["accounts"] })
  void client.invalidateQueries({ queryKey: ["payments"] })
}

/** One party's account with the business: bills, payments, what is owed. */
export function usePartyLedger(id: string) {
  return useQuery({
    queryKey: keys.partyLedger(id),
    queryFn: () =>
      apiFetch<{ party: CustomerDTO; ledger: PartyLedger }>(
        `/api/customers/${id}/ledger`
      ),
    enabled: Boolean(id),
  })
}

/* --------------------------------------------------------------------- site */

export function useSite() {
  return useQuery({
    queryKey: keys.site(),
    queryFn: () =>
      apiFetch<{ site: SiteDTO; uploads: boolean }>("/api/site"),
    // Coming back to the tab re-reads the site, so a save made in another
    // tab is noticed (the builder decides what to do about it).
    staleTime: 0,
    refetchOnWindowFocus: true,
  })
}

export function useSaveSite() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ site: SiteDTO }>("/api/site", {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.site() })
    },
  })
}

/** Publishing is one flag — the subdomain serves it the moment it is set. */
export function usePublishSite() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (published: boolean) =>
      apiFetch<{ site: SiteDTO }>("/api/site", {
        method: "POST",
        body: JSON.stringify({ published }),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.site() })
    },
  })
}

/* -------------------------------------------------------------- super admin */

export type AdminOverview = {
  businesses: AdminBusiness[]
  users: AdminUser[]
  projects: AdminProject[]
  invites: WorkspaceInviteDTO[]
}

export function useAdminOverview() {
  return useQuery({
    queryKey: keys.adminOverview(),
    queryFn: () => apiFetch<AdminOverview>("/api/admin/overview"),
  })
}

/** Blocking either kind reshapes the whole list, so it all refetches. */
export function useBlockUser(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (blocked: boolean) =>
      apiFetch<{ user: UserDTO }>(`/api/admin/users/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ blocked }),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["admin"] })
    },
  })
}

export function useBlockBusiness(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (blocked: boolean) =>
      apiFetch<{ business: unknown }>(`/api/admin/businesses/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ blocked }),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["admin"] })
    },
  })
}

/**
 * Issues a workspace invite. The link comes back once, in the response —
 * only its hash is stored, so it can't be recovered from the list later.
 */
export function useCreateWorkspaceInvite() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ invite: WorkspaceInviteDTO; signupUrl: string }>(
        "/api/admin/invites",
        { method: "POST", body: JSON.stringify(body) }
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["admin"] })
    },
  })
}

export function useRevokeWorkspaceInvite(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: () =>
      apiFetch<{ invite: WorkspaceInviteDTO }>(`/api/admin/invites/${id}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["admin"] })
    },
  })
}

/** What super admins changed lately (models/admin-audit.ts). */
export function useAdminAudit(enabled = true) {
  return useQuery({
    // Under "admin", so every admin mutation above refreshes it too.
    queryKey: ["admin", "audit"] as const,
    queryFn: () =>
      apiFetch<{ entries: AdminAuditDTO[] }>("/api/admin/audit"),
    enabled,
  })
}

/**
 * A one-time password reset link for someone: an owner for a member of
 * their workspace, a super admin for any account. The link comes back once;
 * only its hash is stored.
 */
export function useCreateResetLink(userId: string, as: "owner" | "admin") {
  const client = useQueryClient()

  return useMutation({
    mutationFn: () =>
      apiFetch<{ url: string; expiresAt: string }>(
        as === "admin"
          ? `/api/admin/users/${userId}/reset-link`
          : "/api/password-resets",
        {
          method: "POST",
          body: JSON.stringify(as === "admin" ? {} : { userId }),
        }
      ),
    onSuccess: () => {
      if (as === "admin") void client.invalidateQueries({ queryKey: ["admin"] })
    },
  })
}

/* ---------------------------------------------------------------- customers */

export function useCustomers(enabled = true) {
  return useQuery({
    queryKey: keys.customers(),
    // `standing` and `totals` are added up over every bill on the server.
    queryFn: () =>
      apiFetch<{
        customers: CustomerDTO[]
        standing?: Record<string, PartyStanding>
        totals?: { billed: number; due: number; owing: number }
      }>("/api/customers"),
    enabled,
  })
}

export function useCreateCustomer() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ customer: CustomerDTO }>("/api/customers", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateCustomers(client),
  })
}

export function useUpdateCustomer(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ customer: CustomerDTO }>(`/api/customers/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateCustomers(client),
  })
}

export function useDeleteCustomer(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: () =>
      apiFetch<{ id: string }>(`/api/customers/${id}`, { method: "DELETE" }),
    onSuccess: () => invalidateCustomers(client),
  })
}

function invalidateCustomers(client: QueryClient) {
  void client.invalidateQueries({ queryKey: ["customers"] })
  // The Ledger tab and the balances list read parties by name and kind.
  void client.invalidateQueries({ queryKey: ["khata"] })
}

export type CrewAttendanceRow = {
  user: {
    id: string
    name: string
    role: string
    shift: string | null
    removed: boolean
    /** Their repeating week makes this day a rest day. */
    resting: boolean
    week: WeekPattern | null
  }
  attendance: AttendanceDTO | null
}

type CrewAttendanceResponse = {
  day: string
  today: string
  timeZone: string
  rows: CrewAttendanceRow[]
  summary: {
    crew: number
    present: number
    resting: number
    absent: number
    late: number
    leave: number
    away: number
    stillIn: number
  }
}

export type Visit = {
  id: string
  type: "in" | "out"
  at: string
  user: { id: string; name: string }
  ticket: { id: string; title: string; site: string }
  lat: number
  lng: number
  accuracyM: number | null
  distanceM: number
  insideFence: boolean
  reason: string | null
}

type VisitsResponse = {
  day: string
  today: string
  timeZone: string
  visits: Visit[]
  summary: {
    total: number
    arrivals: number
    departures: number
    outside: number
    people: number
  }
}

type ActivityResponse = {
  day: string
  today: string
  timeZone: string
  entries: ActivityDTO[]
  summary: { total: number; people: number }
}

/** The whole crew's day. Owners and supervisors only — the API enforces it. */
export function useCrewAttendance(day?: string) {
  return useQuery({
    queryKey: keys.crewAttendance(day),
    queryFn: () =>
      apiFetch<CrewAttendanceResponse>(
        `/api/attendance/crew${buildQueryString({ day })}`
      ),
  })
}

/** Arrivals at and departures from tickets, for the same day. */
export function useVisits(day?: string) {
  return useQuery({
    queryKey: keys.visits(day),
    queryFn: () =>
      apiFetch<VisitsResponse>(
        `/api/attendance/visits${buildQueryString({ day })}`
      ),
  })
}

/** The audit trail for one day. Owner only. */
export function useActivity(day?: string) {
  return useQuery({
    queryKey: keys.activity(day),
    queryFn: () =>
      apiFetch<ActivityResponse>(`/api/activity${buildQueryString({ day })}`),
  })
}

// ---- operations ----------------------------------------------------------

type OperationsResponse = {
  operations: OperationDTO[]
  /** Totals by status — the list itself carries only the newest closed ones. */
  counts?: { scheduled: number; done: number; cancelled: number }
}

export type CalendarItem = {
  id: string
  source: "operation" | "ticket"
  kind: string
  title: string
  day: string
  startAt: string
  endAt: string | null
  allDay: boolean
  status: string
  priority: string
  people: string[]
  where: string | null
}

type CalendarResponse = {
  month: string
  today: string
  timeZone: string
  items: CalendarItem[]
  summary: { total: number; operations: number; tickets: number }
}

export type CrewMember = {
  id: string
  name: string
  role: string
  shift: string | null
  /** The week behind the grid, for cells with no row of their own. */
  week: WeekPattern | null
}

type SchedulesResponse = {
  from: string
  days: string[]
  today: string
  timeZone: string
  crew: CrewMember[]
  entries: ScheduleDTO[]
}

/** One kind of operation, or every kind when `kind` is left out. */
export function useOperations(kind?: string) {
  return useQuery({
    queryKey: keys.operations(kind),
    queryFn: () =>
      apiFetch<OperationsResponse>(
        `/api/operations${buildQueryString({ kind })}`
      ),
  })
}

export function useCreateOperation() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ operation: OperationDTO }>("/api/operations", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => refreshOperations(client),
  })
}

export function useUpdateOperation(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ operation: OperationDTO }>(`/api/operations/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    onSuccess: () => refreshOperations(client),
  })
}

export function useDeleteOperation(id: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: () =>
      apiFetch<{ id: string }>(`/api/operations/${id}`, { method: "DELETE" }),
    onSuccess: () => refreshOperations(client),
  })
}

/** One month of everything dated — operations and the tickets beside them. */
export function useCalendar(month?: string) {
  return useQuery({
    queryKey: keys.calendar(month),
    queryFn: () =>
      apiFetch<CalendarResponse>(`/api/calendar${buildQueryString({ month })}`),
  })
}

export function useSchedules(from?: string) {
  return useQuery({
    queryKey: keys.schedules(from),
    queryFn: () =>
      apiFetch<SchedulesResponse>(`/api/schedules${buildQueryString({ from })}`),
  })
}

export function useSetSchedule() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ entry: ScheduleDTO }>("/api/schedules", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["schedules"] })
      void client.invalidateQueries({ queryKey: ["activity"] })
    },
  })
}

export function useClearSchedule() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ id: string }>(`/api/schedules/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["schedules"] })
      void client.invalidateQueries({ queryKey: ["activity"] })
    },
  })
}

/** Every operation write moves the calendar and the log as well as the list. */
function refreshOperations(client: QueryClient) {
  void client.invalidateQueries({ queryKey: ["operations"] })
  void client.invalidateQueries({ queryKey: ["calendar"] })
  void client.invalidateQueries({ queryKey: ["activity"] })
}

// ---- reports -------------------------------------------------------------

export type ReportFilters = {
  from?: string
  to?: string
  employeeId?: string
  customerId?: string
  categoryId?: string
  payment?: string
}

type ReportResponse = {
  slug: string
  blocked: boolean
  missing?: string
  unlock?: string[]
  columns?: ReportColumn[]
  rows?: Record<string, string | number | null>[]
  totals?: { label: string; value: string }[]
  stats?: { label: string; value: string; accent?: boolean }[]
  chart?: ReportChartData
  note?: string
}

/**
 * One report, run server-side. `enabled` is false for a report with nothing
 * behind it, so a blocked page never makes a request it knows will be empty.
 */
export function useReport(
  slug: string,
  filters: ReportFilters,
  enabled = true
) {
  const query = buildQueryString(filters)

  return useQuery({
    enabled,
    queryKey: keys.report(slug, query),
    queryFn: () => apiFetch<ReportResponse>(`/api/reports/${slug}${query}`),
  })
}

export type GroupReportCard = {
  slug: string
  title: string
  subtitle: string
  status: "ready" | "partial" | "blocked"
  missing?: string
  chart: ReportChartData | null
  stats: { label: string; value: string; accent?: boolean }[]
  rows: number
}

type ReportGroupResponse = { group: string; reports: GroupReportCard[] }

/**
 * A whole category's reports in one request — what the hub pages draw. Asking
 * per report would be eight round trips and eight chances for the cards to
 * disagree about the window they cover.
 */
export function useReportGroup(
  group: string,
  filters: ReportFilters,
  enabled = true
) {
  const query = buildQueryString(filters)

  return useQuery({
    enabled,
    queryKey: ["report-group", group, query],
    queryFn: () =>
      apiFetch<ReportGroupResponse>(`/api/report-groups/${group}${query}`),
  })
}

/* ------------------------------------------------------------------ modules */

export type ModulesResponse = {
  modules: ModuleKey[]
  state: ModuleState
  configured: boolean
  configuredAt: string | null
  canEdit: boolean
}

/**
 * Saves which sidebar sections the workspace uses. The sidebar and the
 * dashboard are server-rendered from it, so the caller refreshes the route
 * once this lands.
 */
export function useSaveModules() {
  return useMutation({
    mutationFn: (modules: ModuleKey[]) =>
      apiFetch<ModulesResponse>("/api/organization/modules", {
        method: "PUT",
        body: JSON.stringify({ modules }),
      }),
  })
}

/* -------------------------------------------------------------------- khata */

export type KhataTone = "owe_you" | "you_owe" | "settled"

export type KhataParty = {
  id: string
  name: string
  kind: string
  phone: string | null
  /** + they owe you, − you owe them. */
  balance: number
  tone: KhataTone
}

/** Every party's balance and the To collect / To pay strip (owner only). */
export function useKhata(enabled = true) {
  return useQuery({
    queryKey: ["khata"],
    queryFn: () =>
      apiFetch<{ parties: KhataParty[]; toCollect: number; toPay: number }>("/api/khata"),
    enabled,
    retry: false,
  })
}

export type StatementRowDTO = {
  id: string
  kind: "sale" | "received" | "settled" | "purchase" | "paid"
  on: string
  what: string
  detail: string | null
  billed: number
  paid: number
  running: number
  href: string | null
}

export type PartyStatement = {
  business: { name: string }
  party: CustomerDTO
  today: string
  balance: number
  tone: KhataTone
  statement: {
    from: string | null
    to: string | null
    opening: number
    closing: number
    billed: number
    paid: number
    rows: StatementRowDTO[]
  }
  open: {
    id: string
    kind: "sale" | "purchase"
    what: string
    on: string
    dueOn: string
    href: string | null
    total: number
    paid: number
    due: number
    settlement: SettleStatus
  }[]
  unapplied: { id: string; kind: string; what: string; on: string; amount: number }[]
  aging: Record<string, number>
}

/** One party's statement for a period (the Ledger tab). */
export function usePartyStatement(
  id: string,
  params: { from?: string | null; to?: string | null; types?: string[] }
) {
  const search = new URLSearchParams()
  if (params.from) search.set("from", params.from)
  if (params.to) search.set("to", params.to)
  if (params.types?.length) search.set("types", params.types.join(","))
  const qs = search.toString()
  return useQuery({
    queryKey: ["customers", id, "statement", qs],
    queryFn: () =>
      apiFetch<PartyStatement>(`/api/customers/${id}/statement${qs ? `?${qs}` : ""}`),
    placeholderData: (previous) => previous,
  })
}

/* ---------------------------------------------------------------- estimates */

export function useEstimates() {
  return useQuery({
    queryKey: ["estimates"],
    queryFn: () => apiFetch<{ estimates: EstimateDTO[] }>("/api/estimates"),
  })
}

export function useEstimate(id: string) {
  return useQuery({
    queryKey: ["estimates", id],
    queryFn: () => apiFetch<{ estimate: EstimateDTO }>(`/api/estimates/${id}`),
  })
}

/** An estimate moves nothing else, so only the estimates are refreshed. */
function invalidateEstimates(client: QueryClient) {
  void client.invalidateQueries({ queryKey: ["estimates"] })
}

export function useSaveEstimate(id?: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<{ estimate: EstimateDTO }>(id ? `/api/estimates/${id}` : "/api/estimates", {
        method: id ? "PATCH" : "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateEstimates(client),
  })
}

export function useEstimateStatus(id: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: { action: "send" | "accept" | "decline" | "reopen"; validUntil?: string }) =>
      apiFetch<{ estimate: EstimateDTO }>(`/api/estimates/${id}/status`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateEstimates(client),
  })
}

export function useDuplicateEstimate(id: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () =>
      apiFetch<{ estimate: EstimateDTO }>(`/api/estimates/${id}/duplicate`, { method: "POST" }),
    onSuccess: () => invalidateEstimates(client),
  })
}

export function useDeleteEstimate(id: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => apiFetch<{ id: string }>(`/api/estimates/${id}`, { method: "DELETE" }),
    // Everything but the deleted one's own query: its page is navigating
    // away, and refetching it would only come back "not found".
    onSuccess: () =>
      void client.invalidateQueries({
        queryKey: ["estimates"],
        predicate: (query) => query.queryKey[1] !== id,
      }),
  })
}

/* ---------------------------------------------------- day book, statements */

export type DaybookEntryDTO = {
  id: string
  on: string
  at: number
  type: "sale" | "payment_in" | "purchase" | "purchase_payment" | "expense" | "payment_out"
  direction: "in" | "out"
  method: string
  amount: number
  party: string
  reference: string | null
  note: string | null
  accounts: string[]
  href: string
}

/** Every money movement in a range (owner only). */
export function useDayBook(params: {
  from: string
  to: string
  accountId?: string
  type?: string
  cashOnly?: boolean
}) {
  const search = new URLSearchParams({ from: params.from, to: params.to })
  if (params.accountId) search.set("accountId", params.accountId)
  if (params.type) search.set("type", params.type)
  if (params.cashOnly) search.set("cashOnly", "1")
  const qs = search.toString()
  return useQuery({
    queryKey: ["payments", "day-book", qs],
    queryFn: () =>
      apiFetch<{
        from: string
        to: string
        today: string
        entries: DaybookEntryDTO[]
        /** Over the whole range, even when `entries` stops short. */
        moneyIn: number
        moneyOut: number
        net: number
        count?: number
        truncated?: boolean
      }>(
        `/api/day-book?${qs}`
      ),
    placeholderData: (previous) => previous,
  })
}

export type AccountStatementDTO = {
  account: { id: string; name: string; number: string | null; openingBalance: number; openedOn: string | null; archived: boolean }
  today: string
  opening: number
  closing: number
  moneyIn: number
  moneyOut: number
  rows: { id: string; on: string; direction: "in" | "out"; amount: number; running: number; what: string; detail: string; href: string }[]
  /** Movements in the period; `rows` are the newest of them when truncated. */
  count?: number
  truncated?: boolean
}

export function useAccountStatement(id: string, enabled = true) {
  return useQuery({
    queryKey: ["accounts", id, "statement"],
    queryFn: () => apiFetch<AccountStatementDTO>(`/api/accounts/${id}/statement`),
    enabled,
  })
}
