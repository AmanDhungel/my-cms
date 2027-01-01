import type { NextRequest } from "next/server"
import mongoose from "mongoose"

import { logActivity } from "@/lib/activity"
import { handleApiError, HttpError, ok, readJson } from "@/lib/api-response"
import { requireRole, requireUser } from "@/lib/auth/guards"
import { assertCanDeleteRecord } from "@/lib/auth/permissions"
import { money } from "@/lib/billing"
import { SUPERVISOR_KINDS, kindLabel, linesTotal } from "@/lib/expenses"
import {
  applyStockDelta,
  deltaBetween,
  priceLines,
  recomputeCosts,
} from "@/lib/expenses-server"
import { connectToDatabase } from "@/lib/mongodb"
import { dayRangeInZone } from "@/lib/time"
import { expenseSchema } from "@/lib/validations/expenses"
import { getWorkspace } from "@/lib/workspace"
import { ownParty } from "@/lib/money-refs"
import { fromPaisa, needsAccount, toPaisa } from "@/lib/allocations"
import { laterPaidPaisa } from "@/lib/purchases-server"
import { purchaseEditProblem, purchasePaidPaisa } from "@/lib/settlement"
import {
  accountsOfPayment,
  allocationsFor,
  removeAllocations,
  resolveAllocations,
  writeAllocations,
} from "@/lib/allocations-server"
import { Expense, toExpenseDTO } from "@/models/expense"
import { Payment } from "@/models/payment"
import { User } from "@/models/user"

export const runtime = "nodejs"

/**
 * One expense, found within the caller's own workspace and within what their
 * role is allowed to see at all — a supervisor addressing a salary row by its
 * id gets the same "doesn't exist" as a stranger would.
 */
async function findOwn(businessId: string, role: string, id: string) {
  const filter: Record<string, unknown> = { _id: id, business: businessId }
  if (role !== "owner") filter.kind = { $in: SUPERVISOR_KINDS }

  const expense = await Expense.findOne(filter)
  if (!expense) throw new HttpError(404, "That expense doesn't exist")
  return expense
}

/**
 * Edit one.
 *
 * A purchase that changes moves the shelf by the difference, not by the new
 * figure: three of an item became five, so two more go on. Lowering it can
 * fail, and for a real reason — goods bought and since sold cannot be
 * un-bought — so the whole edit is one transaction that either lands or
 * doesn't.
 */
