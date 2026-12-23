import { supabaseAdmin } from "../../db/supabase";

export interface AuditLogInput {
  organizationId: string | null;
  actorUserId: string;
  entityType: string;
  entityId: string;
  action: string;
  before?: unknown;
  after?: unknown;
  ipAddress?: string | null;
}

export async function writeAuditLog(entry: AuditLogInput): Promise<void> {
  const { error } = await supabaseAdmin.from("audit_logs").insert({
    organization_id: entry.organizationId,
    actor_user_id: entry.actorUserId,
    entity_type: entry.entityType,
    entity_id: entry.entityId,
    action: entry.action,
    before_json: entry.before ?? null,
    after_json: entry.after ?? null,
    ip_address: entry.ipAddress ?? null,
  });

  if (error) {
    throw new Error(`Failed to write audit log: ${error.message}`);
  }
}
