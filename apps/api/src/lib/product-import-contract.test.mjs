import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { detectProductDuplicate } from "./product-import.mjs";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("product import is restricted to owner and warehouse admin and derives tenant from verified profile", async () => {
  const route = await read("../routes/products.ts");
  assert.match(route, /const allowedRoles = \["OWNER", "WAREHOUSE_ADMIN"\]/);
  assert.match(route, /allowedRoles\.includes\(user\.role\)/);
  assert.match(route, /user\.tenant_id/);
  assert.doesNotMatch(route, /body\.tenant_id|body\?\.tenant_id/);
  assert.match(route, /\.eq\("tenant_id", user\.tenant_id\)/);
});

test("preview delegates all four duplicate classes to the normalized product matcher and includes inactive records", async () => {
  const route = await read("../routes/products.ts");
  const helper = await read("./product-import.mjs");
  for (const status of ["DUPLICATE_SKU", "DUPLICATE_BARCODE", "POSSIBLE_DUPLICATE", "SIMILAR_NAME"]) assert.ok(helper.includes(status));
  assert.match(helper, /normalizeProductText\(item\.sku\) === sku/);
  assert.match(helper, /normalizeProductText\(item\.barcode\) === barcode/);
  assert.match(helper, /normalizeProductText\(item\.name\) === name && normalizeProductText\(item\.brand\) === brand && normalizeProductText\(item\.base_unit\) === unit/);
  assert.match(helper, /productNameSimilarity\(name, item\.name\)/);
  assert.match(route, /getTenantProducts\(admin, user\.tenant_id\)/);
  assert.match(route, /\.eq\("tenant_id", tenantId\)/);
  const productScan = route.slice(route.indexOf("async function getTenantProducts"), route.indexOf("function validateRows"));
  assert.ok(!productScan.includes('.eq("is_active", true)'));
});

test("product import commit is idempotent per tenant and records its batch", async () => {
  const route = await read("../routes/products.ts");
  const commit = route.slice(route.indexOf('productRoutes.post("/import/commit"'), route.indexOf('productRoutes.post("/",'));
  assert.match(commit, /idempotency_key/);
  assert.match(commit, /\.eq\("tenant_id", user\.tenant_id\)/);
  assert.match(commit, /idempotent_replay: true/);
  assert.match(commit, /product_import_batches/);
  assert.match(commit, /ensureProductImportAudit/);
  assert.match(route, /action: "PRODUCT_BULK_IMPORTED"/);
});

test("Batch 1 product import never mutates stock tables or invokes stock RPCs", async () => {
  const route = await read("../routes/products.ts");
  const commit = route.slice(route.indexOf('productRoutes.post("/import/commit"'), route.indexOf('productRoutes.post("/",'));
  assert.doesNotMatch(commit, /location_stocks|stock_ledgers|process_stock_|rpc\(/);
  assert.match(commit, /\.from\("products"\)\.insert/);
});

test("product catalogue supports tenant-scoped search and bounded pagination beyond row 500", async () => {
  const route = await read("../routes/products.ts");
  assert.match(route, /c\.req\.query\("limit"\)/);
  assert.match(route, /c\.req\.query\("offset"\)/);
  assert.match(route, /\.range\(offset, offset \+ limit - 1\)/);
  assert.match(route, /c\.req\.query\("q"\)/);
  assert.match(route, /\.eq\("tenant_id", user\.tenant_id\)/);
});

test("product import migration protects batch table and preserves nullable brand", async () => {
  const sql = await read("../../../../supabase/migrations/20261218020000_product_excel_import.sql");
  assert.match(sql, /ADD COLUMN IF NOT EXISTS brand VARCHAR\(80\)/);
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS products_tenant_sku_case_insensitive_uidx/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.product_import_batches/);
  assert.match(sql, /UNIQUE \(tenant_id, idempotency_key\)/);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /REVOKE ALL ON TABLE public\.product_import_batches FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.product_import_batches TO service_role/);
});

test("unit: case-insensitive SKU collision includes inactive products", () => {
  const existing = [{ id:"p1", sku:"abc-001", barcode:null, name:"Oli Mesin", brand:"A", base_unit:"PCS", is_active:false }];
  const result = detectProductDuplicate({ sku:"ABC-001", name:"Produk Baru", brand:null, base_unit:"PCS" }, existing);
  assert.equal(result.status, "DUPLICATE_SKU");
  assert.equal(result.product.id, "p1");
});

test("unit: barcode collision is case-insensitive", () => {
  const existing = [{ id:"p2", sku:"SKU-2", barcode:"8991234567890", name:"Produk Lama", brand:null, base_unit:"PCS", is_active:true }];
  const result = detectProductDuplicate({ sku:"SKU-NEW", barcode:"8991234567890", name:"Produk Baru", brand:null, base_unit:"PCS" }, existing);
  assert.equal(result.status, "DUPLICATE_BARCODE");
  assert.equal(result.product.id, "p2");
});

test("unit: exact normalized name, brand and unit requires review", () => {
  const existing = [{ id:"p3", sku:"SKU-3", barcode:null, name:"Filter Oli / Mesin", brand:"Merek A", base_unit:"PCS", is_active:true }];
  const result = detectProductDuplicate({ sku:"SKU-NEW", name:"Filter Oli Mesin", brand:"MEREK A", base_unit:"pcs" }, existing);
  assert.equal(result.status, "POSSIBLE_DUPLICATE");
});

test("unit: high-similarity product names are flagged for review", () => {
  const existing = [{ id:"p4", sku:"SKU-4", barcode:null, name:"Mobil Super 2000 10W-40", brand:"Mobil", base_unit:"PCS", is_active:true }];
  const result = detectProductDuplicate({ sku:"SKU-NEW", name:"Mobil Super 2000 10W-4O", brand:"Mobil", base_unit:"PCS" }, existing);
  assert.equal(result.status, "SIMILAR_NAME");
});

test("unit: different product remains ready for import", () => {
  const existing = [{ id:"p5", sku:"SKU-5", barcode:null, name:"Oli Mesin", brand:"A", base_unit:"PCS", is_active:true }];
  const result = detectProductDuplicate({ sku:"SKU-NEW", name:"Kampas Rem Depan", brand:"B", base_unit:"SET" }, existing);
  assert.equal(result.status, "READY");
});
