import { createAdminClient } from "../../lib/supabase";
import { z } from "zod";
import { redactSensitiveText } from "../../lib/error-redaction.mjs";

export async function audit(c: any, action: string, tenantId?: string, metadata: Record<string, unknown> = {}): Promise<boolean> {
  try {
    const platformAdmin = c.get("platformAdmin");
    const { error } = await createAdminClient(c.env).from("platform_admin_audit_logs").insert({
      platform_admin_id: platformAdmin.id,
      action,
      target_tenant_id: tenantId ?? null,
      metadata
    });
    if (error) {
      console.error("Superadmin audit write failed", error.code);
      return false;
    }
    return true;
  } catch {
    console.error("Superadmin audit write failed");
    return false;
  }
}

export async function requireAudit(c: any, action: string, tenantId?: string, metadata: Record<string, unknown> = {}) {
  if (await audit(c, action, tenantId, metadata)) return null;
  return c.json({ success: false, message: "Pencatatan keamanan gagal. Operasi dibatalkan." }, 503);
}
export function redactAuditMetadata(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") return redactSensitiveText(value, 240);
  if (Array.isArray(value)) return value.slice(0, 50).map(item => redactAuditMetadata(item, depth + 1));
  if (typeof value !== "object") return undefined;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter(([key]) => !/(?:email|phone|mobile|name|token|secret|password|authorization|cookie|contact)/i.test(key))
    .slice(0, 50)
    .map(([key, item]) => [key, redactAuditMetadata(item, depth + 1)]));
}
export const uuidParam = z.string().uuid();
export const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0)
}).strict();
export const escapedIlike = (value: string) =>
  value.replace(/[\\%_]/g, "\\$&");