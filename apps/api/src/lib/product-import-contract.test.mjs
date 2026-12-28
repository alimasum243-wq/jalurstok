import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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
const readSuperadmin = async () => {
  const [root, monitoring, tenants, billing, operations, shared] = await Promise.all([
    read("apps/api/src/routes/superadmin.ts"),
    read("apps/api/src/routes/superadmin/monitoring.ts"),
    read("apps/api/src/routes/superadmin/tenants.ts"),
    read("apps/api/src/routes/superadmin/billing.ts"),
    read("apps/api/src/routes/superadmin/operations.ts"),
    read("apps/api/src/routes/superadmin/shared.ts")
  ]);
  return [root, monitoring, tenants, billing, operations, shared].join("\n");
};


test("product import migration is tenant-scoped, idempotent, and does not touch stock tables", async () => {
  const sql = await read("supabase/migrations/20261218193000_product_excel_import_batch_1.sql");
  assert.match(sql, /ALTER TABLE public\.products[\s\S]*?ADD COLUMN IF NOT EXISTS brand TEXT/);
  assert.match(sql, /UNIQUE \(tenant_id, idempotency_key\)/);
  assert.match(sql, /products_tenant_sku_case_insensitive_uidx/);
  assert.match(sql, /HAVING pg_catalog\.count\(\*\) > 1[\s\S]*?RAISE EXCEPTION/);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /REVOKE ALL ON TABLE public\.product_import_batches FROM PUBLIC, anon, authenticated/);
  assert.doesNotMatch(sql, /GRANT [^;]* TO authenticated/);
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
  const [source, helpers] = await Promise.all([
    read("apps/api/src/routes/products.ts"),
    read("apps/api/src/lib/product-import-helpers.ts")
  ]);
  assert.match(source, /productRoutes\.post\("\/import\/preview"/);
  assert.match(source, /productRoutes\.post\("\/import\/commit"/);
  assert.match(source, /\["OWNER", "WAREHOUSE_ADMIN"\]\.includes\(user\.role\)/);
  assert.match(helpers, /\.eq\("tenant_id", tenantId\)/);
  assert.match(source, /p_tenant_id: user\.tenant_id/);
  assert.match(source, /p_user_id: user\.id/);
  assert.match(source, /p_location_id: parsed\.data\.location_id/);
  assert.match(source, /initial_stock: row\.status === "NEW" && row\.action === "INSERT"/);
  assert.match(source, /brand: z\.preprocess/);
  assert.match(source, /is_active/);
  assert.match(source, /const seenSku = new Map<string, number>\(\)/);
  assert.match(source, /const seenBarcode = new Map<string, number>\(\)/);
  assert.match(source, /duplicateOfSku \|\| duplicateOfBarcode/);
  assert.match(source, /aktif: active/);
  assert.ok(source.includes("^\\d{1,3}(?:\\.\\d{3})+$"));
  assert.doesNotMatch(source, /active === "NO" \|\| active === "FALSE"/);
});

test("product import UI is CSV/paste only without ExcelJS and keeps manual product entry", async () => {
  const [modal, warehouse] = await Promise.all([
    read("apps/web/src/components/ProductImportModal.tsx"),
    read("apps/web/src/components/WarehouseView.tsx")
  ]);
  const webPackage = JSON.parse(await read("apps/web/package.json"));
  assert.equal(webPackage.dependencies?.exceljs, undefined);
  assert.equal(webPackage.devDependencies?.exceljs, undefined);
  assert.doesNotMatch(modal, /exceljs|ExcelJS|addWorksheet|parseWorkbook/i);
  assert.doesNotMatch(modal, /accept="[^"]*\.xlsx/);
  assert.doesNotMatch(modal, /esm\.sh|vite-ignore/);
  assert.match(modal, /function downloadCsvTemplate\(\)/);
  assert.match(modal, /async function parseCsvFile\(file:File\)/);
  assert.match(modal, /Tempel dari Excel \/ Google Sheets/);
  assert.match(modal, /handlePasteImport/);
  assert.match(modal, /accept="\.csv,text\/csv"/);
  assert.match(modal, /initial_stock: row\.status === "NEW" \? \(parsedRows\.initialStocks\[index\] \?\? 0\) : 0/);
  assert.match(modal, /Lokasi Stok Awal untuk produk baru/);
  assert.match(modal, /Stok awal opsional hanya diproses untuk baris produk baru/);
  for (const column of ["sku", "barcode", "nama_produk", "merek", "satuan_dasar", "satuan_beli", "isi_per_satuan_beli", "harga_modal", "harga_ecer", "harga_grosir", "min_qty_grosir", "aktif"]) {
    assert.ok(modal.includes(column), "missing template column " + column);
  }
  assert.match(modal, /Stok awal opsional hanya diproses untuk baris produk baru/i);
  assert.match(warehouse, /Tambah Produk/);
  assert.match(warehouse, /Import Excel/);
  assert.match(warehouse, /saveProduct/);
  assert.match(warehouse, /ProductImportModal/);
  assert.match(warehouse, /q="\+encodeURIComponent\(productQuery\.trim\(\)\)/);
  assert.match(warehouse, /searchMountedRef/);
  assert.match(warehouse, /setTimeout\(\(\)=>\{void load\(\);\},250\)/);
  assert.doesNotMatch(warehouse, /lg:grid-cols-2/);
  assert.match(warehouse, /productFormOpen/);
});

test("product update validates wholesale pairs and handles duplicate SKU conflicts", async () => {
  const source = await read("apps/api/src/routes/products.ts");
  assert.match(source, /productPatchFields = Object.fromEntries\(Object.entries\(productFields\).filter\(\(\[key\]\) => key !== "cost_price"\)\)/);
  assert.match(source, /HPP dikelola otomatis melalui Pembelian atau Stok Masuk/);
  assert.match(source, /requestedCostPrice !== Number\(current\.cost_price\)/);
  assert.match(source, /hasPriceField !== hasMinimumField/);
  assert.match(source, /value => typeof value === "string" && value\.trim\(\) === "" \? null : value/);
  assert.match(source, /error\?\.code === "23505"[\s\S]*?SKU sudah digunakan/);
  assert.match(source, /\.range\(offset, offset \+ pageSize - 1\)/);
});

test("superadmin UUID path parameters are validated before database access", async () => {
  const source = await readSuperadmin();
  assert.equal((source.match(/z\.string\(\)\.uuid\(\)\.safeParse\(c\.req\.param\("id"\)\)/g) ?? []).length, 5);
});

test("warehouse can edit imported inactive products while stock actions only offer active products", async () => {
  const [warehouse, products, pos, inboundForm, transferForm] = await Promise.all([
    read("apps/web/src/components/WarehouseView.tsx"),
    read("apps/api/src/routes/products.ts"),
    readPosView(),
    read("apps/web/src/components/warehouse/InboundStockForm.tsx"),
    read("apps/web/src/components/warehouse/StockTransferForm.tsx")
  ]);
  assert.match(warehouse, /include_inactive=true/);
  assert.match(warehouse, /is_active/);
  for (const form of [inboundForm, transferForm]) assert.match(form, /products\.filter\(product=>product\.is_active!==false\)/);
  assert.match(products, /const includeInactive = canViewAllLocations && c\.req\.query\("include_inactive"\) === "true"/);
  assert.match(pos, /is_active\?:boolean/);
});

test("opening stock import is atomic, tenant-scoped, and protected by batch idempotency", async () => {
  const sql = await read("supabase/migrations/20261219010000_product_import_initial_stock.sql");
  assert.match(sql, /commit_product_import_batch\([\s\S]*?p_location_id UUID/);
  assert.match(sql, /IF v_existing_status = 'COMPLETED' THEN[\s\S]*?RETURN v_existing_summary/);
  assert.match(sql, /UNIQUE \(tenant_id, idempotency_key\)/);
  assert.match(sql, /public\.process_stock_inbound\([\s\S]*?p_tenant_id, p_location_id, v_product_id, v_initial_stock/);
  assert.match(sql, /RETURNING id INTO v_product_id/);
  assert.match(sql, /v_initial_stock > 0 AND \(p_location_id IS NULL OR v_action <> 'INSERT'\)/);
  assert.match(sql, /u\.tenant_id = p_tenant_id[\s\S]*?u\.role IN \('OWNER', 'WAREHOUSE_ADMIN'\)/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.commit_product_import_batch\(UUID, UUID, TEXT, TEXT, JSONB, UUID\)/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.commit_product_import_batch\(UUID, UUID, TEXT, TEXT, JSONB, UUID\)[\s\S]*?TO service_role/);
});

test("empty product PATCH payload is rejected before database access", async () => {
  const source = await read("apps/api/src/routes/products.ts");
  assert.match(source, /Object\.keys\(patch\)\.length === 0 && !hasCostPrice/);
  assert.match(source, /if \(Object\.keys\(patch\)\.length === 0 && !hasCostPrice\) \{[\s\S]*?Data pembaruan tidak valid\.[\s\S]*?\}, 400\)/);
  assert.ok(source.indexOf("Object.keys(patch).length === 0 && !hasCostPrice") < source.indexOf("const admin = createAdminClient(c.env)", source.indexOf('productRoutes.patch("/:id"')));
});

test("warehouse valuation shows non-sales and gated sales totals alongside location details", async () => {
  const source = await read("apps/web/src/components/WarehouseOperationsView.tsx");
  assert.match(source, /valuation\.non_sales_value/);
  assert.match(source, /salesFeaturesEnabled&&<article[\s\S]*?valuation\.sales_value/);
  assert.match(source, /valuation\?\.locations/);
});

test("product import accepts pasted Excel and Google Sheets TSV through the same preview validation", async () => {
  const modal = await read("apps/web/src/components/ProductImportModal.tsx");
  assert.ok(modal.includes("Tempel dari Excel / Google Sheets"));
  assert.ok(modal.includes("handlePasteImport"));
  assert.ok(modal.includes('countDelimiter("\\t")'));
  assert.ok(modal.includes('new File([pasteText], "tempelan-produk.csv"'));
  assert.ok(modal.includes('"/api/products/import/preview"'));
});
