"use client"

import * as React from "react"
import { useSession } from "next-auth/react"
import { toast } from "sonner"
import { cn } from "cn"

import {
  emsDialogContent,
  emsDialogOverlay,
} from "@/components/dashboard/dialog-chrome"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { FieldError, FieldLabel, inputClass } from "@/components/auth/field"
import {
  AccountAllocationField,
  allocationPayload,
  draftFrom,
  emptyAllocationDraft,
  previousOf,
  validateAllocation,
  type AllocationDraft,
} from "@/components/dashboard/account-allocation-field"
import {
  PartyPicker,
  rememberAccount,
  useAccountFor,
  useCanSeeAccounts,
} from "@/components/dashboard/money-pickers"
import { money, quantity } from "@/lib/billing"
import {
  EXPENSE_KIND_GROUPS,
  isPayroll,
  kindLabel,
  linesTotal,
  movesStock,
  payeeLabel,
} from "@/lib/expenses"
import {
  reportMutationError,
  useCreateExpense,
  useInventoryItems,
  usePeople,
  useUpdateExpense,
} from "@/lib/queries"
import { loadExpenseSchemas } from "@/lib/lazy-schemas"
import { toPaisa } from "@/lib/allocations"
import { purchasePaidPaisa } from "@/lib/settlement"
import { useUnsavedGuard } from "@/lib/use-unsaved-guard"
import type { ExpenseDTO } from "@/models/expense"
import {
  PAYMENT_METHODS,
  type ExpenseKind,
  type PaymentMethod,
} from "@/lib/work-constants"

type Errors = Partial<Record<string, string>>

const DISCARD = "Discard what you've entered here?"

const METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "Cash",
  cheque: "Cheque",
  bank: "Bank transfer",
  online: "Online",
}

/** A line being typed, where every number is still a string. */
type DraftLine = {
  key: string
  itemId: string
  name: string
  unit: string
  qty: string
  cost: string
  /** What the shelf holds now, shown so a correction can be sanity-checked. */
  stock: number
}

let seq = 0
const nextKey = () => `line-${(seq += 1)}`

