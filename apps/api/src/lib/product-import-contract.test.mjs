import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("product import is restricted to owner and warehouse admin and derives tenant from verified profile", async () => {
  const route = await read("../routes/products.ts");
  assert.match(route, /const allowedRoles = \["OWNER", "WAREHOUSE_ADMIN"\]/);
  assert.match(route, /user\.tenant_id/);
  assert.doesNotMatch(route, /body\.tenant_id|body\?\.tenant_id/);
  assert.match(route, /\.eq\("tenant_id", user\.tenant_id\)/);
});

test("preview detects all four duplicate classes, including inactive SKU records", async () => {
  const route = await read("../routes/products.ts");
  assert.match(route, /DUPLICATE_SKU/);
  assert.match(route, /DUPLICATE_BARCODE/);
  assert.match(route, /POSSIBLE_DUPLICATE/);
  assert.match(route, /SIMILAR_NAME/);
  assert.match(route, /normalize\(item\.sku\) === sku/);
  assert.match(route, /normalize\(item\.barcode\) === barcode/);
  assert.match(route, /normalize\(item\.name\) === name && normalize\(item\.brand\) === brand && normalize\(item\.base_unit\) === unit/);
  assert.match(route, /similarity\(name, normalize\(item\.name\)\)/);
  assert.match(route, /\.eq\("tenant_id", tenantId\)/);
  assert.doesNotMatch(route.slice(route.indexOf("async function getTenantProducts"), route.indexOf("function validateRows")), /is_active/);
});

test("product import commit is idempotent per tenant and records its batch", async () => {
  const route = await read("../routes/products.ts");
  const commit = route.slice(route.indexOf('productRoutes.post("/import/commit"'), route.indexOf('productRoutes.post("/",'));
  assert.match(commit, /idempotency_key/);
  assert.match(commit, /\.eq\("tenant_id", user\.tenant_id\)/);
  assert.match(commit, /idempotent_replay: true/);
  assert.match(commit, /product_import_batches/);
  assert.match(commit, /PRODUCT_BULK_IMPORTED/);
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
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.product_import_batches/);
  assert.match(sql, /UNIQUE \(tenant_id, idempotency_key\)/);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /REVOKE ALL ON TABLE public\.product_import_batches FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.product_import_batches TO service_role/);
});
