import { logActivity } from "@/lib/activity"
import { handleApiError, HttpError, ok, readJson } from "@/lib/api-response"
import { requireRole, requireUser } from "@/lib/auth/guards"
import { assertItemIsNew, itemImagesFrom } from "@/lib/inventory"
import { money, quantity } from "@/lib/billing"
import { assertCanDeleteRecord, assertCanRemoveImages } from "@/lib/auth/permissions"
import { connectToDatabase } from "@/lib/mongodb"
import { deleteUploads, keyFromUrl } from "@/lib/s3"
import { itemSchema } from "@/lib/validations/inventory"
import { InventoryCategory } from "@/models/inventory-category"
import { InventoryItem, toItemDTO } from "@/models/inventory-item"
import { Bill } from "@/models/bill"
import { Estimate } from "@/models/estimate"
import { Expense } from "@/models/expense"
import { Ticket } from "@/models/ticket"

export const runtime = "nodejs"

/**
 * The pictures no other item of this business still points at.
 *
 * Items can only reference their own business's product pictures, but two
 * items can still share one (a copied URL through the API). Deleting a
 * picture because one of them let go of it would break the other.
 */
async function onlyHere(urls: string[], businessId: string, itemId: string) {
  if (urls.length === 0) return []
  // By key: the same object may be stored under an old bucket link on one
  // item and its CDN address on another.
  const keys = urls.map((url) => keyFromUrl(url)).filter((key): key is string => Boolean(key))
  const others = await InventoryItem.find({
    business: businessId,
    _id: { $ne: itemId },
    "images.key": { $in: keys },
  })
    .select("images.key")
    .lean()
  const shared = new Set(
    others.flatMap((one) => (one.images ?? []).map((image) => image.key))
  )
  return urls.filter((url) => !shared.has(keyFromUrl(url) ?? ""))
}

/** Edit an item, including the stock count and where it is kept. */
export async function PATCH(
  request: Request,
  ctx: RouteContext<"/api/inventory/items/[id]">
) {
  try {
    const viewer = await requireRole("owner", "supervisor")
    const { id } = await ctx.params
    const values = itemSchema.parse(await readJson(request))

    await connectToDatabase()

    const item = await InventoryItem.findOne({
      _id: id,
      business: viewer.businessId,
    })

    if (!item) throw new HttpError(404, "That item doesn't exist")

    const category = await InventoryCategory.findOne({
      _id: values.categoryId,
      business: viewer.businessId,
    })

    if (!category) throw new HttpError(404, "That category doesn't exist")

    await assertItemIsNew(
      viewer.businessId,
      values.name,
      values.sku,
      String(item._id)
    )

    const priceBefore = item.price

    item.category = category._id
    item.name = values.name
    item.sku = values.sku
    item.description = values.description
    item.unit = values.unit
    item.price = values.price
    item.lowStockAt = values.lowStockAt
    item.location = values.location

    /*
     * Stock is never written back as a number. Sales and purchases move it
     * with guarded $inc while this form may have been open for minutes, so
     * the edit is applied as the change the person made — what they typed
     * less what they were shown — and that change can't take it below zero.
     */
    const stockBefore = item.stock
    const shown = values.stockWas ?? item.stock
    const delta = roundQty(values.stock - shown)

    // Pictures only change when the body says so; what they were, so the
    // ones dropped can be cleared out once the save has landed.
    const before = (item.images ?? []).map((one) => one.url)
    if (values.images !== undefined) {
      const next = itemImagesFrom(values.images, viewer.businessId, viewer.id, item.images ?? [])
      // Dropping or replacing a saved picture is deleting it: each one has
      // to be the viewer's to delete (lib/auth/permissions.ts), or nothing
      // is saved.
      // Compared by key: a kept picture may come back under its CDN address.
      const keep = new Set(next.map((one) => one.key))
      assertCanRemoveImages(
        viewer,
        (item.images ?? [])
          .filter((one) => !keep.has(one.key))
          .map((one) => ({ uploadedBy: one.uploadedBy ? String(one.uploadedBy) : null }))
      )
      item.set("images", next)
    }

    // Everything else is checked before stock moves, so a refused save
    // can't leave the count changed and the rest not.
    await item.validate()

    let stockNow = stockBefore
    if (delta !== 0) {
      const moved = await InventoryItem.findOneAndUpdate(
        {
          _id: item._id,
          business: viewer.businessId,
          ...(delta < 0 ? { stock: { $gte: -delta } } : {}),
        },
        { $inc: { stock: delta } },
        { new: true }
      ).select("stock")

      if (!moved) {
        const now = await InventoryItem.findById(item._id).select("stock")
        throw new HttpError(
          409,
          `Only ${quantity(now?.stock ?? 0)} ${item.unit} of ${item.name} is left now — some was sold or used while you were editing — so taking ${quantity(-delta)} off would go below zero. Nothing was saved.`,
          { stock: ["The count changed while you were editing"] }
        )
      }
      stockNow = moved.stock
    }

    // `stock` was never assigned above, so this save leaves it alone. If the
    // save fails anyway (a name taken a moment ago), the count goes back.
    try {
      await item.save()
    } catch (error) {
      if (delta !== 0) {
        await InventoryItem.updateOne(
          { _id: item._id, business: viewer.businessId },
          { $inc: { stock: -delta } }
        ).catch(() => undefined)
      }
      throw error
    }
    item.stock = stockNow

    // Stock is recorded as the change made, with where it ended up — a sale
    // in between means "now" isn't simply what was typed.
    const changes = [
      delta !== 0
        ? `stock ${delta > 0 ? "+" : "−"}${quantity(Math.abs(delta))} ${item.unit}, now ${quantity(stockNow)}`
        : "",
      priceBefore !== values.price
        ? `price ${money(priceBefore)} → ${money(values.price)}`
        : "",
    ].filter(Boolean)
    void logActivity({
      businessId: viewer.businessId,
      action: "item_updated",
      actorId: viewer.id,
      actorName: viewer.name,
      subject: item.name,
      detail: changes.length > 0 ? changes.join(" · ") : undefined,
      targetKind: "item",
      targetId: item._id,
      href: "/dashboard/inventory",
    })

    /*
     * Only now, with the record pointing at the new list, are replaced or
     * removed objects deleted — a refused save never costs a picture. Not
     * awaited: a bucket that refuses a delete must not fail the edit.
     */
    if (values.images !== undefined) {
      const kept = new Set((item.images ?? []).map((one) => one.key))
      const dropped = before.filter((url) => !kept.has(keyFromUrl(url) ?? ""))
      void onlyHere(dropped, viewer.businessId, String(item._id))
        .then((urls) => deleteUploads(urls, viewer.businessId))
        .catch(() => undefined)
    }

    await item.populate("category", "name")

    return ok({ item: toItemDTO(item) })
  } catch (error) {
    return handleApiError(error)
  }
}

