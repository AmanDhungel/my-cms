import {
  Schema,
  type HydratedDocument,
  type InferSchemaType,
  type Model,
} from "mongoose"

import { defineModel } from "@/lib/model"

/** Everything a super admin can change, each recorded as one row. */
export const ADMIN_ACTIONS = [
  "workspace_blocked",
  "workspace_unblocked",
  "user_blocked",
  "user_unblocked",
  "workspace_invite_created",
  "workspace_invite_revoked",
  "reset_link_created",
] as const
export type AdminAction = (typeof ADMIN_ACTIONS)[number]

export const ADMIN_TARGETS = ["workspace", "user", "workspace_invite"] as const
export type AdminTarget = (typeof ADMIN_TARGETS)[number]

/**
 * The platform's own audit trail: who, as a super admin, changed what.
 *
 * Apart from the workspaces' activity logs on purpose — a block or an
 * unblock is not something the workspace did, and its owner reading it in
 * their own log would be misleading. Rows are written and never updated;
 * the actor's address is a snapshot, so a renamed account doesn't rewrite
 * what yesterday's row said.
 */
const adminAuditSchema = new Schema(
  {
    actor: { type: Schema.Types.ObjectId, ref: "User", required: true },
    actorEmail: { type: String, required: true, trim: true, maxlength: 160 },
    action: { type: String, required: true, enum: ADMIN_ACTIONS },
    targetKind: { type: String, required: true, enum: ADMIN_TARGETS },
    targetId: { type: Schema.Types.ObjectId, required: true },
    /** A workspace's name, an account's email — readable without a lookup. */
    targetLabel: { type: String, trim: true, maxlength: 200 },
    /** The state on either side, e.g. "active" → "blocked". */
    before: { type: String, trim: true, maxlength: 80 },
    after: { type: String, trim: true, maxlength: 80 },
    detail: { type: String, trim: true, maxlength: 300 },
    at: { type: Date, required: true },
  },
  { versionKey: false }
)

adminAuditSchema.index({ at: -1 })
adminAuditSchema.index({ targetId: 1, at: -1 })

export type AdminAuditDocument = InferSchemaType<typeof adminAuditSchema>

export const AdminAudit: Model<AdminAuditDocument> =
  defineModel<AdminAuditDocument>("AdminAudit", adminAuditSchema)

export type AdminAuditDTO = {
  id: string
  actorEmail: string
  action: AdminAction
  targetKind: AdminTarget
  targetId: string
  targetLabel: string | null
  before: string | null
  after: string | null
  detail: string | null
  at: string
}

export function toAdminAuditDTO(
  row: HydratedDocument<AdminAuditDocument>
): AdminAuditDTO {
  return {
    id: String(row._id),
    actorEmail: row.actorEmail,
    action: row.action as AdminAction,
    targetKind: row.targetKind as AdminTarget,
    targetId: String(row.targetId),
    targetLabel: row.targetLabel ?? null,
    before: row.before ?? null,
    after: row.after ?? null,
    detail: row.detail ?? null,
    at: row.at.toISOString(),
  }
}
