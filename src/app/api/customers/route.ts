import { handleApiError, HttpError, ok, readJson } from "@/lib/api-response"
import { requireRole } from "@/lib/auth/guards"
import { sameText } from "@/lib/inventory"
import { partyStandings } from "@/lib/ledger"
import { connectToDatabase } from "@/lib/mongodb"
import { customerSchema } from "@/lib/validations/customers"
import { Customer, toCustomerDTO } from "@/models/customer"

export const runtime = "nodejs"

/**
 * Everyone the workspace bills, with each one's bills, billed total and what
 * is still due — added up over every bill on the server (lib/ledger.ts), so
 * the list's figures don't stop at the bills one page loads. Owners and
 * supervisors, like the bills.
 */
export async function GET() {
  try {
    const viewer = await requireRole("owner", "supervisor")
    await connectToDatabase()

    const [customers, standings] = await Promise.all([
      Customer.find({ business: viewer.businessId }).sort({ name: 1 }).limit(1000),
      partyStandings(viewer.businessId),
    ])

    return ok({
      customers: customers.map(toCustomerDTO),
      standing: standings.standing,
      totals: standings.totals,
    })
  } catch (error) {
    return handleApiError(error)
  }
}

export async function POST(request: Request) {
  try {
    const viewer = await requireRole("owner", "supervisor")
    const values = customerSchema.parse(await readJson(request))

    await connectToDatabase()

    const clash = await Customer.findOne({
      business: viewer.businessId,
      name: sameText(values.name),
    })

    if (clash) throw new HttpError(409, `${clash.name} is already a customer`)

    const customer = await Customer.create({
      business: viewer.businessId,
      name: values.name,
      kind: values.kind,
      company: values.company,
      phone: values.phone,
      email: values.email || undefined,
      location: values.location,
      pan: values.pan,
      note: values.note,
      createdBy: viewer.id,
    })

    return ok({ customer: toCustomerDTO(customer) }, 201)
  } catch (error) {
    return handleApiError(error)
  }
}