/**
 * A real delete rather than the soft removal people and projects get. Its
 * pictures go with it.
 *
 * Refused while anything still points at it. Records keep a copy of the
 * name, but they also look the item up again: a purchase can't be edited or
 * deleted without moving its stock back, voiding a sale puts stock back, an
 * open quotation is priced from it when converted, and a ticket's materials
 * are re-read from it on every save. With the item gone, all of those fail.
 */
export async function DELETE(
  _request: Request,
  ctx: RouteContext<"/api/inventory/items/[id]">
) {
  try {
    const viewer = await requireUser()
    // Deleting a record is the owner's alone (lib/auth/permissions.ts).
    assertCanDeleteRecord(viewer)
    const { id } = await ctx.params

    await connectToDatabase()

    const existing = await InventoryItem.findOne({ _id: id, business: viewer.businessId })
      .select("name")
    if (!existing) throw new HttpError(404, "That item doesn't exist")

    const scope = { business: viewer.businessId }
    const [purchases, sales, quotes, tickets] = await Promise.all([
      Expense.countDocuments({ ...scope, "lines.item": existing._id }),
      Bill.countDocuments({ ...scope, status: { $ne: "void" }, "lines.item": existing._id }),
      Estimate.countDocuments({
        ...scope,
        status: { $in: ["draft", "sent", "accepted"] },
        "lines.item": existing._id,
      }),
      Ticket.countDocuments({ ...scope, "materials.item": existing._id }),
    ])

    const uses = [
      plural(purchases, "purchase"),
      plural(sales, "bill"),
      plural(quotes, "open estimate"),
      plural(tickets, "ticket"),
    ].filter(Boolean)

    if (uses.length > 0) {
      throw new HttpError(
        409,
        `${existing.name} can't be deleted: ${uses.join(", ")} still ${purchases + sales + quotes + tickets === 1 ? "uses" : "use"} it. Those records look the item up again when they are edited, voided or converted. Set its stock to zero instead if you no longer carry it.`
      )
    }

    const item = await InventoryItem.findOneAndDelete({
      _id: id,
      business: viewer.businessId,
    })

    if (!item) throw new HttpError(404, "That item doesn't exist")

    // After the row is gone, so a failed delete never loses the pictures.
    const urls = (item.images ?? []).map((one) => one.url)
    if (urls.length > 0) {
      void onlyHere(urls, viewer.businessId, String(item._id))
        .then((own) => deleteUploads(own, viewer.businessId))
        .catch(() => undefined)
    }

    // Audit trail: every delete is recorded (never any secret).
    void logActivity({
      businessId: viewer.businessId,
      action: "record_deleted",
      actorId: viewer.id,
      actorName: viewer.name,
      subject: item.name,
      detail: "inventory item",
    })
    return ok({ id: String(item._id) })
  } catch (error) {
    return handleApiError(error)
  }
}

/** "2 purchases", or nothing at all for none. */
function plural(count: number, noun: string) {
  if (count === 0) return ""
  return `${count} ${noun}${count === 1 ? "" : "s"}`
}

/** Stock is kept to three decimals; this keeps float noise out of a change. */
function roundQty(value: number) {
  return Math.round(value * 1000) / 1000
}
