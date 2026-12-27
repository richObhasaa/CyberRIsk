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

export interface AuditLogRow {
  id: string;
  organization_id: string | null;
  actor_user_id: string;
  entity_type: string;
  entity_id: string;
  action: string;
  before_json: unknown;
  after_json: unknown;
  ip_address: string | null;
  created_at: string;
}

export interface AuditLogEntry extends AuditLogRow {
  actor_name: string | null;
  actor_email: string | null;
}

const ACTOR_LOOKUP_BATCH = 5;

async function lookupActorIdentities(
  userIds: string[]
): Promise<Map<string, { actor_name: string | null; actor_email: string | null }>> {
  const result = new Map<
    string,
    { actor_name: string | null; actor_email: string | null }
  >();
  for (let i = 0; i < userIds.length; i += ACTOR_LOOKUP_BATCH) {
    const batch = userIds.slice(i, i + ACTOR_LOOKUP_BATCH);
    await Promise.all(
      batch.map(async (id) => {
        let identity = {
          actor_name: null as string | null,
          actor_email: null as string | null,
        };
        try {
          const { data, error } = await supabaseAdmin.auth.admin.getUserById(id);
          const user = error ? null : data?.user;
          if (user) {
            const meta = user.user_metadata as Record<string, unknown> | undefined;
            const name =
              typeof meta?.full_name === "string" ? meta.full_name.trim() : "";
            identity = {
              actor_name: name || null,
              actor_email:
                typeof user.email === "string" && user.email ? user.email : null,
            };
          }
        } catch {
          // ignore individual lookup errors gracefully
        }
        result.set(id, identity);
      })
    );
  }
  return result;
}

export async function listOrgAuditLogs(
  orgId: string,
  opts: {
    limit: number;
    offset: number;
    action?: string;
    entityType?: string;
  }
): Promise<{ logs: AuditLogEntry[]; total: number }> {
  let query = supabaseAdmin
    .from("audit_logs")
    .select(
      "id, organization_id, actor_user_id, entity_type, entity_id, action, before_json, after_json, ip_address, created_at",
      { count: "exact" }
    )
    .eq("organization_id", orgId);

  if (opts.action) {
    query = query.eq("action", opts.action);
  }
  if (opts.entityType) {
    query = query.eq("entity_type", opts.entityType);
  }

  const { data, error, count } = await query
    .order("created_at", { ascending: false })
    .range(opts.offset, opts.offset + opts.limit - 1);

  if (error) {
    throw error;
  }

  const rows = (data ?? []) as AuditLogRow[];
  const uniqueActorIds = Array.from(
    new Set(rows.map((r) => r.actor_user_id).filter(Boolean))
  );
  const identities = await lookupActorIdentities(uniqueActorIds);

  const logs: AuditLogEntry[] = rows.map((row) => ({
    ...row,
    actor_name: identities.get(row.actor_user_id)?.actor_name ?? null,
    actor_email: identities.get(row.actor_user_id)?.actor_email ?? null,
  }));

  return {
    logs,
    total: count ?? logs.length,
  };
}
