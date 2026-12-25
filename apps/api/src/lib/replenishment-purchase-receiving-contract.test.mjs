import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");
const migrationPath = "supabase/migrations/20261219211219_replenishment_and_purchase_receiving.sql";

test("replenishment and purchase receiving migration is additive and preserves legacy purchases", async () => {
  const sql = await read(migrationPath);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS min_stock INTEGER NOT NULL DEFAULT 0/);
  assert.match(sql, /CHECK \(min_stock >= 0\)/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS reorder_qty INTEGER/);
  assert.match(sql, /reorder_qty IS NULL OR reorder_qty > 0/);
  assert.match(sql, /status VARCHAR\(20\) NOT NULL DEFAULT 'RECEIVED'/);
  assert.match(sql, /expected_date DATE/);
  assert.match(sql, /received_at TIMESTAMPTZ/);
  assert.match(sql, /updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog\.now\(\)/);
  assert.match(sql, /qty_received_base INTEGER NOT NULL DEFAULT 0/);
  assert.match(sql, /UPDATE public\.stock_purchase_items[\s\S]*?SET qty_received_base = qty_base[\s\S]*?WHERE qty_received_base = 0/);
  assert.match(sql, /qty_received_base <= qty_base/);
  assert.match(sql, /sync_purchase_item_received_quantity/);
  assert.match(sql, /v_status = 'RECEIVED'[\s\S]*?NEW\.qty_received_base := NEW\.qty_base/);
  assert.doesNotMatch(sql, /\\\\d/);
});

