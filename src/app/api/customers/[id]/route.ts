import { logActivity } from "@/lib/activity"
import { handleApiError, HttpError, ok, readJson } from "@/lib/api-response"
import { requireRole, requireUser } from "@/lib/auth/guards"
import { assertCanDeleteRecord } from "@/lib/auth/permissions"
import { sameText } from "@/lib/inventory"
import { connectToDatabase } from "@/lib/mongodb"
import { customerSchema } from "@/lib/validations/customers"
import { Bill } from "@/models/bill"
import { Customer, toCustomerDTO } from "@/models/customer"
import { Estimate } from "@/models/estimate"
import { Expense } from "@/models/expense"
import { Payment } from "@/models/payment"

export const runtime = "nodejs"

export async function PATCH(
  request: Request,
  ctx: RouteContext<"/api/customers/[id]">
) {
  try {
    const viewer = await requireRole("owner", "supervisor")
    const { id } = await ctx.params
    const values = customerSchema.parse(await readJson(request))

    await connectToDatabase()

    const customer = await Customer.findOne({
      _id: id,
      business: viewer.businessId,
    })

    if (!customer) throw new HttpError(404, "That customer doesn't exist")

    const clash = await Customer.findOne({
      _id: { $ne: customer._id },
      business: viewer.businessId,
      name: sameText(values.name),
    })

    if (clash) throw new HttpError(409, `${clash.name} is already a customer`)

    customer.name = values.name
    customer.kind = values.kind
    customer.company = values.company
    customer.phone = values.phone
    customer.email = values.email || undefined
    customer.location = values.location
    customer.pan = values.pan
    customer.note = values.note
    await customer.save()

    return ok({ customer: toCustomerDTO(customer) })
  } catch (error) {
    return handleApiError(error)
  }
}

/**
 * Removes the record — only while nothing points at it. A party with bills,
 * payments, purchases or estimates has a balance read from those rows (lib/
 * khata.ts); deleting it would drop that balance from every total without a
 * word, so the answer is a 409 that says what is in the way.
 */
export async function DELETE(
  _request: Request,
  ctx: RouteContext<"/api/customers/[id]">
) {
  try {
    const viewer = await requireUser()
    // Deleting a record is the owner's alone (lib/auth/permissions.ts).
    assertCanDeleteRecord(viewer)
    const { id } = await ctx.params

    await connectToDatabase()

    const existing = await Customer.findOne({ _id: id, business: viewer.businessId })
    if (!existing) throw new HttpError(404, "That customer doesn't exist")

    const business = viewer.businessId
    const [bills, payments, expenses, estimates] = await Promise.all([
      // Raised for them, or — before they were saved — under their name,
      // which is how the khata finds a bill with no reference.
      Bill.countDocuments({
        business,
        $or: [
          { customerRef: existing._id },
          { customerRef: null, "customer.name": sameText(existing.name) },
        ],
      }),
      Payment.countDocuments({ business, partyRef: existing._id }),
      Expense.countDocuments({ business, partyRef: existing._id }),
      Estimate.countDocuments({ business, customerRef: existing._id }),
    ])
    const inUse = (
      [
        [bills, "bill", "bills"],
        [payments, "payment", "payments"],
        [expenses, "purchase or expense", "purchases or expenses"],
        [estimates, "estimate", "estimates"],
      ] as const
    )
      .filter(([count]) => count > 0)
      .map(([count, one, many]) => `${count} ${count === 1 ? one : many}`)
    if (inUse.length > 0) {
      throw new HttpError(
        409,
        `${existing.name} has ${inUse.join(", ")} on record, and their balance is worked out from those. Keep the party — edit its details instead.`
      )
    }

    const customer = await Customer.findOneAndDelete({
      _id: existing._id,
      business: viewer.businessId,
    })

    if (!customer) throw new HttpError(404, "That customer doesn't exist")

    // Audit trail: every delete is recorded (never any secret).
    void logActivity({
      businessId: viewer.businessId,
      action: "record_deleted",
      actorId: viewer.id,
      actorName: viewer.name,
      subject: customer.name,
      detail: "customer",
    })
    return ok({ id: String(customer._id) })
  } catch (error) {
    return handleApiError(error)
  }
}
