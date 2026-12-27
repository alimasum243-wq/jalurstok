import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");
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

const migrationPath = "supabase/migrations/20261221010000_db_integrity_and_free_tier_rpcs.sql";

test("all new SECURITY DEFINER RPCs use an empty search_path and service-role-only execute ACL", async () => {
  const sql = await read(migrationPath);
  const functions = [
    ["delete_tenant_data_atomic", "UUID"],
    ["process_customer_return", "UUID, UUID, UUID, UUID, TEXT, JSONB, TEXT, TEXT"],
    ["get_auth_context_v1", "UUID"],
    ["transactions_daily_summary_v1", "UUID, TIMESTAMPTZ, UUID"],
    ["cleanup_old_operational_logs_v1", "INTEGER"]
  ];
  for (const [name, signature] of functions) {
    const declaration = new RegExp("CREATE OR REPLACE FUNCTION public\\." + name + "\\([\\s\\S]*?SECURITY DEFINER[\\s\\S]*?SET search_path = ''");
    assert.match(sql, declaration, name + " must use SECURITY DEFINER and a blank search_path");
    assert.ok(sql.includes("REVOKE ALL ON FUNCTION public." + name + "(" + signature + ") FROM PUBLIC, anon, authenticated"), name + " must revoke public execution");
    assert.ok(sql.includes("GRANT EXECUTE ON FUNCTION public." + name + "(" + signature + ") TO service_role"), name + " must grant service_role execution");
  }
});

test("customer return locks all related products by product_id before entering the item loop", async () => {
  const sql = await read(migrationPath);
  const functionStart = sql.indexOf("CREATE OR REPLACE FUNCTION public.process_customer_return");
  const functionEnd = sql.indexOf("$function$;", functionStart);
  const body = sql.slice(functionStart, functionEnd);
  const lock = body.indexOf("ORDER BY ti.product_id");
  const loop = body.indexOf("FOR v_item IN");
  assert.ok(lock >= 0 && loop > lock);
  assert.match(body, /JOIN public\.transaction_items AS ti[\s\S]*?JOIN pg_catalog\.jsonb_array_elements\(p_items\)/);
  assert.match(body, /FOR UPDATE OF p/);
  assert.match(body, /item_condition/);
  assert.match(body, /v_damaged_units/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.process_customer_return\(UUID, UUID, UUID, UUID, TEXT, JSONB, TEXT, TEXT\) FROM PUBLIC, anon, authenticated/);
});

test("purchase trigger function execution is revoked from public application roles", async () => {
  const sql = await read(migrationPath);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.sync_purchase_item_received_quantity\(\) FROM PUBLIC, anon, authenticated/);
});

test("auth context RPC returns profile, tenant, latest subscription, plan and assigned location", async () => {
  const sql = await read(migrationPath);
  const auth = await read("apps/api/src/middleware/auth.ts");
  assert.match(sql, /FROM public\.tenant_subscriptions AS ts[\s\S]*?ORDER BY ts\.created_at DESC[\s\S]*?LIMIT 1/);
  for (const field of ["user", "tenant", "subscription", "location", "allow_stock_transfer", "is_suspended"]) assert.ok(sql.includes("'" + field + "'"));
  assert.match(auth, /admin\.rpc\("get_auth_context_v1", \{ p_user_id: authData\.user\.id \}\)/);
  assert.doesNotMatch(auth, /\.from\("(users|tenants|locations|tenant_subscriptions|subscription_plans)"\)/);
  assert.match(auth, /\}, 401\)/);
  assert.match(auth, /\}, 403\)/);
  assert.match(auth, /\}, 423\)/);
  assert.match(auth, /\}, 500\)/);
});

test("daily summary aggregates non-voided sales, refunds and count in PostgreSQL", async () => {
  const [sql, route] = await Promise.all([
    read(migrationPath),
    read("apps/api/src/routes/transactions.ts")
  ]);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.transactions_daily_summary_v1/);
  assert.match(sql, /sum\(tx\.total_amount\)/);
  assert.match(sql, /sum\(cri\.refund_subtotal\)/);
  assert.match(sql, /tx\.voided_at IS NULL/);
  assert.match(sql, /count\(\*\)::BIGINT/);
  assert.match(route, /createAdminClient\(c\.env\)\.rpc\("transactions_daily_summary_v1"/);
  assert.match(route, /p_location_id: locationId/);
  assert.match(route, /if \(!user\.assigned_location_id\) return c\.json\(\{ success: true, data: \{ total: 0, count: 0 \} \}\)/);
});

test("operational log cleanup has a seven-day minimum and deletes only completed idempotency keys", async () => {
  const sql = await read(migrationPath);
  assert.match(sql, /GREATEST\(7, COALESCE\(p_days, 30\)\)/);
  assert.match(sql, /inventory_idempotency_keys[\s\S]*?status = 'COMPLETED'[\s\S]*?created_at < pg_catalog\.now\(\)/);
  assert.match(sql, /system_error_events[\s\S]*?created_at < pg_catalog\.now\(\)/);
  assert.match(sql, /'deleted_idempotency_keys'/);
  assert.match(sql, /'deleted_error_events'/);
});

test("business profile name, logo, contact, QRIS and payment info mutations all write tenant audit events", async () => {
  const route = await read("apps/api/src/routes/business-profile.ts");
  for (const action of ["BUSINESS_NAME_UPDATED", "BUSINESS_LOGO_UPDATED", "BUSINESS_LOGO_DELETED", "BUSINESS_CONTACT_UPDATED", "BUSINESS_QRIS_IMAGE_UPDATED", "BUSINESS_QRIS_IMAGE_DELETED", "BUSINESS_QRIS_PAYLOAD_UPDATED", "BUSINESS_PAYMENT_INFO_UPDATED"]) {
    assert.ok(route.includes(action), action + " audit event must be present");
  }
  assert.equal((route.match(/writeTenantAuditLog\(c\.env/g) ?? []).length, 8);
});

test("Superadmin tenant listing supports bounded limit and offset pagination", async () => {
  const route = await readSuperadmin();
  assert.match(route, /c\.req\.query\("limit"\)/);
  assert.match(route, /c\.req\.query\("offset"\)/);
  assert.match(route, /rawLimit === undefined \? 100/);
  assert.match(route, /Math\.min\(requestedLimit, 500\)/);
  assert.match(route, /rawOffset === undefined \? 0/);
  assert.match(route, /\.range\(offset, offset \+ limit - 1\)/);
  assert.match(route, /VIEW_TENANT_CONTACTS_REQUESTED/);
});
