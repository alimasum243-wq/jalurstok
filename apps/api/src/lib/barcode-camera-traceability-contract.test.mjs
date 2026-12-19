import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");

test("camera barcode scanner is statically bundled and mounted in POS and core warehouse flows", async () => {
  const scanner = await read("apps/web/src/components/BarcodeScanner.tsx");
  assert.doesNotMatch(scanner, /import\\s*\\(\\s*["'](?:jspdf|jsbarcode|qrcode|@zxing\\/[^"']+)["']\\s*\\)/);
  assert.match(scanner, /decodeFallback/);
  assert.match(scanner, /BarcodeDetector/);
  assert.match(scanner, /navigator\\.vibrate\\?\\.\\(40\\)/);
  for (const path of [
    "apps/web/src/components/PosView.tsx",
    "apps/web/src/components/WarehouseView.tsx",
    "apps/web/src/components/PurchaseView.tsx",
    "apps/web/src/components/WarehouseOperationsView.tsx"
  ]) {
    const source = await read(path);
    assert.match(source, /import BarcodeScanner from ["']\\.\\/BarcodeScanner["']/);
    assert.match(source, /<BarcodeScanner\\b/);
  }
  const warehouse = await read("apps/web/src/components/WarehouseView.tsx");
  const purchase = await read("apps/web/src/components/PurchaseView.tsx");
  const operations = await read("apps/web/src/components/WarehouseOperationsView.tsx");
  assert.match(warehouse, /scannerPurpose==="inbound"/);
  assert.match(warehouse, /scannerPurpose==="transfer"/);
  assert.match(purchase, /Scan Kamera HP/);
  assert.match(operations, /Scan Kamera HP/);
});

test("POS exact barcode scans can add one active product directly while respecting stock", async () => {
  const source = await read("apps/web/src/components/PosView.tsx");
  assert.match(source, /Scan Langsung Tambah \\(+1 ke keranjang\\)/);
  assert.match(source, /product\\.is_active !== false/);
  assert.match(source, /product\\.sku\\.trim\\(\\)\\.toLocaleLowerCase/);
  assert.match(source, /product\\.barcode \\?\\? ""/);
  assert.match(source, /product\\.stock_qty !== null && product\\.stock_qty <= inCart/);
  assert.match(source, /add\\(product\\)/);
  assert.match(source, /matches\\.length !== 1/);
});

test("stock ledger traceability remains tenant-scoped, role-restricted and bounded", async () => {
  const source = await read("apps/api/src/routes/inventory.ts");
  const endpoint = source.slice(source.indexOf('inventoryRoutes.get("/ledgers"'));
  assert.match(source, /const allowed = \\(role:string\\) => \\[["']OWNER["'],["']WAREHOUSE_ADMIN["']\\]\\.includes\\(role\\)/);
  assert.match(endpoint, /if\\(!allowed\\(user\\.role\\)\\)/);
  assert.match(endpoint, /eq\\("tenant_id",user\\.tenant_id\\)/);
  assert.match(endpoint, /limit\\(500\\)/);
  assert.match(endpoint, /c\\.req\\.query\\("product_id"\\)/);
  assert.match(endpoint, /c\\.req\\.query\\("location_id"\\)/);
  assert.match(endpoint, /c\\.req\\.query\\("from"\\)/);
  assert.match(endpoint, /c\\.req\\.query\\("to"\\)/);
  assert.match(endpoint, /select\\("id,sku,name"\\)/);
  assert.match(endpoint, /select\\("id,name,type"\\)/);
  assert.match(endpoint, /select\\("id,name"\\)/);
  assert.match(endpoint, /reference_type/);
  assert.match(endpoint, /reference_id/);
  assert.match(endpoint, /qty_change/);
  assert.match(endpoint, /balance_after/);
  assert.match(endpoint, /created_at/);
  assert.doesNotMatch(endpoint, /cost_price/);
});

test("Lacak Produk renders a stock ledger timeline with location/date filters and CSV export", async () => {
  const source = await read("apps/web/src/components/WarehouseView.tsx");
  assert.match(source, /Lacak/);
  assert.match(source, /Riwayat Pergerakan Produk/);
  assert.match(source, /api\\/inventory\\/ledgers/);
  assert.match(source, /traceLedgers\\.map/);
  assert.match(source, /traceLocation/);
  assert.match(source, /traceFrom/);
  assert.match(source, /traceTo/);
  assert.match(source, /exportCsv/);
  assert.match(source, /HPP dan harga modal tidak ditampilkan/);
});
