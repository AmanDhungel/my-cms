"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { cn } from "cn"

import {
  DateRangeFilter,
  withinRange,
  type DateRange,
} from "@/components/dashboard/date-range-filter"
import { Pagination, paginate } from "@/components/dashboard/pagination"
import { ExpensesPanel } from "@/components/dashboard/expenses/expenses-panel"
import { BillDialog, type BillPrefill } from "@/components/dashboard/sales/bill-dialog"
import { EstimatesPanel } from "@/components/dashboard/sales/estimates/estimates-panel"
import {
  PAYMENT_LABELS,
  PaymentChip,
  SettleChip,
} from "@/components/dashboard/sales/payment"
import { PlusIcon } from "@/components/dashboard/nav-icons"
import { RowsSkeleton, StatGridSkeleton } from "@/components/dashboard/skeletons"
import {
  DashboardMain,
  EmptyState,
  PageHeading,
  Panel,
  StatCard,
  primaryButtonClass,
} from "@/components/dashboard/ui"
import { money } from "@/lib/billing"
import { useBills } from "@/lib/queries"
import { EXPENSE_KINDS } from "@/lib/expenses"
import { BILL_PAYMENTS, type BillPayment } from "@/lib/work-constants"

const PER_PAGE = 10

/**
 * Both halves of the money: the bills raised, and what the workspace spent.
 *
 * They share a page because the only useful question spans them — a month's
 * billing means little without what it cost to earn. The expense side is the
 * owner's alone, so a supervisor never sees the tab strip at all.
 */
