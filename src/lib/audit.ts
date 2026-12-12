import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

type AuditEntry = {
  tenantId: string | null;
  actorUserId: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
};

/** Append an audit record. Never include secrets or full payment details in metadata. */
export async function audit(entry: AuditEntry) {
  const admin = createAdminClient();
  const { error } = await admin.from("audit_logs").insert({
    tenant_id: entry.tenantId,
    actor_user_id: entry.actorUserId,
    action: entry.action,
    entity_type: entry.entityType,
    entity_id: entry.entityId ?? null,
    metadata: entry.metadata ?? {},
  });
  if (error) console.error("audit log write failed", { action: entry.action, error: error.message });
}