export async function PATCH(
  request: NextRequest,
  ctx: RouteContext<"/api/expenses/[id]">
) {
  try {
    const viewer = await requireRole("owner", "supervisor")
    const { id } = await ctx.params
    const values = expenseSchema.parse(await readJson(request))

    if (viewer.role !== "owner" && !SUPERVISOR_KINDS.includes(values.kind)) {
      throw new HttpError(
        403,
        "A supervisor can record stock purchases. The rest is the owner's to enter."
      )
    }

    await connectToDatabase()

    const business = await getWorkspace(viewer)
    const expense = await findOwn(viewer.businessId, viewer.role, id)
    const { start } = dayRangeInZone(values.spentOn, business.timeZone)

    let employeeId: string | undefined
    if (values.employeeId) {
      const member = await User.findOne({
        _id: values.employeeId,
        business: viewer.businessId,
      }).select("name")

      if (!member) throw new HttpError(404, "That person isn't in the workspace")
      employeeId = String(member._id)
    }

    const partyRef = await ownParty(viewer.businessId, values.partyId)
    const lines = await priceLines(viewer.businessId, values.lines)
    const amount =
      values.kind === "stock" ? linesTotal(lines) : (values.amount ?? 0)

    /*
     * Its cash row as it stands. A pointer to a row that no longer exists is
     * no row at all — the edit then writes a new one rather than leaving the
     * purchase reading as owed for money that went out.
     */
    const mirror = expense.payment
      ? await Payment.findOne({ _id: expense.payment, business: viewer.businessId }).select(
          "amount account"
        )
      : null
    // Paid against it later, from the Payments page: it counts towards the
    // total, and this edit can't undo it.
    const laterPaisa = await laterPaidPaisa(viewer.businessId, expense._id)

    /*
     * What is paid at the time, after the edit (lib/settlement.ts): what the
     * form says, or — from a client that doesn't send it — paid in full if it
     * was, otherwise what was already paid. The rest is owed to the party.
     */
    const amountPaisa = toPaisa(amount)
    const unchangedPaisa = purchasePaidPaisa({
      amountPaisa,
      laterPaisa,
      previous: {
        amountPaisa: toPaisa(expense.amount),
        paidPaisa: mirror ? toPaisa(mirror.amount) : 0,
      },
    })
    const paidPaisa =
      values.paidNow === undefined ? unchangedPaisa : toPaisa(values.paidNow)

    /*
     * The cash row is the owner's money record: a supervisor changing what
     * was paid, or how, would delete or rewrite it and its accounts — a
     * delete by another name. They can still correct the purchase itself;
     * a row paid in full simply follows its new total.
     */
    if (
      viewer.role !== "owner" &&
      mirror &&
      (paidPaisa !== unchangedPaisa || values.method !== expense.method)
    ) {
      throw new HttpError(
        403,
        "Only the owner can change what was paid at the time, or how it was paid."
      )
    }

    const problem = purchaseEditProblem({ amountPaisa, paidPaisa, laterPaisa })
    if (problem) {
      throw new HttpError(422, problem.message, { [problem.field]: [problem.message] })
    }
    const owedPaisa = amountPaisa - paidPaisa - laterPaisa
    if (owedPaisa > 0 && !partyRef) {
      const message = "Pick the party you owe the rest to"
      throw new HttpError(422, message, { partyId: [message] })
    }

    // Accounts it already moved through may stay even if closed since.
    const keep = [
      ...(await accountsOfPayment(viewer.businessId, mirror)),
      ...(expense.account ? [String(expense.account)] : []),
    ]

    /*
     * Which accounts it came out of. A supervisor can't see the accounts, so
     * their edit keeps whatever the owner chose rather than dropping it: the
     * one account takes the new amount; a split stays as it is, and only the
     * owner may change an amount that would no longer add up to it.
     */
    let accountId = values.accountId
    let split = values.allocations
    if (
      viewer.role !== "owner" &&
      needsAccount(values.method) &&
      !split?.length &&
      mirror
    ) {
      const existing =
        (await allocationsFor(viewer.businessId, [mirror._id])).get(
          String(mirror._id)
        ) ?? []
      if (existing.length > 1) {
        const total = existing.reduce((sum, row) => sum + toPaisa(row.amount), 0)
        if (total !== paidPaisa) {
          throw new HttpError(
            409,
            "The owner split this one across accounts, so only they can change its amount."
          )
        }
        split = existing
        accountId = undefined
      } else if (existing.length === 1) {
        accountId = existing[0].accountId
      }
    }
    const allocation =
      paidPaisa > 0
        ? await resolveAllocations(viewer.businessId, {
            method: values.method,
            amount: fromPaisa(paidPaisa),
            accountId,
            allocations: split,
            requireAccount: viewer.role === "owner",
            keep,
          })
        : { rows: [], account: undefined, allocated: false }
    const account = allocation.account
    const dueDate =
      owedPaisa > 0 && values.dueDate
        ? dayRangeInZone(values.dueDate, business.timeZone).start
        : undefined

    const before = expense.amount
    const session = await mongoose.startSession()
    let saved: typeof expense | null = null

    try {
      await session.withTransaction(async () => {
        /*
         * Read again on every attempt. A retried transaction re-runs this
         * callback, and a document loaded outside it would still carry the
         * first attempt's changes — its save would then write nothing while
         * the stock and the cash row moved again.
         */
        const current = await Expense.findOne({
          _id: expense._id,
          business: viewer.businessId,
        }).session(session)
        if (!current) throw new HttpError(404, "That expense doesn't exist")
        // A payment against it landed since the checks above.
        if ((await laterPaidPaisa(viewer.businessId, current._id, session)) !== laterPaisa) {
          throw new HttpError(
            409,
            "A payment against this purchase was recorded meanwhile. Reopen it and try again."
          )
        }

        // Every item either side of the edit: one dropped from the purchase
        // still needs its cost worked out again without it.
        const touched = [
          ...(current.lines ?? []).flatMap((line) =>
            line.item ? [String(line.item)] : []
          ),
          ...lines.flatMap((line) => (line.item ? [String(line.item)] : [])),
        ]

        const delta = deltaBetween(current.lines ?? [], values.lines)
        await applyStockDelta(viewer.businessId, delta, session)

        current.kind = values.kind
        current.payee = values.payee
        current.partyRef = partyRef
        current.account = account
        current.employee = employeeId
          ? new mongoose.Types.ObjectId(employeeId)
          : undefined
        current.amount = amount
        current.method = values.method
        current.reference = values.reference
        current.note = values.note
        current.spentOn = start
        current.set("lines", lines)
        // Only a purchase still partly owed has a due date.
        if (owedPaisa > 0 && values.dueDate) current.dueDate = dueDate
        else if (owedPaisa <= 0) current.dueDate = undefined

        // A dangling pointer is no cash row (see above).
        if (
          current.payment &&
          !(await Payment.exists({ _id: current.payment, business: viewer.businessId }).session(
            session
          ))
        ) {
          current.payment = undefined
        }

        if (paidPaisa === 0 && current.payment) {
          // Nothing paid at the time any more: its cash row goes, and with
          // it the money it took off any account.
          await Payment.deleteOne(
            { _id: current.payment, business: viewer.businessId },
            { session }
          )
          await removeAllocations(session, viewer.businessId, current.payment)
          current.payment = undefined
        } else if (paidPaisa > 0 && !current.payment) {
          // Something paid now where nothing was: it gets a cash row.
          const [created] = await Payment.create(
            [
              {
                business: viewer.businessId,
                direction: "out",
                party: values.payee,
                partyRef,
                account,
                allocated: allocation.allocated || undefined,
                amount: fromPaisa(paidPaisa),
                method: values.method,
                reference: values.reference,
                note: values.note,
                paidOn: start,
                expense: current._id,
                recordedBy: viewer.id,
              },
            ],
            { session }
          )
          current.payment = created._id
          await writeAllocations(
            session,
            { businessId: viewer.businessId, paymentId: created._id, direction: "out" },
            allocation.rows
          )
        } else if (paidPaisa > 0 && current.payment) {
          // The mirrored cash row moves with it, or the two ledgers drift.
          await Payment.updateOne(
            { _id: current.payment, business: viewer.businessId },
            {
              $set: {
                party: values.payee,
                partyRef: partyRef ?? null,
                account: account ?? null,
                allocated: allocation.allocated,
                amount: fromPaisa(paidPaisa),
                method: values.method,
                reference: values.reference,
                note: values.note,
                paidOn: start,
              },
            },
            { session }
          )
          // Its accounts are re-read from the new figures: back to cash
          // drops them, a new amount moves them.
          await writeAllocations(
            session,
            { businessId: viewer.businessId, paymentId: current.payment, direction: "out" },
            allocation.rows
          )
        }

        await current.save({ session })
        await recomputeCosts(viewer.businessId, touched, session)
        saved = current
      })
    } finally {
      await session.endSession()
    }

    const updated = saved as typeof expense | null
    if (!updated) throw new HttpError(404, "That expense doesn't exist")
    await updated.populate("employee", "name")
    await updated.populate("recordedBy", "name")

    void logActivity({
      businessId: viewer.businessId,
      action: "expense_updated",
      actorId: viewer.id,
      actorName: viewer.name,
      subject: `${money(amount)} to ${values.payee}`,
      detail: kindLabel(values.kind),
      from: before === amount ? undefined : money(before),
      to: before === amount ? undefined : money(amount),
      targetKind: "expense",
      targetId: updated._id,
      href: "/dashboard/sales",
    })

    return ok({
      expense: toExpenseDTO(
        updated,
        business.timeZone,
        viewer.role === "owner"
          ? allocation.rows.map((row) => ({
              accountId: String(row.account),
              amount: row.amount,
            }))
          : undefined
      ),
    })
  } catch (error) {
    return handleApiError(error)
  }
}

