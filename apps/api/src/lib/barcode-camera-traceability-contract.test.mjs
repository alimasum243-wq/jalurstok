import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");

test("camera scanner is bundled statically and mounted in POS and warehouse flows", async () => {
  const scanner = await read("apps/web/src/components/BarcodeScanner.tsx");
  assert.doesNotMatch(scanner, /import\s*\(/);
  assert.ok(scanner.includes("decodeFallback"));
  assert.ok(scanner.includes("BarcodeDetector"));
  assert.ok(scanner.includes("navigator.vibrate?.(40)"));
  for (const path of [
    "apps/web/src/components/PosView.tsx",
    "apps/web/src/components/WarehouseView.tsx",
    "apps/web/src/components/PurchaseView.tsx",
    "apps/web/src/components/WarehouseOperationsView.tsx"
  ]) {
    const source = await read(path);
    assert.ok(source.includes('import BarcodeScanner from "./BarcodeScanner"'), path);
    assert.ok(source.includes("<BarcodeScanner"), path);
  }
  const warehouse = await read("apps/web/src/components/WarehouseView.tsx");
  const purchase = await read("apps/web/src/components/PurchaseView.tsx");
  const operations = await read("apps/web/src/components/WarehouseOperationsView.tsx");
  assert.ok(warehouse.includes('scannerPurpose==="inbound"'));
  assert.ok(warehouse.includes('setScannerPurpose("transfer")'));
  assert.ok(purchase.includes("Scan Kamera HP"));
  assert.ok(operations.includes("Scan Kamera HP"));
});

test("POS exact barcode scans add one active product directly and respect stock", async () => {
  const source = await read("apps/web/src/components/PosView.tsx");
  assert.ok(source.includes("Scan Langsung Tambah (+1 ke keranjang)"));
  assert.ok(source.includes("product.is_active !== false"));
  assert.ok(source.includes("product.sku.trim().toLocaleLowerCase"));
  assert.ok(source.includes('(product.barcode ?? "").trim().toLocaleLowerCase'));
  assert.ok(source.includes("product.stock_qty !== null && product.stock_qty <= inCart"));
  assert.ok(source.includes("add(product)"));
  assert.ok(source.includes("matches.length !== 1"));
});

test("stock ledger traceability is tenant-scoped, role-restricted and bounded", async () => {
  const source = await read("apps/api/src/routes/inventory.ts");
  const endpoint = source.slice(source.indexOf('inventoryRoutes.get("/ledgers"'));
  assert.ok(source.includes('const allowed = (role:string) => ["OWNER","WAREHOUSE_ADMIN"].includes(role)'));
  assert.ok(endpoint.includes("if(!allowed(user.role))"));
  assert.ok(endpoint.includes('.eq("tenant_id",user.tenant_id)'));
  assert.ok(endpoint.includes(".limit(500)"));
  for (const parameter of ["product_id", "location_id", "from", "to"]) assert.ok(endpoint.includes('c.req.query("' + parameter + '")'));
  assert.ok(endpoint.includes('select("id,sku,name")'));
  assert.ok(endpoint.includes('select("id,name,type")'));
  assert.ok(endpoint.includes('select("id,name")'));
  for (const field of ["reference_type", "reference_id", "qty_change", "balance_after", "created_at"]) assert.ok(endpoint.includes(field));
  assert.equal(endpoint.includes("cost_price"), false);
  const datePatternMatch = endpoint.match(/const datePattern=(\/.*\/);/);
  assert.ok(datePatternMatch, "GET /ledgers must declare a date validation regex");
  const datePatternLiteral = datePatternMatch[1];
  const datePatternSlash = datePatternLiteral.lastIndexOf("/");
  const datePattern = new RegExp(datePatternLiteral.slice(1, datePatternSlash), datePatternLiteral.slice(datePatternSlash + 1));
  assert.equal(datePattern.test("2026-12-20"), true);
  assert.equal(datePattern.test("2026-12-ab"), false);
});

test("Lacak Produk renders stock ledger timeline with filters and CSV export", async () => {
  const source = await read("apps/web/src/components/WarehouseView.tsx");
  const trace = await read("apps/web/src/components/warehouse/ProductTraceabilityModal.tsx");
  assert.match(source, /<ProductTraceabilityModal/);
  for (const value of ["Lacak", "Riwayat Pergerakan Produk", "/api/inventory/ledgers?", "traceLedgers.map", "traceLocation", "traceFrom", "traceTo", "exportCsv", "HPP dan harga modal tidak ditampilkan"]) assert.ok(trace.includes(value), value);
  assert.doesNotMatch(trace, /cost_price|unit_cost|new_cost/i, "traceability modal must not expose product cost fields");
  assert.match(source, /open=\{role === "OWNER" && Boolean\(costProduct\)\}/, "cost correction remains OWNER-only");
  assert.match(source, /headers:\{\"Idempotency-Key\":costKey\}/, "cost correction keeps its idempotency key");
});
