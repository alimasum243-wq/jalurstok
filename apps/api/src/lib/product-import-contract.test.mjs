import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const root = new URL("../../../../", import.meta.url).pathname;
const read = path => readFile(join(root, path), "utf8");

test("product import migration is tenant-scoped, idempotent, and does not touch stock tables", async () => {
  const sql = await read("supabase/migrations/20261218193000_product_excel_import_batch_1.sql");
  assert.match(sql, /ALTER TABLE public\.products[\s\S]*?ADD COLUMN IF NOT EXISTS brand TEXT/);
  assert.match(sql, /UNIQUE \(tenant_id, idempotency_key\)/);
  assert.match(sql, /products_tenant_sku_case_insensitive_uidx/);
  assert.match(sql, /HAVING pg_catalog\.count\(\*\) > 1[\s\S]*?RAISE EXCEPTION/);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /FOR SELECT TO authenticated[\s\S]*?current_user_tenant_id\(\)/);
  assert.match(sql, /GRANT SELECT ON TABLE public\.product_import_batches TO authenticated/);
  assert.match(sql, /REVOKE INSERT, UPDATE, DELETE, TRUNCATE[\s\S]*?FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.product_import_batches TO service_role/);
  assert.match(sql, /pg_advisory_xact_lock/);
  assert.match(sql, /IF v_existing_status = 'COMPLETED' THEN[\s\S]*?RETURN v_existing_summary/);
  assert.match(sql, /PRODUCT_BULK_IMPORT/);
  assert.doesNotMatch(sql, /location_stocks|stock_ledgers/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.commit_product_import_batch[\s\S]*?FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.commit_product_import_batch[\s\S]*?TO service_role/);
});

test("product import endpoints enforce owner and warehouse-admin roles and tenant scope", async () => {
  const source = await read("apps/api/src/routes/products.ts");
  assert.match(source, /productRoutes\.post\("\/import\/preview"/);
  assert.match(source, /productRoutes\.post\("\/import\/commit"/);
  assert.match(source, /\["OWNER", "WAREHOUSE_ADMIN"\]\.includes\(user\.role\)/);
  assert.match(source, /\.eq\("tenant_id", tenantId\)/);
  assert.match(source, /p_tenant_id: user\.tenant_id/);
  assert.match(source, /p_user_id: user\.id/);
  assert.match(source, /brand: z\.string\(\)\.trim\(\)\.max\(100\)/);
  assert.match(source, /is_active/);
  assert.match(source, /const seenSku = new Map<string, number>\(\)/);
  assert.match(source, /const seenBarcode = new Map<string, number>\(\)/);
  assert.match(source, /duplicateOfSku \|\| duplicateOfBarcode/);
  assert.match(source, /aktif: active/);
  assert.ok(source.includes(String.raw`^\\d{1,3}(?:\\.\\d{3})+import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const root = new URL("../../../../", import.meta.url).pathname;
const read = path => readFile(join(root, path), "utf8");

test("product import migration is tenant-scoped, idempotent, and does not touch stock tables", async () => {
  const sql = await read("supabase/migrations/20261218193000_product_excel_import_batch_1.sql");
  assert.match(sql, /ALTER TABLE public\.products[\s\S]*?ADD COLUMN IF NOT EXISTS brand TEXT/);
  assert.match(sql, /UNIQUE \(tenant_id, idempotency_key\)/);
  assert.match(sql, /products_tenant_sku_case_insensitive_uidx/);
  assert.match(sql, /HAVING pg_catalog\.count\(\*\) > 1[\s\S]*?RAISE EXCEPTION/);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /FOR SELECT TO authenticated[\s\S]*?current_user_tenant_id\(\)/);
  assert.match(sql, /GRANT SELECT ON TABLE public\.product_import_batches TO authenticated/);
  assert.match(sql, /REVOKE INSERT, UPDATE, DELETE, TRUNCATE[\s\S]*?FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.product_import_batches TO service_role/);
  assert.match(sql, /pg_advisory_xact_lock/);
  assert.match(sql, /IF v_existing_status = 'COMPLETED' THEN[\s\S]*?RETURN v_existing_summary/);
  assert.match(sql, /PRODUCT_BULK_IMPORT/);
  assert.doesNotMatch(sql, /location_stocks|stock_ledgers/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.commit_product_import_batch[\s\S]*?FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.commit_product_import_batch[\s\S]*?TO service_role/);
});

test("product import endpoints enforce owner and warehouse-admin roles and tenant scope", async () => {
  const source = await read("apps/api/src/routes/products.ts");
  assert.match(source, /productRoutes\.post\("\/import\/preview"/);
  assert.match(source, /productRoutes\.post\("\/import\/commit"/);
  assert.match(source, /\["OWNER", "WAREHOUSE_ADMIN"\]\.includes\(user\.role\)/);
  assert.match(source, /\.eq\("tenant_id", tenantId\)/);
  assert.match(source, /p_tenant_id: user\.tenant_id/);
  assert.match(source, /p_user_id: user\.id/);
  assert.match(source, /brand: z\.string\(\)\.trim\(\)\.max\(100\)/);
  assert.match(source, /is_active/);
  assert.match(source, /const seenSku = new Map<string, number>\(\)/);
  assert.match(source, /const seenBarcode = new Map<string, number>\(\)/);
  assert.match(source, /duplicateOfSku \|\| duplicateOfBarcode/);
  assert.match(source, /aktif: active/);
));
  assert.doesNotMatch(source, /active === "NO" \|\| active === "FALSE"/);
});

test("product import UI uses a pinned ExcelJS browser module and keeps manual product entry", async () => {
  const [modal, warehouse] = await Promise.all([
    read("apps/web/src/components/ProductImportModal.tsx"),
    read("apps/web/src/components/WarehouseView.tsx")
  ]);
  assert.match(modal, /exceljs@4\.4\.0/);
  assert.match(modal, /addWorksheet\("Produk"\)/);
  assert.match(modal, /addWorksheet\("Panduan"\)/);
  for (const column of ["sku", "barcode", "nama_produk", "merek", "satuan_dasar", "satuan_beli", "isi_per_satuan_beli", "harga_modal", "harga_ecer", "harga_grosir", "min_qty_grosir", "aktif"]) {
    assert.ok(modal.includes(column), "missing template column " + column);
  }
  assert.match(modal, /tidak menambah atau mengubah stok/i);
  assert.match(warehouse, /Tambah Produk/);
  assert.match(warehouse, /Import Excel/);
  assert.match(warehouse, /saveProduct/);
  assert.match(warehouse, /ProductImportModal/);
  assert.match(warehouse, /q="\+encodeURIComponent\(productQuery\.trim\(\)\)/);
  assert.match(warehouse, /window\.setTimeout\(\(\)=>\{void load\(\);\},250\)/);
});

test("warehouse can edit imported inactive products while stock actions only offer active products", async () => {
  const [warehouse, products, pos] = await Promise.all([
    read("apps/web/src/components/WarehouseView.tsx"),
    read("apps/api/src/routes/products.ts"),
    read("apps/web/src/components/PosView.tsx")
  ]);
  assert.match(warehouse, /include_inactive=true/);
  assert.match(warehouse, /is_active/);
  assert.match(warehouse, /products\.filter\(product=>product\.is_active!==false\)/);
  assert.match(products, /const includeInactive = canViewAllLocations && c\.req\.query\("include_inactive"\) === "true"/);
  assert.match(pos, /is_active\?:boolean/);
});
