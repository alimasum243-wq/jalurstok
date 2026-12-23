import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");

test("owner analytics RPC is definer-only, pinned search path, qualified and bounded", async () => {
  const sql = await read("supabase/migrations/20261220120000_owner_analytics_stock_forecast.sql");
  assert.match(sql, /SECURITY DEFINER/i);
  assert.match(sql, /SET search_path\s*=\s*''/i);
  assert.match(sql, /LEAST\(90,\s*GREATEST\(7,\s*COALESCE\(p_days,\s*30\)\)\)/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION[\s\S]*FROM PUBLIC/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION[\s\S]*FROM anon/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION[\s\S]*FROM authenticated/i);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION[\s\S]*TO service_role/i);
  assert.match(sql, /pg_catalog\.jsonb_build_object/);
  assert.match(sql, /pg_catalog\.sum/);
  assert.match(sql, /public\.customer_returns/);
  assert.match(sql, /public\.customer_return_items/);
  assert.doesNotMatch(sql, /public\.transaction_returns|public\.transaction_return_items/);
  assert.match(sql, /rt\.returned_cost/);
  assert.doesNotMatch(sql, /rt\.return_cost/);
  assert.match(sql, /tx\.voided_at\s+IS\s+NULL/i);
  assert.doesNotMatch(sql, /\\\\d/);
});

test("owner insights is OWNER-only and sales breakdown is feature-gated", async () => {
  const source = await read("apps/api/src/routes/operations.ts");
  assert.match(source, /routes\.get\("\/owner\/insights"[\s\S]*?user\.role !== "OWNER"/);
  assert.match(source, /if \(!canAccess\(subscription\.plan, user\.role, "sales_module"\)\) result\.sales_performance = \[\];/);
  assert.match(source, /p_tenant_id: user\.tenant_id/);
});

test("inventory forecast is restricted to OWNER and WAREHOUSE_ADMIN", async () => {
  const source = await read("apps/api/src/routes/inventory.ts");
  assert.match(source, /inventoryRoutes\.get\("\/forecast"[\s\S]*?\["OWNER", "WAREHOUSE_ADMIN"\]/);
  assert.match(source, /p_tenant_id: user\.tenant_id/);
});

test("insights and forecast do not accept tenant identifiers from query strings", async () => {
  const [operations, inventory] = await Promise.all([
    read("apps/api/src/routes/operations.ts"),
    read("apps/api/src/routes/inventory.ts")
  ]);
  assert.doesNotMatch(operations.match(/routes\.get\("\/owner\/insights"[\s\S]*?\n\}\);/)?.[0] ?? "", /query\("tenant_id"\)/);
  assert.doesNotMatch(inventory.match(/inventoryRoutes\.get\("\/forecast"[\s\S]*?\n\}\);/)?.[0] ?? "", /query\("tenant_id"\)/);
});
