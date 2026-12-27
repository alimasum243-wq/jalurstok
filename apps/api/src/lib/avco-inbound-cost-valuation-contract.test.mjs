import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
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

test("inbound accepts optional two-decimal unit cost and forwards the eight-argument RPC value", async () => {
  const source = await read("apps/api/src/routes/inventory.ts");
  assert.match(source, /unit_cost:z\.number\(\)\.finite\(\)\.positive\(\)\.max\(999_999_999_999\.99\)\.refine\(value=>Number\(value\.toFixed\(2\)\)===value[\s\S]*?\.optional\(\)\.nullable\(\)/);
  assert.match(source, /p_unit_cost:p\.data\.unit_cost\?\?null/);
  assert.match(source, /inventoryBusinessError\(error\.message,\s*"Gagal memproses stok masuk\."\)/);
});

test("product PATCH rejects manual HPP changes while POST and import retain initial cost support", async () => {
  const source = await read("apps/api/src/routes/products.ts");
  assert.match(source, /productPatchFields = Object\.fromEntries\(Object\.entries\(productFields\)\.filter\(\(\[key\]\) => key !== "cost_price"\)\)/);
  assert.match(source, /\.eq\("id", c\.req\.param\("id"\)\)\s*\.eq\("tenant_id", user\.tenant_id\)\s*\.maybeSingle\(\)/);
  assert.match(source, /Number\(requestedCostPrice\) !== Number\(current\.cost_price\)|requestedCostPrice !== Number\(current\.cost_price\)/);
  assert.match(source, /HPP dikelola otomatis melalui Pembelian atau Stok Masuk/);
  assert.match(source, /\.insert\(\{ \.\.\.parsed\.data, tenant_id: user\.tenant_id \}\)/);
  assert.match(source, /cost_price: row\.harga_modal/);
});

test("valuation endpoint is role guarded, tenant scoped, and removes Sales locations when transfer is disabled", async () => {
  const source = await read("apps/api/src/routes/inventory.ts");
  assert.match(source, /inventoryRoutes\.get\("\/valuation"[\s\S]*?if\(!allowed\(user\.role\)\)[\s\S]*?rpc\("inventory_valuation_summary_v1",\{p_tenant_id:user\.tenant_id\}\)/);
  assert.match(source, /subscription\.plan\?\.allow_stock_transfer!==true[\s\S]*?location\.location_type!=="SALES_AGENT"[\s\S]*?valuation\.sales_value=0[\s\S]*?valuation\.total_value=Number\(valuation\.non_sales_value\?\?0\)/);
  assert.doesNotMatch(source.match(/inventoryRoutes\.get\("\/valuation"[\s\S]*?\n\}\);/)?.[0] ?? "", /c\.req\.query\("tenant_id"\)/);
});

test("WarehouseView sends optional inbound unit cost and presents edit HPP as read-only", async () => {
  const source = await read("apps/web/src/components/WarehouseView.tsx");
  const inboundForm = await read("apps/web/src/components/warehouse/InboundStockForm.tsx");
  assert.match(source, /unit_cost:inUnitCost\.trim\(\)===""\?undefined:Number\(inUnitCost\)/);
  assert.match(inboundForm, /Harga Beli \/ HPP per satuan input \(Rp\) · Opsional/);
  assert.match(inboundForm, /step="0\.01"\s+min="0\.01"/);
  assert.match(inboundForm, /HPP rata-rata \(AVCO\) diperbarui otomatis/);
  assert.match(source, /readOnly=\{k==="cost_price"&&Boolean\(editing\)\}/);
  assert.match(source, /HPP berubah otomatis melalui Pembelian atau Stok Masuk/);
});

test("WarehouseOperationsView uses server valuation and isolates valuation failures from stock loading", async () => {
  const source = await read("apps/web/src/components/WarehouseOperationsView.tsx");
  assert.match(source, /apiFetch<Api<Valuation>>\("\/api\/inventory\/valuation"\)/);
  assert.match(source, /async function loadValuation\(\)[\s\S]*?catch\(e\)\{setValuation\(null\);setValuationError/);
  assert.match(source, /async function load\(\)\{(?:setDataLoading\(true\);)?void loadValuation\(\);/);
  assert.match(source, /valuation\?\.locations\?\?\[\]/);
  assert.doesNotMatch(source, /balances\.reduce\(\(sum,row\)=>sum\+Number\(row\.quantity\)\*Number\(row\.product\.cost_price/);
});
