import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");

test("product API projections only request columns present in the production products schema", async () => {
  const [source, columns] = await Promise.all([read("apps/api/src/routes/products.ts"), read("apps/api/src/lib/query-columns.ts")]);

  // public.products has no updated_at column. A PostgREST projection containing
  // it fails for every role before role-specific stock filtering can run.
  assert.doesNotMatch(source, /\.select\("[^"]*\bupdated_at\b/);

  for (const field of [
    "id", "tenant_id", "sku", "barcode", "brand", "name", "base_unit",
    "purchase_unit", "conversion_rate", "cost_price", "retail_price",
    "wholesale_price", "wholesale_min_qty", "min_stock", "reorder_qty",
    "is_active", "created_at"
  ]) {
    assert.ok(source.includes("PRODUCT_SELECT_COLUMNS") && columns.includes(`"${field}"`), "product API projection must preserve " + field);
  }

  assert.match(source, /\.eq\("tenant_id", user\.tenant_id\)/);
  assert.match(source, /const canViewAllLocations = \["OWNER", "WAREHOUSE_ADMIN"\]\.includes\(user\.role\)/);
  assert.match(source, /user\.assigned_location_id/);
});