test("purchase RPCs are definer-isolated and callable only by service_role", async () => {
  const sql = await read(migrationPath);
  for (const name of ["create_purchase_order", "receive_stock_purchase_items", "cancel_purchase_order"]) {
    const fn = sql.slice(sql.indexOf("FUNCTION public." + name));
    assert.match(fn, /SECURITY DEFINER[\s\S]*?SET search_path = ''/);
    assert.match(fn, /REVOKE ALL ON FUNCTION public\./);
    assert.match(fn, /FROM PUBLIC, anon, authenticated/);
    assert.match(fn, /GRANT EXECUTE ON FUNCTION public\./);
    assert.match(fn, /TO service_role/);
  }
  assert.match(sql, /pg_catalog\.round\(v_item\.unit_cost, 2\) <> v_item\.unit_cost/);
  assert.match(sql, /pg_catalog\.round\(v_unit_cost_base, 2\) <> v_unit_cost_base/);
  assert.match(sql, /public\.recalculate_weighted_avco\(/);
  assert.match(sql, /ORDER BY p\.id[\s\S]*?FOR UPDATE OF p/);
  assert.match(sql, /v_new_received > v_purchase_item\.qty_base/);
  assert.match(sql, /over-receive/);
  assert.match(sql, /ON CONFLICT \(location_id, product_id\)[\s\S]*?WHERE public\.location_stocks\.tenant_id = EXCLUDED\.tenant_id/);
  assert.match(sql, /status = CASE WHEN v_remaining THEN 'PARTIAL' ELSE 'RECEIVED' END/);
  assert.match(sql, /received_at = CASE WHEN v_remaining THEN NULL ELSE pg_catalog\.now\(\) END/);
  assert.match(sql, /tenant_audit_logs/);
  assert.match(sql, /Preserve process_stock_purchase\(\)/);
});

test("product API accepts replenishment fields without allowing cost_price updates", async () => {
  const source = await read("apps/api/src/routes/products.ts");
  assert.doesNotMatch(source, /\.select\("[^"]*\bupdated_at\b/);
  assert.match(source, /min_stock: z\.number\(\)\.int\(\)\.min\(0\)/);
  assert.match(source, /reorder_qty: z\.number\(\)\.int\(\)\.min\(1\)/);
  assert.match(source, /filter\(\(\[key\]\) => key !== "cost_price"\)/);
  assert.match(source, /\.select\(PRODUCT_SELECT_COLUMNS\)/);
});

test("replenishment API is tenant-scoped, role guarded and hides Sales locations when disabled", async () => {
  const source = await read("apps/api/src/routes/inventory.ts");
  const endpoint = source.slice(source.indexOf('inventoryRoutes.get("/replenishment"'));
  assert.match(endpoint, /if\(!allowed\(user\.role\)\)/);
  assert.match(endpoint, /\.eq\("tenant_id",user\.tenant_id\)/);
  assert.match(endpoint, /\.gt\("min_stock",0\)/);
  assert.match(endpoint, /subscription\.plan\?\.allow_stock_transfer===true/);
  assert.match(endpoint, /location\.type!==\"SALES_AGENT\"/);
  assert.match(endpoint, /suggested_qty/);
  assert.match(endpoint, /stock_position<=product\.min_stock/);
});

test("purchase order, receive and cancel routes are tenant-scoped through service RPC arguments and role guarded", async () => {
  const source = await read("apps/api/src/routes/purchases.ts");
  for (const [route, rpc] of [
    ['purchaseRoutes.post("/orders"', "create_purchase_order"],
    ['purchaseRoutes.post("/:id/receive"', "receive_stock_purchase_items"],
    ['purchaseRoutes.patch("/:id/cancel"', "cancel_purchase_order"]
  ]) {
    const section = source.slice(source.indexOf(route));
    assert.match(section, /if \(!allowed\(user\.role\)\)/);
    assert.ok(section.includes('p_tenant_id: user.tenant_id'));
    assert.ok(section.includes(rpc));
  }
  assert.match(source, /status,expected_date,received_at,updated_at/);
  assert.match(source, /qty_base,qty_received_base/);
  assert.match(source, /purchaseBusinessError\(error\.message,\s*"Penerimaan barang gagal diproses\."\)/);
});

test("UI exposes restock settings, one-click prefilled PO, direct purchase and staged receiving progress", async () => {
  const warehouse = await read("apps/web/src/components/WarehouseView.tsx");
  const operations = await read("apps/web/src/components/WarehouseOperationsView.tsx");
  const purchase = await read("apps/web/src/components/PurchaseView.tsx");
  const trace = await read("apps/web/src/components/warehouse/ProductTraceabilityModal.tsx");
  assert.match(warehouse, /<ProductTraceabilityModal/);
  assert.match(trace, /HPP dan harga modal tidak ditampilkan/);
  assert.match(warehouse, /open=\{role === "OWNER" && Boolean\(costProduct\)\}/);
  assert.match(warehouse, /headers:\{\"Idempotency-Key\":costKey\}/);
  assert.match(warehouse, /toast\(\{title:"Koreksi HPP berhasil"/);
  assert.match(warehouse, /role="alert"/);
  assert.match(warehouse, /aria-live="polite"/);
  assert.match(purchase, /toast\(\{title:mode==="po"\?"Pesanan pembelian tersimpan":"Pembelian tersimpan"/);
  assert.match(purchase, /toast\(\{title:"Penerimaan barang berhasil"/);
  assert.match(purchase, /toast\(\{title:"Pemasok ditambahkan"/);
  const main = await read("apps/web/src/main.tsx");
  const toastProvider = await read("apps/web/src/components/ToastProvider.tsx");
  assert.match(main, /<ToastProvider>/);
  assert.match(toastProvider, /export function useToast\(/);
  assert.match(warehouse, /toast\(\{title:editing\?"Produk diperbarui":"Produk ditambahkan"/);
  assert.match(warehouse, /toast\(\{title:"Stok masuk berhasil"/);
  assert.match(warehouse, /toast\(\{title:"Transfer stok berhasil"/);
  assert.match(warehouse, /toast\(\{title:"Katalog PDF siap"/);
  assert.match(warehouse, /toast\(\{title:"Katalog PDF gagal"/);
  assert.match(warehouse, /toast\(\{title:"Koreksi HPP gagal"/);
  assert.match(warehouse, /min_stock/);
  assert.match(warehouse, /reorder_qty/);
  assert.match(operations, /Perlu Restock/);
  assert.match(operations, /Buat PO/);
  assert.match(operations, /prefill=\{purchasePrefill\}/);
  assert.match(purchase, /Terima Langsung/);
  assert.match(purchase, /Buat Pesanan \(PO\)/);
  assert.match(purchase, /qty_received_base/);
  assert.match(purchase, /Terima Barang/);
  assert.match(purchase, /Batalkan/);
});
