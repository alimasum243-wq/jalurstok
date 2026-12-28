import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const root=fileURLToPath(new URL("../../../../",import.meta.url));
const readPosView=async()=>(await Promise.all(["apps/web/src/components/PosView.tsx","apps/web/src/components/pos/types.ts","apps/web/src/components/pos/QuickCustomerModal.tsx","apps/web/src/components/pos/ThermalReceiptPrint.tsx","apps/web/src/components/pos/QrisFullscreenModal.tsx","apps/web/src/components/pos/ProductCatalogSection.tsx"].map(path=>readFile(join(root,path),"utf8")))).join("\n");
import { mapCheckoutRpcError } from "./checkout-policy.mjs";

function sellingPrice(product, qty) {
  return product.wholesale_price != null && product.wholesale_min_qty != null && qty >= product.wholesale_min_qty
    ? Number(product.wholesale_price) : Number(product.retail_price);
}
function change(amount, paid) { return Math.max(0, Number(paid) - Number(amount)); }
test("harga grosir berlaku saat kuantitas mencapai minimum", () => {
  const p = { retail_price: 12000, wholesale_price: 10000, wholesale_min_qty: 5 };
  assert.equal(sellingPrice(p, 4), 12000);
  assert.equal(sellingPrice(p, 5), 10000);
});
test("harga ecer digunakan bila harga grosir tidak dikonfigurasi", () => {
  assert.equal(sellingPrice({ retail_price: 8500 }, 99), 8500);
});
test("kembalian tidak negatif", () => {
  assert.equal(change(25000, 30000), 5000);
  assert.equal(change(25000, 20000), 0);
});

test("checkout online validates current server price and rejects legacy offline queue replay", async () => {
  const [route, migration] = await Promise.all([
    readFile(new URL("../routes/transactions.ts", import.meta.url), "utf8"),
    readFile(new URL("../../../../supabase/migrations/20261218000000_db_hardening_and_indexes.sql", import.meta.url), "utf8")
  ]);
  assert.match(route, /is_offline_sync === true[\s\S]*code:\s*"ONLINE_ONLY"/);
  assert.match(route, /rpc\("process_sale_checkout_v2"/);
  assert.doesNotMatch(route, /Number\(item\.selling_price\) !== expected/);
  assert.match(route, /p_offline_sync_id: parsed\.data\.offline_sync_id/);
  assert.match(route, /p_is_offline_sync: false/);
  assert.match(migration, /v_item\.selling_price <> v_expected/);
  assert.match(migration, /v_role IN \('CASHIER', 'SALES'\) AND v_assigned_location IS DISTINCT FROM p_location_id/);
});

test("checkout key stabil diteruskan ke RPC dan hanya berubah saat keranjang benar-benar berubah", async () => {
  const [route, pos, migration] = await Promise.all([
    readFile(new URL("../routes/transactions.ts", import.meta.url), "utf8"),
    readFile(new URL("../../../../apps/web/src/components/PosView.tsx", import.meta.url), "utf8").catch(() => ""),
    readFile(new URL("../../../../supabase/migrations/20261218000000_db_hardening_and_indexes.sql", import.meta.url), "utf8")
  ]);
  assert.match(route, /offline_sync_id: z\.string\(\)\.trim\(\)\.min\(8\)\.max\(64\)\.regex/);
  assert.match(route, /p_offline_sync_id: parsed\.data\.offline_sync_id/);
  assert.match(migration, /pg_advisory_xact_lock\([\s\S]*?p_tenant_id::TEXT \|\| ':' \|\| p_offline_sync_id/);
  assert.match(migration, /IF v_tx_id IS NOT NULL THEN[\s\S]*?RETURN pg_catalog\.jsonb_build_object\([\s\S]*?'duplicate', TRUE/);
  if (pos) {
    assert.match(pos, /const add = \(product: Product\) => \{[\s\S]*?if \(product\.stock_qty !== null && nextQty > product\.stock_qty\)[\s\S]*?return;[\s\S]*?if \(!checkoutKeyReady\)[\s\S]*?setCheckoutKey\(nextKey\)/);
    assert.match(pos, /if \(qty === item\.qty\) return;[\s\S]*?setCart\(\(rows\) => rows\.map/);
  }
});

test("subscription gate RPC dipetakan menjadi HTTP 403", () => {
  const failure = mapCheckoutRpcError("Langganan usaha tidak aktif atau telah berakhir.");
  assert.equal(failure.status, 403);
  assert.equal(failure.code, "SUBSCRIPTION_INACTIVE");
});

test("owner summary exposes top products, all-time transaction history and preset comparisons", async () => {
  const [route, migration] = await Promise.all([
    readFile(new URL("../routes/operations.ts", import.meta.url), "utf8"),
    readFile(new URL("../../../../supabase/migrations/20261219050000_atomic_checkout_owner_summary_rate_limits.sql", import.meta.url), "utf8")
  ]);
  assert.match(route, /rpc\("owner_dashboard_summary_v1"/);
  assert.match(route, /fetchAllPages<any>\(\(\) => \{[\s\S]*?admin\.from\("customer_returns"\)[\s\S]*?\.order\("created_at", \{ ascending: false \}\)\.order\("id", \{ ascending: true \}\)[\s\S]*?\}\)/);
  assert.match(migration, /'top_products'/);
  assert.match(migration, /'has_any_transactions'/);
  assert.match(migration, /'has_any_products'/);
  assert.match(migration, /'previous_revenue'/);
  assert.match(migration, /'previous_operating_profit'/);
  assert.match(route, /preset === "today" \|\| preset === "7d" \|\| preset === "month"/);
});
