import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const readPosView=async()=>(await Promise.all(["apps/web/src/components/PosView.tsx","apps/web/src/components/pos/types.ts","apps/web/src/components/pos/QuickCustomerModal.tsx","apps/web/src/components/pos/ThermalReceiptPrint.tsx","apps/web/src/components/pos/QrisFullscreenModal.tsx","apps/web/src/components/pos/ProductCatalogSection.tsx"].map(path=>read(path)))).join("\n");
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

test("core entitlement registry preserves Starter owner essentials and locks solo team activity", async () => {
  const [source, runtime] = await Promise.all([read("apps/api/src/lib/entitlements.ts"), read("apps/api/src/lib/entitlements-core.mjs")]);
  assert.match(source, /export function canAccess/);
  assert.match(runtime, /feature === "owner_expenses"/);
  assert.match(runtime, /feature === "cash_reconciliation"/);
  assert.match(runtime, /feature === "team_activities"/);
  assert.match(runtime, /plan\?\.allow_stock_transfer === true && plan\.max_staff !== 0/);
  const { canAccess } = await import("./entitlements-core.mjs");
  const starterSolo = { allow_stock_transfer: false, max_staff: 0 };
  assert.equal(canAccess(starterSolo, "OWNER", "owner_expenses"), true);
  assert.equal(canAccess(starterSolo, "OWNER", "cash_reconciliation"), true);
  assert.equal(canAccess(starterSolo, "CASHIER", "cash_reconciliation"), true);
  assert.equal(canAccess(starterSolo, "OWNER", "team_activities"), false);
});

test("sparepart migration is idempotent, bounded, and API avoids wildcard selects", async () => {
  const migration = await read("supabase/migrations/20261223100000_sparepart_fields_and_shelf.sql");
  for (const column of ["oem_code", "compatible_models", "shelf_code"]) {
    assert.match(migration, new RegExp("ADD COLUMN IF NOT EXISTS " + column));
  }
  assert.match(migration, /char_length\(oem_code\) <= 120/);
  assert.match(migration, /char_length\(compatible_models\) <= 500/);
  assert.match(migration, /char_length\(shelf_code\) <= 120/);
  const api = await Promise.all([
    read("apps/api/src/routes/products.ts"),
    read("apps/api/src/routes/inventory.ts"),
    read("apps/api/src/routes/operations.ts")
  ]);
  for (const source of api) assert.doesNotMatch(source, /\.select\(\s*["']\*["']\s*\)/);
  const inventory = api[1];
  assert.match(inventory, /inventoryRoutes\.patch\("\/shelf"/);
  assert.match(inventory, /\.eq\("tenant_id", user\.tenant_id\)/);
  assert.match(inventory, /\.max\(60\)/);
});

test("every explicit product projection column exists in SQL migrations", async () => {
  const columnsSource = await read("apps/api/src/lib/query-columns.ts");
  const match = columnsSource.match(/PRODUCT_SELECT_COLUMNS\s*=\s*"([^"]+)"/);
  assert.ok(match, "PRODUCT_SELECT_COLUMNS array must be explicit");
  const columns = match[1].split(",");
  const migrationDir = join(root, "supabase/migrations");
  const migrationNames = (await readdir(migrationDir)).filter(name => name.endsWith(".sql"));
  const migrations = (await Promise.all(migrationNames.map(name => readFile(join(migrationDir, name), "utf8")))).join("\n");
  for (const column of columns) {
    assert.match(migrations, new RegExp("\\b" + column + "\\b", "i"), "Missing SQL column: " + column);
  }
});

test("product search and form expose OEM and compatible models, and stock opname has blind count", async () => {
  const [products, warehouse, pos, opname] = await Promise.all([
    read("apps/api/src/routes/products.ts"),
    read("apps/web/src/components/WarehouseView.tsx"),
    readPosView(),
    read("apps/web/src/components/WarehouseOperationsView.tsx")
  ]);
  assert.match(products, /oem_code/);
  assert.match(products, /compatible_models/);
  assert.match(products, /PRODUCT_SELECT_COLUMNS/);
  assert.match(warehouse, /Kode OEM \/ Persamaan/);
  assert.match(warehouse, /Cocok untuk Model\/Tipe/);
  assert.match(warehouse, /p\.oem_code/);
  assert.match(pos, /p\.oem_code/);
  assert.match(opname, /Mode Hitung Buta \(Blind Count\)/);
  assert.match(opname, /blindCount\s*\?\s*"Disembunyikan"/);
  assert.match(opname, /\/api\/inventory\/shelf/);
});
