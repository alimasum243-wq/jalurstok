import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");
const migrationPath = "supabase/migrations/20261225030000_erp_lite_aging_and_stock_at_date.sql";

test("ERP-lite columns are additive and retain safe defaults and constraints", async () => {
  const sql = await read(migrationPath);
  assert.match(sql, /ALTER TABLE public\.tenants[\s\S]*?ADD COLUMN IF NOT EXISTS books_frozen_until DATE NULL/i);
  assert.match(sql, /ALTER TABLE public\.customers[\s\S]*?ADD COLUMN IF NOT EXISTS credit_limit NUMERIC\(14,2\) NULL/i);
  assert.match(sql, /CHECK \(credit_limit IS NULL OR credit_limit >= 0\)/i);
  assert.match(sql, /ALTER TABLE public\.stock_purchases[\s\S]*?ADD COLUMN IF NOT EXISTS shipping_cost NUMERIC\(14,2\) NOT NULL DEFAULT 0/i);
  assert.match(sql, /CHECK \(shipping_cost >= 0\)/i);
  assert.doesNotMatch(sql, /UPDATE public\.(tenants|customers|stock_purchases)/i);
});

test("receivable and payable summaries preserve legacy keys and add all aging buckets", async () => {
  const sql = await read(migrationPath);
  for (const [name, alias] of [
    ["customer_receivables_summary_v1", "r"],
    ["supplier_payables_summary_v1", "p"]
  ]) {
    const start = sql.indexOf("CREATE OR REPLACE FUNCTION public." + name);
    const end = sql.indexOf("$function$;", start) + "$function$;".length;
    assert.ok(start >= 0 && end > start, name + " definition exists");
    const definition = sql.slice(start, end);
    for (const key of ["total_outstanding", "overdue_count", "unpaid_count", "aging"]) {
      assert.ok(definition.includes("'" + key + "'"), name + " preserves " + key);
    }
    for (const bucket of ["current", "days_1_30", "days_31_60", "days_61_90", "over_90"]) {
      assert.ok(definition.includes("'" + bucket + "'"), name + " includes " + bucket);
    }
    assert.match(definition, new RegExp(alias + "\\.total_amount - " + alias + "\\.paid_amount"));
    assert.match(definition, /status IN \('UNPAID', 'PARTIAL'\)/);
    assert.match(sql.slice(end), new RegExp("REVOKE ALL ON FUNCTION public\\." + name + "\\(uuid, date\\)[\\s\\S]*?FROM PUBLIC, anon, authenticated[\\s\\S]*?GRANT EXECUTE ON FUNCTION public\\." + name + "\\(uuid, date\\)[\\s\\S]*?TO service_role", "i"));
  }
  assert.match(sql, /p_today - r\.due_date BETWEEN 1 AND 30/);
  assert.match(sql, /p_today - r\.due_date BETWEEN 31 AND 60/);
  assert.match(sql, /p_today - r\.due_date BETWEEN 61 AND 90/);
  assert.match(sql, /p_today - r\.due_date > 90/);
  assert.match(sql, /p_today - p\.due_date BETWEEN 1 AND 30/);
  assert.match(sql, /p_today - p\.due_date BETWEEN 31 AND 60/);
  assert.match(sql, /p_today - p\.due_date BETWEEN 61 AND 90/);
  assert.match(sql, /p_today - p\.due_date > 90/);
});

