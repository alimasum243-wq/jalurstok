import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = async path => {
  if (path === "apps/web/src/components/WarehouseView.tsx") {
    const parts = await Promise.all([
      "apps/web/src/components/WarehouseView.tsx",
      "apps/web/src/components/warehouse/ProductFormModal.tsx",
      "apps/web/src/components/warehouse/ProductListSection.tsx"
    ].map(file => readFile(join(root, file), "utf8")));
    return parts.join("\n");
  }
  return readFile(join(root, path), "utf8");
};

test("purchase schema is additive, tenant-scoped, and does not rewrite historical cost snapshots", async () => {
  const sql = await read("supabase/migrations/20261219150000_lightweight_purchases_avco.sql");
  for (const table of ["suppliers", "stock_purchases", "stock_purchase_items"]) {
    assert.match(sql, new RegExp("CREATE TABLE public\\." + table));
    assert.match(sql, new RegExp("ALTER TABLE public\\." + table + " ENABLE ROW LEVEL SECURITY"));
    assert.match(sql, new RegExp("public\\." + table + "[\\s\\S]*?FROM PUBLIC, anon, authenticated"));
  }
  assert.match(sql, /FOREIGN KEY \(tenant_id, supplier_id\)/);
  assert.match(sql, /public\.current_user_tenant_id\(\)/);
  assert.match(sql, /GRANT ALL PRIVILEGES ON TABLE public\.suppliers, public\.stock_purchases, public\.stock_purchase_items[\s\S]*TO service_role/);
  assert.doesNotMatch(sql, /UPDATE public\.transaction_items|cost_price_snapshot\s*=/i);
});

test("purchase RPC is atomic, subscription-gated, service-role-only, and applies weighted average cost", async () => {
  const sql = await read("supabase/migrations/20261219150000_lightweight_purchases_avco.sql");
  const fn = sql.split("CREATE OR REPLACE FUNCTION public.process_stock_purchase")[1].split("$function$;")[0];
  assert.match(fn, /SECURITY DEFINER/);
  assert.match(fn, /SET search_path = ''/);
  assert.match(fn, /public\.assert_active_subscription\(p_tenant_id, FALSE\)/);
  assert.match(fn, /v_role NOT IN \('OWNER', 'WAREHOUSE_ADMIN'\)/);
  assert.match(fn, /FOR UPDATE/);
  assert.match(fn, /public\.stock_ledgers/);
  assert.match(fn, /GREATEST\(0, v_old_stock/);
  assert.match(fn, /v_old_stock::NUMERIC \* v_old_cost/);
  assert.match(fn, /v_qty_base \* v_unit_cost_base/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.process_stock_purchase[\s\S]*FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.process_stock_purchase[\s\S]*TO service_role/);
});

test("purchase API scopes supplier and purchase operations to authenticated tenant and approved roles", async () => {
  const [route, index] = await Promise.all([
    read("apps/api/src/routes/purchases.ts"),
    read("apps/api/src/index.ts")
  ]);
  assert.match(route, /const allowed = \(role: string\) => \["OWNER", "WAREHOUSE_ADMIN"\]/);
  assert.match(route, /\.eq\("tenant_id", user\.tenant_id\)/);
  assert.match(route, /rpc\("process_stock_purchase"/);
  assert.match(route, /purchaseRoutes\.patch\("\/suppliers"/);
  assert.match(route, /purchaseRoutes\.patch\("\/suppliers\/:id"/);
  assert.match(index, /app\.route\("\/api\/purchases", purchaseRoutes\)/);
});

test("warehouse UI exposes purchase entry and per-location inventory valuation", async () => {
  const [warehouse, purchase, operations, inventory] = await Promise.all([
    read("apps/web/src/components/WarehouseView.tsx"),
    read("apps/web/src/components/PurchaseView.tsx"),
    read("apps/web/src/components/WarehouseOperationsView.tsx"),
    read("apps/api/src/routes/inventory.ts")
  ]);
  assert.match(warehouse, /PurchaseView/);
  assert.match(warehouse, /Pembelian/);
  assert.match(purchase, /Tambah barang/);
  assert.match(purchase, /unit_cost/);
  assert.match(operations, /apiFetch<Api<Valuation>>\("\/api\/inventory\/valuation"\)/);
  assert.match(operations, /valuation\?\.locations/);
  assert.match(operations, /async function loadValuation\(\)/);
  assert.match(inventory, /inventory_valuation_summary_v1/);
});
