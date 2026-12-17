import { createAdminClient } from "./supabase";
import type { Bindings } from "../types";

export async function writeTenantAuditLog(
  env: Bindings,
  input: {
    tenantId: string;
    actorUserId: string;
    action: string;
    entityType: string;
    entityId?: string | null;
    summary: string;
    metadata?: Record<string, unknown>;
  }
): Promise<boolean> {
  const { error } = await createAdminClient(env).from("tenant_audit_logs").insert({
    tenant_id: input.tenantId,
    actor_user_id: input.actorUserId,
    action: input.action,
    entity_type: input.entityType,
    entity_id: input.entityId ?? null,
    summary: input.summary.slice(0, 500),
    metadata: input.metadata ?? {}
  });
  if (error) {
    console.error("Tenant audit log write failed", { code: error.code, action: input.action });
    return false;
  }
  return true;
}
