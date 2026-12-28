import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");
const migrationPath = "supabase/migrations/20261220010000_reconciliation_and_activities.sql";

const appSourcePaths = ["apps/web/src/App.tsx","apps/web/src/components/app/types.ts","apps/web/src/components/app/OfflineGuardView.tsx","apps/web/src/components/app/PasswordRecoveryView.tsx","apps/web/src/components/app/DesktopSidebar.tsx"];
const readAppSource = async () => (await Promise.all(appSourcePaths.map(path => read(path)))).join("\n");

test("new operational tables are tenant-isolated and service-role only", async () => {
  const sql = await read(migrationPath);
  for (const table of ["team_activities", "cash_reconciliations"]) {
    assert.match(sql, new RegExp("CREATE TABLE public\\." + table));
    assert.match(sql, new RegExp("ALTER TABLE public\\." + table + " ENABLE ROW LEVEL SECURITY"));
    assert.match(sql, new RegExp("CREATE POLICY " + table + "_tenant_isolation"));
    assert.match(sql, new RegExp("REVOKE ALL ON TABLE public\\." + table + " FROM PUBLIC,anon,authenticated"));
    assert.match(sql, new RegExp("GRANT ALL ON TABLE public\\." + table + " TO service_role"));
  }
});

test("reconciliation RPC uses Jakarta date, transaction totals, refunds and secure grants", async () => {
  const sql = await read(migrationPath);
  const fn = sql.slice(sql.indexOf("FUNCTION public.submit_cash_reconciliation_v1"));
  assert.match(fn, /SECURITY DEFINER SET search_path = ''/);
  assert.match(fn, /pg_catalog\.round\(p_opening_cash,2\)/);
  assert.match(fn, /pg_catalog\.pg_advisory_xact_lock/);
  assert.match(fn, /AT TIME ZONE 'Asia\/Jakarta'/);
  assert.match(fn, /tx\.total_amount/);
  assert.doesNotMatch(fn, /cash_received/);
  assert.match(fn, /customer_returns cr[\s\S]*?tx\.location_id=p_location_id[\s\S]*?tx\.voided_at IS NULL/);
  assert.match(fn, /v_existing_status/);
  assert.match(fn, /entity_type,entity_id,title,notes,priority/);
  assert.match(fn, /tenant_audit_logs/);
  assert.match(fn, /REVOKE ALL ON FUNCTION public\.submit_cash_reconciliation_v1/);
  assert.match(fn, /FROM PUBLIC,anon,authenticated/);
  assert.match(fn, /GRANT EXECUTE ON FUNCTION public\.submit_cash_reconciliation_v1/);
  assert.match(fn, /TO service_role/);
  assert.doesNotMatch(fn, /\\\\d/);
  assert.doesNotMatch(fn, /(?<!pg_catalog\.)\b(?:round|sum)\s*\(/i);
});

test("bulk opname RPC locks products in stable order and records atomic discrepancies", async () => {
  const sql = await read(migrationPath);
  const fn = sql.slice(sql.indexOf("FUNCTION public.process_bulk_stock_opname"));
  assert.match(fn, /SECURITY DEFINER SET search_path = ''/);
  assert.match(fn, /ORDER BY p\.id FOR UPDATE OF p/);
  assert.match(fn, /ORDER BY x\.product_id/);
  assert.match(fn, /SELECT s\.quantity INTO v_old_qty[\s\S]*?FOR UPDATE;[\s\S]*?IF v_old_qty IS NULL THEN RAISE EXCEPTION/);
  assert.match(fn, /pg_catalog\.round\(v_diff::NUMERIC\*COALESCE\(v_cost,0\),2\)/);
  assert.match(fn, /reference_type,reference_id,qty_change/);
  assert.match(fn, /'OPNAME'/);
  assert.match(fn, /team_activities/);
  assert.match(fn, /tenant_audit_logs/);
  assert.match(fn, /GRANT EXECUTE ON FUNCTION public\.process_bulk_stock_opname/);
  assert.match(fn, /TO service_role/);
  assert.doesNotMatch(fn, /\\\\d/);
  const legacy = await read("supabase/migrations/20261217000000_warehouse_stock_control.sql");
  assert.match(legacy, /FUNCTION public\.process_stock_opname\(/);
});

test("reconciliation, activities and bulk opname endpoints are tenant and role scoped", async () => {
  const operations = await read("apps/api/src/routes/reconciliation-activities.ts");
  const bulk = await read("apps/api/src/routes/bulk-opname.ts");
  assert.match(operations, /routes\.get\("\/reconciliations"/);
  assert.match(operations, /user\.role === "CASHIER"[\s\S]*?assigned_location_id/);
  assert.match(operations, /\.eq\("tenant_id",user\.tenant_id\)/);
  assert.match(operations, /submit_cash_reconciliation_v1/);
  assert.match(operations, /routes\.patch\("\/reconciliations\/:id\/review"/);
  assert.match(operations, /user\.role!=="OWNER"/);
  assert.match(operations, /writeTenantAuditLog/);
  assert.match(operations, /routes\.get\("\/activities"/);
  assert.match(operations, /routes\.get\("\/activity-assignees"/);
  assert.match(operations, /created_by\.eq\."\+user\.id/);
  assert.match(operations, /assigned_to\.eq\."\+user\.id/);
  assert.match(operations, /routes\.post\("\/activities"/);
  assert.match(operations, /routes\.patch\("\/activities\/:id"/);
  assert.match(operations, /const id=z\.string\(\)\.uuid\(\)\.safeParse\(c\.req\.param\("id"\)\)/);
  assert.match(operations, /if\(!id\.success\)return c\.json\(\{success:false,message:"ID tindak lanjut tidak valid\."\},400\)/);
  assert.match(bulk, /routes\.post\("\/opname\/bulk"/);
  assert.match(bulk, /user\.role\)\)return c\.json/);
  assert.match(bulk, /p_tenant_id:user\.tenant_id/);
  assert.match(bulk, /process_bulk_stock_opname/);
});

test("UI exposes reconciliation and camera-assisted bulk opname without team activity navigation or HPP fields", async () => {
  const app = await readAppSource();
  const reconciliation = await read("apps/web/src/components/ReconciliationView.tsx");
  const bulk = await read("apps/web/src/components/BulkOpnameView.tsx");
  const warehouse = await read("apps/web/src/components/WarehouseOperationsView.tsx");
  assert.match(app, /tab==="RECON"/);
  assert.doesNotMatch(app, /tab==="ACT"|ActivitiesView/);
  assert.match(reconciliation, /Uang fisik di laci/);
  assert.match(reconciliation, /Total non-tunai \/ transfer aktual/);
  assert.match(reconciliation, /Tandai Diperiksa/);
  assert.match(bulk, /BarcodeScanner/);
  assert.match(bulk, /opname\/bulk/);
  assert.match(warehouse, /Opname Massal/);
  assert.doesNotMatch(reconciliation, /cost_price/);
});