test("stock_at_date RPC uses WIB end-of-day, deterministic latest ledger and tenant-safe joins", async () => {
  const sql = await read(migrationPath);
  const start = sql.indexOf("CREATE OR REPLACE FUNCTION public.stock_at_date_v1");
  const end = sql.indexOf("$function$;", start) + "$function$;".length;
  assert.ok(start >= 0 && end > start);
  const definition = sql.slice(start, end);
  assert.match(definition, /DISTINCT ON \(sl\.location_id, sl\.product_id\)/);
  assert.match(definition, /sl\.created_at < \(\(p_as_of_date \+ 1\)::timestamp AT TIME ZONE 'Asia\/Jakarta'\)/);
  assert.match(definition, /through 23:59:59\.999999\+07:00/);
  assert.match(definition, /exclude exactly midnight of the next day/);
  assert.match(definition, /ORDER BY sl\.location_id, sl\.product_id, sl\.created_at DESC, sl\.id DESC/);
  assert.match(definition, /sl\.tenant_id = p_tenant_id/);
  assert.match(definition, /pr\.tenant_id = p_tenant_id/);
  assert.match(definition, /l\.tenant_id = p_tenant_id/);
  assert.match(definition, /lb\.balance_after > 0/);
  for (const cast of [
    /l\.name::text/,
    /l\.type::text/,
    /pr\.name::text/,
    /pr\.sku::text/,
    /pr\.base_unit::text/,
    /lb\.balance_after::numeric/,
    /pr\.cost_price::numeric/,
    /\(lb\.balance_after::numeric \* COALESCE\(pr\.cost_price, 0\)\)::numeric AS estimated_value/
  ]) {
    assert.match(definition, cast);
  }
  assert.match(definition, /RETURNS TABLE[\s\S]*?quantity numeric[\s\S]*?estimated_value numeric/);
  assert.match(definition, /SECURITY DEFINER[\s\S]*?SET search_path = ''/);
  assert.match(sql.slice(end), /REVOKE ALL ON FUNCTION public\.stock_at_date_v1\(uuid, date, uuid\)[\s\S]*?FROM PUBLIC, anon, authenticated[\s\S]*?GRANT EXECUTE ON FUNCTION public\.stock_at_date_v1\(uuid, date, uuid\)[\s\S]*?TO service_role/i);
});

test("stock-at-date route validates date and UUID, enforces roles, location assignment and plan visibility", async () => {
  const source = await read("apps/api/src/routes/inventory.ts");
  const start = source.indexOf('inventoryRoutes.get("/stock-at-date"');
  const end = source.indexOf('inventoryRoutes.post("/opname"', start);
  assert.ok(start >= 0 && end > start, "route is registered before write routes");
  const route = source.slice(start, end);
  assert.match(route, /if \(!allowed\(user\.role\)\)[\s\S]*?\}, 403\)/);
  assert.match(route, /z\.string\(\)\.date\(\)/);
  assert.match(route, /z\.string\(\)\.uuid\(\)/);
  assert.match(route, /user\.role === "WAREHOUSE_ADMIN" \? user\.assigned_location_id/);
  assert.match(route, /user\.role === "WAREHOUSE_ADMIN" && !assignedLocationId[\s\S]*?data: \[\]/);
  assert.match(route, /rawLocationId !== assignedLocationId[\s\S]*?\}, 403\)/);
  assert.match(route, /allow_stock_transfer === true/);
  assert.match(route, /row\.location_type !== "SALES_AGENT"/);
  assert.match(route, /admin\.rpc\("stock_at_date_v1"/);
  assert.match(route, /p_tenant_id: user\.tenant_id/);
  assert.match(route, /p_as_of_date: rawDate/);
  assert.match(route, /new Intl\.DateTimeFormat\("id-ID", \{[\s\S]*?day: "numeric",[\s\S]*?month: "long",[\s\S]*?year: "numeric",[\s\S]*?timeZone: "Asia\/Jakarta"/);
  assert.match(route, /as_of_date_label: asOfDateLabel/);
  assert.match(route, /timezone: "Asia\/Jakarta"/);
  assert.match(route, /Tanggal tidak valid[\s\S]*?YYYY-MM-DD[\s\S]*?2026-12-24[\s\S]*?24 Desember 2026/);
  assert.match(route, /valuation_basis: "current_avco_estimate"/);
  assert.match(route, /as_of_date: rawDate/);
  assert.doesNotMatch(route, /\.insert\(|\.update\(|\.delete\(/);
});