export function ExpenseDialog({
  open,
  onClose,
  today,
  kinds,
  initialKind,
  editing,
}: {
  open: boolean
  onClose: () => void
  /** The workspace's today, so the date starts on its calendar not the browser's. */
  today: string
  /** What this viewer may record. A supervisor gets stock purchases only. */
  kinds: readonly ExpenseKind[]
  /** Which kind the form opens on — "stock" from the inventory page. */
  initialKind?: ExpenseKind
  /** Present when correcting one already recorded. */
  editing?: ExpenseDTO | null
}) {
  const correcting = Boolean(editing)
  /*
   * Escape and a click outside close the dialog without going through the
   * body's own Cancel button, so the body lends the dialog its check: with
   * unsaved changes, closing asks first.
   */
  const mayCloseRef = React.useRef<() => boolean>(() => true)

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && mayCloseRef.current()) onClose()
      }}
    >
      <DialogContent
        overlayClassName={emsDialogOverlay}
        className={cn(
          emsDialogContent,
          "max-h-[92vh] overflow-y-auto p-5 sm:max-w-[680px] sm:p-6"
        )}
      >
        {/*
          Mounted only while open, so each entry starts from a clean sheet.
          The header goes inside it too, because what the form is called
          follows the kind being recorded, and that is state in there.
        */}
        {open ? (
          <Body
            onClose={onClose}
            today={today}
            kinds={kinds}
            initialKind={initialKind}
            editing={editing ?? null}
            correcting={correcting}
            mayCloseRef={mayCloseRef}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function Body({
  onClose,
  today,
  kinds,
  initialKind,
  editing,
  correcting,
  mayCloseRef,
}: {
  onClose: () => void
  today: string
  kinds: readonly ExpenseKind[]
  initialKind?: ExpenseKind
  editing: ExpenseDTO | null
  correcting: boolean
  mayCloseRef: React.RefObject<() => boolean>
}) {
  const [kind, setKind] = React.useState<ExpenseKind>(
    editing?.kind ?? initialKind ?? kinds[0] ?? "other"
  )
  const [payee, setPayee] = React.useState(editing?.payee ?? "")
  const [partyId, setPartyId] = React.useState(editing?.partyId ?? "")
  const [allocation, setAllocation] = React.useState<AllocationDraft>(() =>
    editing ? draftFrom(editing) : emptyAllocationDraft
  )
  // A purchase on credit: part (or none) paid now, the rest owed to the party.
  const [onCredit, setOnCredit] = React.useState(
    Boolean(editing && editing.paidAtTime !== undefined && editing.paidAtTime < editing.amount)
  )
  const [paidNow, setPaidNow] = React.useState(
    editing?.paidAtTime !== undefined ? String(editing.paidAtTime) : ""
  )
  const [dueDate, setDueDate] = React.useState(editing?.dueOn ?? "")
  const [employeeId, setEmployeeId] = React.useState(
    editing?.employee?.id ?? ""
  )
  const [amount, setAmount] = React.useState(
    editing && !movesStock(editing.kind) ? String(editing.amount) : ""
  )
  const [method, setMethod] = React.useState<PaymentMethod>(
    editing?.method ?? "cash"
  )
  const [reference, setReference] = React.useState(editing?.reference ?? "")
  const [note, setNote] = React.useState(editing?.note ?? "")
  const [spentOn, setSpentOn] = React.useState(editing?.spentOn ?? today)
  const [lines, setLines] = React.useState<DraftLine[]>(() =>
    (editing?.lines ?? []).map((line) => ({
      key: nextKey(),
      itemId: line.itemId ?? "",
      name: line.name,
      unit: line.unit,
      qty: String(line.qty),
      cost: String(line.cost),
      stock: 0,
    }))
  )
  const [errors, setErrors] = React.useState<Errors>({})

  // Changed since the dialog opened: then closing it asks first.
  const form = JSON.stringify([
    kind,
    payee,
    partyId,
    allocation,
    onCredit,
    paidNow,
    dueDate,
    employeeId,
    amount,
    method,
    reference,
    note,
    spentOn,
    lines.map(({ itemId, qty, cost }) => [itemId, qty, cost]),
  ])
  const [opened] = React.useState(form)
  const dirty = form !== opened
  useUnsavedGuard(dirty, DISCARD)

  function requestClose() {
    if (dirty && !window.confirm(DISCARD)) return false
    return true
  }

  React.useEffect(() => {
    mayCloseRef.current = requestClose
  })

  /*
   * Paid against it since, from the Payments page: part of what is paid,
   * which this form can't undo — "paid in full now" pays only the rest.
   */
  const later = editing
    ? Math.max(0, (editing.paid ?? 0) - (editing.paidAtTime ?? 0))
    : 0
  /*
   * Its cash row is the owner's money record. A supervisor can correct the
   * purchase, but not what was paid at the time or how (the server refuses
   * it), so those fields are shown and locked, and left out of the save.
   */
  const session = useSession()
  const cashRowLocked =
    Boolean(editing && (editing.paidAtTime ?? 0) > 0) &&
    session.status === "authenticated" &&
    session.data?.user?.role !== "owner"

  const buying = movesStock(kind)
  const payroll = isPayroll(kind)

  const stock = useInventoryItems(buying)
  const people = usePeople()
  const create = useCreateExpense()
  const update = useUpdateExpense(editing?.id ?? "")
  // The account last used with this method, else the default one.
  const fallbackAccount = useAccountFor(method)
  const canSeeAccounts = useCanSeeAccounts()
  // On an edit, the low-balance check puts this expense's own money back first.
  const previous = React.useMemo(
    () => (editing ? previousOf(editing, "out") : null),
    [editing]
  )
  const mutation = editing ? update : create
  // Zod comes with the form, not the page (lib/lazy-schemas.ts).
  React.useEffect(() => {
    void loadExpenseSchemas().catch(() => {})
  }, [])
  const checking = React.useRef(false)

  const available = stock.data?.items ?? []
  const crew = (people.data?.members ?? []).filter(
    (member) => member.status === "active"
  )

  /** Picking a person fills the payee, since that is who was paid. */
  function chooseEmployee(id: string) {
    setEmployeeId(id)
    const member = crew.find((entry) => entry.id === id)
    if (member) setPayee(member.name)
    setErrors((prev) => ({ ...prev, employeeId: undefined, payee: undefined }))
  }

  function addLine(itemId: string) {
    const item = available.find((entry) => entry.id === itemId)
    if (!item) return
    // One line per item: two would make the averaged cost depend on the order
    // they were written in, and the server refuses it anyway.
    if (lines.some((line) => line.itemId === itemId)) {
      toast.info(`${item.name} is already on this purchase`)
      return
    }
    setLines((prev) => [
      ...prev,
      {
        key: nextKey(),
        itemId: item.id,
        name: item.name,
        unit: item.unit,
        qty: "1",
        // The last cost on record is the likeliest one to be right again.
        cost: item.costPrice ? String(item.costPrice) : "",
        stock: item.stock,
      },
    ])
    setErrors((prev) => ({ ...prev, lines: undefined }))
  }

  function setLine(key: string, patch: Partial<DraftLine>) {
    setLines((prev) =>
      prev.map((line) => (line.key === key ? { ...line, ...patch } : line))
    )
    setErrors((prev) => ({ ...prev, lines: undefined }))
  }

  function removeLine(key: string) {
    setLines((prev) => prev.filter((line) => line.key !== key))
  }

  const priced = lines.map((line) => ({
    qty: Number(line.qty) || 0,
    cost: Number(line.cost) || 0,
  }))
  const total = buying ? linesTotal(priced) : Number(amount) || 0
  // What leaves an account now: all of it (less anything paid since), or
  // the part paid on a credit purchase. Locked, it is what the server will
  // keep: paid in full stays in full at the new total, a part stays put.
  const paidAmount = cashRowLocked
    ? purchasePaidPaisa({
        amountPaisa: toPaisa(total),
        laterPaisa: toPaisa(later),
        previous: {
          amountPaisa: toPaisa(editing?.amount ?? 0),
          paidPaisa: toPaisa(editing?.paidAtTime ?? 0),
        },
      }) / 100
    : onCredit
      ? Math.min(Math.max(0, total - later), Math.max(0, Number(paidNow) || 0))
      : Math.max(0, total - later)

  async function submit() {
    if (mutation.isPending) return
    if (checking.current) return
    checking.current = true
    let schemas: Awaited<ReturnType<typeof loadExpenseSchemas>>
    try {
      schemas = await loadExpenseSchemas()
    } catch {
      toast.error("That form didn't finish loading. Check your connection and try again.")
      return
    } finally {
      checking.current = false
    }
    const { expenseSchema } = schemas

    const parsed = expenseSchema.safeParse({
      kind,
      payee,
      partyId: partyId || undefined,
      // Nothing for cash; one account, or a split, for anything else.
      ...(paidAmount > 0 ? allocationPayload(allocation, method, fallbackAccount) : {}),
      // "Paid in full" sends what is left after any later payments on an
      // edit (it may have been on credit before); a new one leaves it out,
      // which the server reads the same. A locked cash row sends nothing,
      // which the server reads as "as it was".
      ...(cashRowLocked
        ? dueDate
          ? { dueDate }
          : {}
        : onCredit
          ? { paidNow: paidAmount, ...(dueDate ? { dueDate } : {}) }
          : editing
            ? { paidNow: Math.max(0, total - later) }
            : {}),
      employeeId: payroll && employeeId ? employeeId : undefined,
      amount: buying ? undefined : amount || 0,
      method,
      reference: reference || undefined,
      note: note || undefined,
      spentOn,
      lines: buying
        ? lines.map((line) => ({
            itemId: line.itemId,
            qty: line.qty || 0,
            cost: line.cost || 0,
          }))
        : [],
    })

    const next: Errors = {}
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        // A line's own complaint is shown against the list, not against a
        // field called "lines.0.qty" that nobody can see.
        const path = issue.path.join(".") || "root"
        next[path.startsWith("lines") ? "lines" : path] ??= issue.message
      }
    }
    // The same account rules the server applies (a supervisor, who can't
    // see the accounts, is not asked for one).
    if (paidAmount > 0) {
      Object.assign(
        next,
        validateAllocation(allocation, {
          method,
          amount: paidAmount,
          fallbackAccountId: fallbackAccount,
          requireAccount: canSeeAccounts,
        })
      )
    }
    if (!cashRowLocked && onCredit && (Number(paidNow) || 0) + later > total) {
      next.paidNow =
        later > 0
          ? `Only ${money(Math.max(0, total - later))} is left to pay — ${money(later)} was paid against it later`
          : "That is more than it comes to"
    }
    if (later > total) {
      next[buying ? "lines" : "amount"] =
        `${money(later)} has already been paid against this purchase, so it can't come to less than that`
    }
    if (!cashRowLocked && onCredit && !partyId) {
      next.partyId = "Pick the party you owe the rest to"
      next.payee ??= "Pick the party you owe the rest to — save them as a party first"
    }
    if (!parsed.success || Object.keys(next).length > 0) {
      setErrors(next)
      return
    }

    mutation.mutate(parsed.data, {
      onSuccess: ({ expense }) => {
        rememberAccount(expense.method, expense.accountId ?? expense.allocations?.[0]?.accountId)
        toast.success(
          editing
            ? `${money(expense.amount)} to ${expense.payee} corrected`
            : movesStock(expense.kind)
              ? `${money(expense.amount)} of stock in from ${expense.payee}`
              : `${money(expense.amount)} to ${expense.payee} recorded`
        )
        onClose()
      },
      onError: (error) =>
        reportMutationError(error, (path, message) =>
          setErrors((prev) => ({
            ...prev,
            [path.startsWith("lines") ? "lines" : path]: message,
          }))
        ),
    })
  }

  // Only the groups this viewer may actually record from.
  const groups = EXPENSE_KIND_GROUPS.map((group) => ({
    label: group.label,
    kinds: group.kinds.filter((one) => kinds.includes(one)),
  })).filter((group) => group.kinds.length > 0)

  return (
    <>
      <DialogHeader>
        <DialogTitle className="font-heading text-[19px] font-semibold">
          {correcting
            ? buying
              ? "Correct this purchase"
              : "Correct this expense"
            : buying
              ? "Record a stock purchase"
              : "Record an expense"}
        </DialogTitle>
        <DialogDescription className="text-n-500 text-[13.5px]">
          {buying
            ? "What you bought from a vendor, and what it cost. The goods go on the shelf."
            : "Money the business has spent. A stock purchase also puts the goods on the shelf."}
        </DialogDescription>
      </DialogHeader>

      <div className="flex flex-col gap-3.5">
        <div className="grid gap-3.5 sm:grid-cols-2">
          <label className="flex flex-col gap-[7px]">
            <FieldLabel>What was it for</FieldLabel>
            <select
              value={kind}
              onChange={(event) => {
                const next = event.target.value as ExpenseKind
                setKind(next)
                // Lines belong to a purchase and to nothing else.
                if (!movesStock(next)) setLines([])
                if (!isPayroll(next)) setEmployeeId("")
                setErrors({})
              }}
              className={cn(inputClass, "cursor-pointer")}
            >
              {groups.map((group) => (
                <optgroup key={group.label} label={group.label}>
                  {group.kinds.map((one) => (
                    <option key={one} value={one}>
                      {kindLabel(one)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>

          {payroll ? (
            <label className="flex flex-col gap-[7px]">
              <FieldLabel>Employee</FieldLabel>
              <select
                value={employeeId}
                onChange={(event) => chooseEmployee(event.target.value)}
                aria-invalid={Boolean(errors.payee)}
                className={cn(inputClass, "cursor-pointer")}
              >
                <option value="">Pick a person</option>
                {crew.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
              </select>
              <FieldError message={errors.payee ?? errors.employeeId} />
            </label>
          ) : (
            <PartyPicker
              label={payeeLabel(kind)}
              side="vendor"
              name={payee}
              partyId={partyId}
              onName={(value) => {
                setPayee(value)
                setErrors((prev) => ({ ...prev, payee: undefined }))
              }}
              onParty={setPartyId}
              error={errors.payee}
              placeholder={buying ? "Who you bought from" : "Company or person"}
            />
          )}
        </div>

        {buying ? (
          <Purchase
            lines={lines}
            available={available}
            loading={stock.isPending}
            total={total}
            error={errors.lines}
            onAdd={addLine}
            onSet={setLine}
            onRemove={removeLine}
          />
        ) : null}

        {/* A purchase has no amount field: the lines above already total it,
            and a second copy of the same figure only invites the two to
            disagree. */}
        <div
          className={cn(
            "grid gap-3.5",
            buying ? "sm:grid-cols-2" : "sm:grid-cols-3"
          )}
        >
          {buying ? null : (
            <label className="flex flex-col gap-[7px]">
              <FieldLabel>Amount</FieldLabel>
              <input
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                value={amount}
                onChange={(event) => {
                  setAmount(event.target.value)
                  setErrors((prev) => ({ ...prev, amount: undefined }))
                }}
                placeholder="0"
                aria-invalid={Boolean(errors.amount)}
                className={inputClass}
              />
              <FieldError message={errors.amount} />
            </label>
          )}

          <label className="flex flex-col gap-[7px]">
            <FieldLabel>Date</FieldLabel>
            <input
              type="date"
              value={spentOn}
              onChange={(event) => {
                setSpentOn(event.target.value)
                setErrors((prev) => ({ ...prev, spentOn: undefined }))
              }}
              aria-invalid={Boolean(errors.spentOn)}
              className={inputClass}
            />
            <FieldError message={errors.spentOn} />
          </label>

          <label className="flex flex-col gap-[7px]">
            <FieldLabel>Method</FieldLabel>
            <select
              value={method}
              disabled={cashRowLocked}
              title={cashRowLocked ? "Only the owner can change how it was paid" : undefined}
              onChange={(event) => {
                const next = event.target.value as PaymentMethod
                setMethod(next)
                // Cash comes out of no account: whatever was picked goes.
                if (next === "cash") setAllocation(emptyAllocationDraft)
                setErrors((prev) => ({
                  ...prev,
                  accountId: undefined,
                  allocations: undefined,
                }))
              }}
              className={cn(inputClass, "cursor-pointer disabled:cursor-not-allowed disabled:opacity-70")}
            >
              {PAYMENT_METHODS.map((option) => (
                <option key={option} value={option}>
                  {METHOD_LABELS[option]}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="border-n-200 flex flex-col gap-2.5 rounded-[10px] border bg-white p-3">
          <label className="flex cursor-pointer items-center gap-2 text-[13.5px] font-semibold">
            <input
              type="checkbox"
              checked={!onCredit}
              disabled={cashRowLocked}
              onChange={(event) => {
                setOnCredit(!event.target.checked)
                setErrors((prev) => ({ ...prev, paidNow: undefined, partyId: undefined }))
              }}
              className="accent-p-500 size-4"
            />
            {later > 0 ? "Rest paid in full now" : "Paid in full now"}
          </label>
          {later > 0 ? (
            <span className="text-n-600 text-[12.5px]">
              {money(later)} was paid against it since, on the Payments page.
            </span>
          ) : null}
          {cashRowLocked ? (
            <span className="text-n-500 text-[12.5px]">
              Only the owner can change what was paid at the time, or how.
            </span>
          ) : null}
          {onCredit ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-[7px]">
                  <FieldLabel>Paid now</FieldLabel>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    inputMode="decimal"
                    value={paidNow}
                    disabled={cashRowLocked}
                    onChange={(event) => {
                      setPaidNow(event.target.value)
                      setErrors((prev) => ({ ...prev, paidNow: undefined }))
                    }}
                    placeholder="0 — all on credit"
                    aria-invalid={Boolean(errors.paidNow)}
                    className={cn(inputClass, "py-2 text-[14px]")}
                  />
                  <FieldError message={errors.paidNow} />
                </label>
                <label className="flex flex-col gap-[7px]">
                  <FieldLabel>Rest due by</FieldLabel>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(event) => setDueDate(event.target.value)}
                    className={cn(inputClass, "py-2 text-[14px]")}
                  />
                </label>
              </div>
              <span className="text-n-600 text-[12.5px]">
                {money(Math.max(0, total - paidAmount - later))} left to pay
                {payee ? ` to ${payee}` : ""} — it shows under To pay until you
                record a payment against it.
              </span>
              <FieldError message={errors.partyId} />
            </>
          ) : null}
        </div>

        {paidAmount > 0 ? (
          <AccountAllocationField
            method={method}
            amount={paidAmount}
            direction="out"
            value={allocation}
            onChange={(next) => {
              setAllocation(next)
              setErrors((prev) =>
                Object.fromEntries(
                  Object.entries(prev).filter(
                    ([path]) =>
                      path !== "accountId" && !path.startsWith("allocations")
                  )
                )
              )
            }}
            errors={errors}
            previous={previous}
            fallbackAccountId={fallbackAccount}
          />
        ) : null}

        <div className="grid gap-3.5 sm:grid-cols-2">
          <label className="flex flex-col gap-[7px]">
            <FieldLabel>
              {method === "cheque"
                ? "Cheque no."
                : buying
                  ? "Vendor's bill no."
                  : "Reference"}
            </FieldLabel>
            <input
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              placeholder="Optional"
              aria-invalid={Boolean(errors.reference)}
              className={inputClass}
            />
            <FieldError message={errors.reference} />
          </label>

          <label className="flex flex-col gap-[7px]">
            <FieldLabel>Note</FieldLabel>
            <input
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Optional"
              aria-invalid={Boolean(errors.note)}
              className={inputClass}
            />
            <FieldError message={errors.note} />
          </label>
        </div>

        <p className="text-n-500 m-0 text-[12px] leading-relaxed">
          {buying
            ? "Recording this puts the quantities on the shelf and updates what each item is reckoned to have cost. It also shows on the Payments page as money out."
            : "This also shows on the Payments page as money out, so the cash ledger stays complete."}
        </p>
      </div>

      <DialogFooter className="mt-1 gap-2 sm:gap-2">
        <button
          type="button"
          onClick={() => {
            if (requestClose()) onClose()
          }}
          className="border-n-300 text-n-700 hover:bg-n-100 rounded-md border bg-white px-4 py-2.5 text-[13.5px] font-semibold"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void submit()}
          disabled={mutation.isPending}
          className="bg-p-500 rounded-md px-4 py-2.5 text-[13.5px] font-semibold text-white hover:brightness-[1.06] disabled:opacity-60"
        >
          {mutation.isPending
            ? "Saving…"
            : editing
              ? "Save changes"
              : buying
                ? "Record purchase"
                : "Record expense"}
        </button>
      </DialogFooter>
    </>
  )
}

/** The item lines of a stock purchase, and what they add up to. */
function Purchase({
  lines,
  available,
  loading,
  total,
  error,
  onAdd,
  onSet,
  onRemove,
}: {
  lines: DraftLine[]
  available: { id: string; name: string; unit: string; stock: number }[]
  loading: boolean
  total: number
  error?: string
  onAdd: (itemId: string) => void
  onSet: (key: string, patch: Partial<DraftLine>) => void
  onRemove: (key: string) => void
}) {
  return (
    <div className="border-n-200 flex flex-col gap-2.5 rounded-[10px] border bg-white p-3">
      <div className="flex flex-col gap-[7px]">
        <FieldLabel>Items bought</FieldLabel>
        <select
          value=""
          disabled={loading}
          onChange={(event) => {
            if (event.target.value) onAdd(event.target.value)
          }}
          aria-label="Add an item to the purchase"
          className={cn(inputClass, "cursor-pointer py-2 text-[13.5px]")}
        >
          <option value="">
            {loading ? "Loading the stock list…" : "Add an item…"}
          </option>
          {available.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name} · {quantity(item.stock)} {item.unit} on the shelf
            </option>
          ))}
        </select>
      </div>

      {lines.length === 0 ? (
        <p className="text-n-500 m-0 px-0.5 py-2 text-[12.5px]">
          Nothing on this purchase yet. Pick the items you bought, then say how
          many and what each one cost.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {lines.map((line) => {
            const qty = Number(line.qty) || 0
            const cost = Number(line.cost) || 0

            return (
              <div
                key={line.key}
                className="border-n-200/70 grid items-end gap-2 border-b pb-2 last:border-0 last:pb-0 sm:grid-cols-[1fr_90px_110px_100px_34px]"
              >
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-[13.5px] font-semibold">
                    {line.name}
                  </span>
                  <span className="text-n-500 text-[11.5px]">
                    per {line.unit}
                  </span>
                </span>

                <label className="flex flex-col gap-1">
                  <span className="text-n-500 font-mono text-[10px] tracking-[0.06em]">
                    QTY
                  </span>
                  <input
                    type="number"
                    min={0}
                    step="0.001"
                    inputMode="decimal"
                    value={line.qty}
                    onChange={(event) =>
                      onSet(line.key, { qty: event.target.value })
                    }
                    className={cn(inputClass, "h-[36px] py-1 text-[13px]")}
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-n-500 font-mono text-[10px] tracking-[0.06em]">
                    COST EACH
                  </span>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    inputMode="decimal"
                    value={line.cost}
                    onChange={(event) =>
                      onSet(line.key, { cost: event.target.value })
                    }
                    placeholder="0"
                    className={cn(inputClass, "h-[36px] py-1 text-[13px]")}
                  />
                </label>

                <span className="font-mono text-[13px] font-semibold tabular-nums sm:text-right">
                  {money(Math.round(qty * cost * 100) / 100)}
                </span>

                <button
                  type="button"
                  onClick={() => onRemove(line.key)}
                  aria-label={`Remove ${line.name}`}
                  className="text-n-400 hover:bg-n-100 hover:text-s-overdue h-[36px] rounded-md px-2 text-[16px] leading-none"
                >
                  ×
                </button>
              </div>
            )
          })}

          <div className="border-n-200 flex items-center justify-between border-t pt-2">
            <span className="text-n-500 font-mono text-[10.5px] tracking-[0.07em]">
              PURCHASE TOTAL
            </span>
            <span className="font-mono text-[14px] font-semibold tabular-nums">
              {money(total)}
            </span>
          </div>
        </div>
      )}

      <FieldError message={error} />
    </div>
  )
}
