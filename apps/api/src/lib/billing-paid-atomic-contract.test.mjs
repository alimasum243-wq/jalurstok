import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../../../..");
const read=async p=>readFile(path.join(root,p),"utf8");
const readSuperadmin = async () => {
  const [root, monitoring, tenants, billing, operations, shared] = await Promise.all([
    read("apps/api/src/routes/superadmin.ts"),
    read("apps/api/src/routes/superadmin/monitoring.ts"),
    read("apps/api/src/routes/superadmin/tenants.ts"),
    read("apps/api/src/routes/superadmin/billing.ts"),
    read("apps/api/src/routes/superadmin/operations.ts"),
    read("apps/api/src/routes/superadmin/shared.ts")
  ]);
  return [root, monitoring, tenants, billing, operations, shared].join("\n");
};

test("billing paid RPC is service-role-only, locked, atomic and idempotent",async()=>{
 const sql=await read("supabase/migrations/20261223180000_billing_paid_atomic_rpc.sql");
 assert.match(sql,/SECURITY DEFINER/); assert.match(sql,/SET search_path = ''/);
 assert.match(sql,/REVOKE ALL ON FUNCTION public\.mark_platform_billing_paid_v1\(uuid, jsonb, boolean\) FROM PUBLIC, anon, authenticated/);
 assert.match(sql,/GRANT EXECUTE ON FUNCTION public\.mark_platform_billing_paid_v1\(uuid, jsonb, boolean\) TO service_role/);
 assert.match(sql,/platform_billing_records[\s\S]*?FOR UPDATE/); assert.match(sql,/tenant_subscriptions[\s\S]*?FOR UPDATE/);
 assert.match(sql,/SET plan_id = v_billing\.plan_id,[\s\S]*?billing_cycle = v_billing\.billing_cycle/);
 assert.match(sql,/v_previous_status <> 'PAID'/);
 assert.match(sql,/CASE WHEN v_billing\.billing_cycle = 'YEARLY' THEN 365 ELSE 30 END/);
 assert.match(sql,/GREATEST\(now\(\), COALESCE\(v_subscription\.current_period_end, now\(\)\)\)/);
});
test("billing PATCH validates plans and delegates PAID extension to atomic RPC",async()=>{
 const source=await read("apps/api/src/routes/superadmin/billing.ts");
 const route=source.slice(source.indexOf('superRoutes.patch("/billing/:id"'),source.indexOf('superRoutes.get("/users"'));
 assert.match(route,/requireAudit\(c,"UPDATE_PLATFORM_BILLING_REQUESTED",current\.tenant_id/);
 assert.match(route,/subscription_plans/); assert.match(route,/mark_platform_billing_paid_v1/);
 assert.doesNotMatch(route,/from\("tenant_subscriptions"\)\.update/); assert.match(route,/plan_change/);
});
