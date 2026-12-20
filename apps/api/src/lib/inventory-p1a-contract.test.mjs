import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");

test("P1-A migration defines cost snapshots, secure owner revaluation, and active barcode uniqueness", async () => {
  const sql = await read("supabase/migrations/20261220180000_inventory_p1a_cost_history_and_barcode_unique.sql");
  for (const value of ["unit_cost_snapshot NUMERIC(14,2)", "value_change NUMERIC(18,2)",
    "stock_ledgers_tenant_product_created_idx", "stock_ledgers_tenant_ref_idx",
    "trg_stock_ledgers_cost_snapshot", "inventory_cost_adjustments", "ENABLE ROW LEVEL SECURITY",
    "REVOKE ALL ON TABLE public.inventory_cost_adjustments FROM PUBLIC, anon, authenticated",
    "revalue_product_cost_v1", "PRODUCT_COST_REVALUED", "products_tenant_active_barcode_uidx"]) {
    assert.ok(sql.includes(value), value);
  }
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.revalue_product_cost_v1[\s\S]*?SECURITY DEFINER[\s\S]*?SET search_path = ''/);
  assert.match(sql, /v_role IS DISTINCT FROM 'OWNER'/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.revalue_product_cost_v1\(UUID, UUID, NUMERIC, TEXT, UUID\) TO service_role/);
  assert.doesNotMatch(sql, /pg_get_functiondef|stock_ledgers[\s\S]{0,300}UPDATE/i);
});

test("cost history and revaluation routes are OWNER-only and ledger listing remains cost-free", async () => {
  const source = await read("apps/api/src/routes/inventory.ts");
  for (const route of ['inventoryRoutes.get("/cost-history"', 'inventoryRoutes.post("/cost-revaluation"']) {
    const at = source.indexOf(route);
    assert.ok(at >= 0, route);
    assert.match(source.slice(at, at + 1200), /user\.role !== "OWNER"/);
  }
  assert.ok(source.includes('admin.rpc("revalue_product_cost_v1"'));
  assert.ok(source.includes('runIdempotent(admin, user, "inventory.cost-revaluation"'));
  const ledgers = source.slice(source.indexOf('inventoryRoutes.get("/ledgers"'));
  assert.equal(ledgers.includes("cost_price"), false);
  assert.equal(ledgers.includes("unit_cost_snapshot"), false);
});

test("product API maps barcode uniqueness and prevents unit changes with open purchase orders", async () => {
  const source = await read("apps/api/src/routes/products.ts");
  assert.ok(source.includes("products_tenant_active_barcode_uidx"));
  assert.ok(source.includes("Barcode sudah digunakan oleh produk aktif lain."));
  assert.ok(source.includes('from("stock_purchase_items")'));
  assert.ok(source.includes('.in("stock_purchases.status", ["DRAFT", "ORDERED", "PARTIAL"])'));
  assert.ok(source.includes("Satuan beli atau konversi tidak dapat diubah selama masih ada PO terbuka."));
  assert.ok(source.includes("HPP dikelola otomatis melalui Pembelian atau Stok Masuk."));
});