export function SalesView({
  vatRate,
  canSeeExpenses,
  today,
  initialTab,
  prefill,
  prefillError,
}: {
  vatRate: number
  canSeeExpenses: boolean
  today: string
  /** ?tab=estimates opens the Estimates tab. */
  initialTab?: "bills" | "expenses" | "estimates"
  /** "Convert to sale": the bill form opens filled in from the estimate. */
  prefill?: BillPrefill
  /** Why an estimate couldn't be converted, shown once. */
  prefillError?: string
}) {
  const router = useRouter()
  const tabFor = (wanted?: typeof initialTab) =>
    wanted === "expenses" && !canSeeExpenses ? "bills" : (wanted ?? "bills")
  const [tab, setTab] = React.useState<"bills" | "expenses" | "estimates">(() =>
    tabFor(initialTab)
  )
  // ?tab= can change under a mounted page (a router.replace, back/forward):
  // follow it, rather than only reading it the first time.
  const [seenTab, setSeenTab] = React.useState(initialTab)
  if (seenTab !== initialTab) {
    setSeenTab(initialTab)
    setTab(tabFor(initialTab))
  }
  const [open, setOpen] = React.useState(Boolean(prefill))
  // Set once the bill form saves, so closing it doesn't redirect away.
  const createdRef = React.useRef(false)
  // Why a conversion couldn't start, said once when the page opens.
  React.useEffect(() => {
    if (prefillError) toast.error(prefillError)
  }, [prefillError])
  const [search, setSearch] = React.useState("")
  const [filter, setFilter] = React.useState<BillPayment | "all">("all")
  const [range, setRange] = React.useState<DateRange | undefined>()
  const [page, setPage] = React.useState(1)

  const query = useBills()
  const bills = query.data?.bills ?? []
  // Over every bill, from the server; the list itself is the latest 200.
  const summary = query.data?.summary

  // Every filter puts you back on the first page: page 4 of a list that just
  // became one page long is nothing at all.
  function change<T>(set: (value: T) => void) {
    return (value: T) => {
      set(value)
      setPage(1)
    }
  }

  const needle = search.trim().toLowerCase()
  const visible = bills.filter((bill) => {
    if (filter !== "all" && bill.payment !== filter) return false
    if (!withinRange(bill.createdAt, range)) return false
    if (!needle) return true
    return [bill.number, bill.customer.name, bill.customer.phone].some(
      (field) => field?.toLowerCase().includes(needle)
    )
  })

  const shown = paginate(visible, page, PER_PAGE)

  /*
   * A quotation is a price offered, not money earned, so it stays out of
   * every total here and is counted on its own. What is still owed counts
   * instalments already received: a 29,500 bill with 5,000 paid against it
   * leaves 24,500. All of it is added up on the server over every bill
   * (lib/payments.ts salesSummary), not over the page loaded here.
   */
  const soldCount = summary?.bills ?? 0
  const quoteCount = summary?.quotations ?? 0
  const revenue = summary?.billed ?? 0
  const vat = summary?.vat ?? 0
  const owed = summary?.owed ?? 0
  const chequeCount = summary?.onCheque ?? 0
  const chequeTotal = summary?.chequeDue ?? 0
  const partPaid = summary?.partPaid ?? 0

  return (
    <DashboardMain className="gap-5">
      <PageHeading
        eyebrow="Sales & stock"
        title="Sales"
        subtitle={
          canSeeExpenses
            ? "What you billed and what it cost you, side by side."
            : "Raise a bill by hand or straight from stock, then print it or send it on."
        }
        actions={
          // The expense tab carries its own button, beside its own filters.
          tab === "bills" ? (
            <button
              type="button"
              onClick={() => setOpen(true)}
              className={primaryButtonClass}
            >
              <PlusIcon className="size-3.5" />
              New bill
            </button>
          ) : null
        }
      />

      {/* Bills and estimates for everyone who sells; expenses for the owner. */}
      {(
        <div className="border-n-200 flex w-fit gap-0.5 rounded-md border bg-white p-0.5">
          {(canSeeExpenses
            ? (["bills", "expenses", "estimates"] as const)
            : (["bills", "estimates"] as const)
          ).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setTab(option)}
              aria-pressed={tab === option}
              className={cn(
                "rounded-[5px] px-3 py-1.5 text-[12.5px] capitalize transition-colors",
                tab === option
                  ? "bg-p-100 text-p-700 font-semibold"
                  : "text-n-600 hover:bg-n-100 font-medium"
              )}
            >
              {option}
            </button>
          ))}
        </div>
      )}

      {tab === "estimates" ? (
        <EstimatesPanel vatRate={vatRate} today={today} />
      ) : tab === "expenses" ? (
        <ExpensesPanel
          today={today}
          kinds={EXPENSE_KINDS}
          // What was billed over the same bills this page is showing, so the
          // ledger can answer "and what is left of it".
          revenue={summary ? revenue : undefined}
        />
      ) : (
        <>

      {query.isPending ? (
        <StatGridSkeleton count={4} />
      ) : (
        <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label="BILLS"
            value={soldCount}
            hint={
              quoteCount > 0
                ? `and ${quoteCount} quotation${quoteCount === 1 ? "" : "s"}`
                : undefined
            }
          />
          <StatCard label="BILLED" value={money(revenue)} />
          <StatCard
            label="STILL OWED"
            value={money(owed)}
            accent={owed > 0}
            hint={
              chequeCount > 0
                ? `plus ${money(chequeTotal)} on ${chequeCount} cheque${chequeCount === 1 ? "" : "s"}`
                : partPaid > 0
                  ? `${partPaid} bill${partPaid === 1 ? "" : "s"} part paid`
                  : undefined
            }
          />
          <StatCard label="VAT CHARGED" value={money(vat)} />
        </div>
      )}

      {query.isPending ? (
        <RowsSkeleton rows={4} />
      ) : query.isError ? (
        <EmptyState
          message="Couldn't load the bills. Your connection may have dropped."
          action={
            <button
              type="button"
              onClick={() => void query.refetch()}
              className={primaryButtonClass}
            >
              Try again
            </button>
          }
        />
      ) : bills.length === 0 ? (
        <EmptyState
          message="No bills yet. A custom bill is typed by hand; an inventory bill pulls its prices from stock and takes the quantities off it."
          action={
            <button
              type="button"
              onClick={() => setOpen(true)}
              className={primaryButtonClass}
            >
              New bill
            </button>
          }
        />
      ) : (
        <Panel className="overflow-hidden">
          <div className="border-n-200 flex flex-wrap items-center justify-between gap-3 border-b px-[18px] py-3.5">
            <div className="flex flex-wrap gap-1.5">
              <Chip
                label="All"
                active={filter === "all"}
                onClick={() => change(setFilter)("all")}
              />
              {BILL_PAYMENTS.map((option) => (
                <Chip
                  key={option}
                  label={PAYMENT_LABELS[option]}
                  count={bills.filter((bill) => bill.payment === option).length}
                  active={filter === option}
                  onClick={() => change(setFilter)(option)}
                />
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <DateRangeFilter value={range} onChange={change(setRange)} />
              <label className="border-n-200 bg-n-50 flex min-w-[190px] items-center gap-2 rounded-md border px-2.5 py-2">
                <SearchIcon />
                <input
                  value={search}
                  onChange={(event) => change(setSearch)(event.target.value)}
                  placeholder="Search bills"
                  aria-label="Search bills"
                  className="text-n-900 placeholder:text-n-400 w-full border-none bg-transparent text-[13.5px] outline-none"
                />
              </label>
            </div>
          </div>

          <div className="border-n-200 bg-n-100 hidden grid-cols-[130px_1.4fr_150px_90px_120px_100px] gap-3.5 border-b px-[18px] py-2.5 lg:grid">
            {["BILL", "CUSTOMER", "RAISED", "LINES", "TOTAL", ""].map((head) => (
              <span
                key={head}
                className="text-n-500 font-mono text-[10.5px] tracking-[0.07em]"
              >
                {head}
              </span>
            ))}
          </div>

          {shown.rows.map((bill) => (
            <div
              key={bill.id}
              className={cn(
                "border-n-200/70 hover:bg-n-50 grid gap-3.5 border-b px-[18px] py-3.5 lg:grid-cols-[130px_1.4fr_150px_90px_120px_100px] lg:items-center",
                bill.status === "void" && "opacity-55"
              )}
            >
              <span className="flex items-center gap-2 font-mono text-[12.5px] font-semibold">
                {bill.number}
                {bill.status === "void" ? (
                  <span className="text-s-overdue border-s-overdue/40 rounded-full border px-1.5 text-[10px] tracking-[0.05em] uppercase">
                    void
                  </span>
                ) : null}
              </span>

              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-sm font-semibold">
                  {bill.customer.name}
                </span>
                <span className="text-n-500 flex items-center gap-1.5 truncate text-xs">
                  <PaymentChip
                    payment={bill.payment}
                    chequeNo={bill.chequeNo}
                  />
                  <SettleChip status={bill.settlement} />
                  {[
                    bill.paid > 0 && bill.due > 0
                      ? `${money(bill.paid)} of ${money(bill.total)} paid`
                      : bill.customer.phone,
                    bill.source === "inventory" ? "from stock" : "custom",
                    bill.vatRate > 0 ? `VAT ${bill.vatRate}%` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>

              <span className="text-n-600 text-[12.5px]">
                {new Date(bill.createdAt).toLocaleDateString("en-GB", {
                  day: "2-digit",
                  month: "short",
                  year: "numeric",
                })}
              </span>

              <span className="text-n-600 text-[12.5px]">
                {bill.lines.length}
              </span>

              <span className="flex flex-col gap-0.5">
                <span className="font-mono text-[13px] font-semibold tabular-nums">
                  {money(bill.total)}
                </span>
                {bill.paid > 0 && bill.due > 0 ? (
                  <span className="text-s-overdue font-mono text-[11.5px] tabular-nums">
                    {money(bill.due)} due
                  </span>
                ) : null}
              </span>

              <div className="lg:justify-self-end">
                <Link
                  href={`/dashboard/sales/${bill.id}`}
                  className="border-n-300 text-n-700 hover:bg-n-100 rounded-md border bg-white px-2.5 py-1.5 text-[12.5px] font-semibold"
                >
                  Open
                </Link>
              </div>
            </div>
          ))}

          {visible.length === 0 ? (
            <div className="px-6 py-10 text-center">
              <p className="text-n-500 m-0 text-sm">
                No bill matches that. Clear the search, the dates or the filter
                to see them all.
              </p>
            </div>
          ) : null}

          {query.data?.truncated ? (
            <p className="text-n-500 border-n-200 m-0 border-b px-[18px] py-2.5 text-[12.5px]">
              Showing your latest {bills.length} of {summary?.count ?? bills.length} bills —
              the search and filters look through these. The totals above count every one.
            </p>
          ) : null}

          <Pagination
            page={shown.page}
            pageCount={shown.pageCount}
            from={shown.from}
            to={shown.to}
            total={visible.length}
            noun="bills"
            onPage={setPage}
          />
        </Panel>
      )}
        </>
      )}

      <BillDialog
        open={open}
        vatRate={vatRate}
        today={today}
        prefill={prefill}
        onClose={() => {
          setOpen(false)
          // Closing a conversion without saving leaves the estimate as it
          // was; after a save the bill page is where this goes instead.
          if (prefill && !createdRef.current) {
            setTab("estimates")
            router.replace("/dashboard/sales?tab=estimates")
          }
        }}
        // Straight to the bill, which is where printing and sending live.
        onCreated={(bill) => {
          createdRef.current = true
          router.push(`/dashboard/sales/${bill.id}`)
        }}
      />
    </DashboardMain>
  )
}

function Chip({
  label,
  count,
  active,
  onClick,
}: {
  label: string
  count?: number
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12.5px] transition-colors",
        active
          ? "bg-p-100 border-p-400 text-p-700 font-semibold"
          : "border-n-200 text-n-600 hover:bg-n-100 bg-white font-medium"
      )}
    >
      {label}
      {count ? (
        <span className="font-mono text-[11px] opacity-70">{count}</span>
      ) : null}
    </button>
  )
}

function SearchIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="text-n-400 size-3.5"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      aria-hidden
    >
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4 4" />
    </svg>
  )
}
