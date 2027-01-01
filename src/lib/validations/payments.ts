import { z } from "zod"

import { PAISA_MESSAGE, hasPaisaPrecision } from "@/lib/validations/money"
import { allocationsField } from "@/lib/validations/allocations"
import { PAYMENT_DIRECTIONS, PAYMENT_METHODS } from "@/lib/work-constants"

const dayKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date")

/** An optional reference to something else in the workspace. */
const objectId = z
  .string()
  .regex(/^[0-9a-fA-F]{24}$/, "Pick one from the list")
  .nullish()
  .transform((value) => value || undefined)

export const paymentSchema = z
  .object({
    direction: z.enum(PAYMENT_DIRECTIONS),
    party: z
      .string()
      .trim()
      .min(2, "Who was it paid to, or paid by?")
      .max(140),
    amount: z.coerce
      .number<number>()
      .gt(0, "An amount has to be more than zero")
      .max(100_000_000, "That amount looks wrong")
      .refine(hasPaisaPrecision, PAISA_MESSAGE),
    /** The party's own record, so this lands on their ledger. */
    partyId: objectId,
    /** Which bank, wallet or drawer it moved through. */
    accountId: objectId,
    /** A split across several accounts, instead of `accountId`. */
    allocations: allocationsField,
    method: z.enum(PAYMENT_METHODS),
    reference: z.string().trim().max(60, "That reference is very long").optional(),
    note: z.string().trim().max(500).optional(),
    paidOn: dayKey,
    billId: z
      .string()
      .regex(/^[0-9a-fA-F]{24}$/, "Pick a bill from the list")
      .optional(),
    /** A purchase made on credit that this pays off (money out only). */
    purchaseId: z
      .string()
      .regex(/^[0-9a-fA-F]{24}$/, "Pick a purchase from the list")
      .optional(),
  })
  .refine((values) => values.direction === "in" || !values.billId, {
    message: "Only money you receive can be put against a bill",
    path: ["billId"],
  })
  .refine((values) => values.direction === "out" || !values.purchaseId, {
    message: "Only money you pay out can be put against a purchase",
    path: ["purchaseId"],
  })

export type PaymentValues = z.infer<typeof paymentSchema>