/**
 * Delete one, putting back whatever it moved: the stock comes off the shelf
 * again, the costs are averaged without it, and the mirrored cash row goes
 * with it. A purchase whose goods have since been sold cannot be deleted —
 * the shelf would have to go negative to allow it.
 */
export async function DELETE(
  _request: NextRequest,
  ctx: RouteContext<"/api/expenses/[id]">
) {
  try {
    const viewer = await requireUser()
    // Deleting a record is the owner's alone (lib/auth/permissions.ts).
    assertCanDeleteRecord(viewer)
    const { id } = await ctx.params

    await connectToDatabase()
    const found = await findOwn(viewer.businessId, viewer.role, id)

    // Payments made later against a purchase on credit point at it; deleting
    // the purchase would leave them paying for nothing. Checked again inside.
    async function refuseIfSettled(session?: mongoose.ClientSession) {
      const settledBy = await Payment.countDocuments({
        business: viewer.businessId,
        purchase: found._id,
      }).session(session ?? null)
      if (settledBy > 0) {
        throw new HttpError(
          409,
          `${settledBy} payment${settledBy === 1 ? " was" : "s were"} made against this purchase. Delete ${settledBy === 1 ? "it" : "them"} on the Payments page first.`
        )
      }
    }
    await refuseIfSettled()

    const { amount, payee, kind } = found
    const session = await mongoose.startSession()

    try {
      await session.withTransaction(async () => {
        // Read again on every attempt, so a retry (or an edit since) puts
        // back what the purchase says now, not what it said before.
        const expense = await Expense.findOne({
          _id: found._id,
          business: viewer.businessId,
        }).session(session)
        if (!expense) throw new HttpError(404, "That expense doesn't exist")
        await refuseIfSettled(session)
        const touched = (expense.lines ?? []).flatMap((line) =>
          line.item ? [String(line.item)] : []
        )

        const delta = deltaBetween(expense.lines ?? [], [])
        await applyStockDelta(viewer.businessId, delta, session)

        if (expense.payment) {
          await Payment.deleteOne(
            { _id: expense.payment, business: viewer.businessId },
            { session }
          )
          // The money goes back on the accounts it came out of.
          await removeAllocations(session, viewer.businessId, expense.payment)
        }

        await expense.deleteOne({ session })
        // After the row is gone, so the average is of what is left.
        await recomputeCosts(viewer.businessId, touched, session)
      })
    } finally {
      await session.endSession()
    }

    void logActivity({
      businessId: viewer.businessId,
      action: "expense_deleted",
      actorId: viewer.id,
      actorName: viewer.name,
      subject: `${money(amount)} to ${payee}`,
      detail: kindLabel(kind),
      targetKind: "expense",
      href: "/dashboard/sales",
    })

    return ok({ id })
  } catch (error) {
    return handleApiError(error)
  }
}
