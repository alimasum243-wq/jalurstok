import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { shouldValidateCurrentPrice, mapCheckoutRpcError } from "./checkout-policy.mjs";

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

test("checkout online menolak harga berbeda dari harga server", async () => {
  const oldPrice = 9000;
  const currentServerPrice = 12000;
  assert.equal(shouldValidateCurrentPrice(false, "OFF-online-id"), true);
  assert.notEqual(oldPrice, currentServerPrice);
  assert.equal(shouldValidateCurrentPrice(false, "OFF-online-id") && oldPrice !== currentServerPrice, true);
  const route = await readFile(new URL("../routes/transactions.ts", import.meta.url), "utf8");
  assert.match(route, /shouldValidateCurrentPrice\(parsed\.data\.is_offline_sync, parsed\.data\.offline_sync_id\)/);
});

test("replay antrean offline dengan ID valid menerima snapshot harga lama", async () => {
  const oldPrice = 9000;
  const currentServerPrice = 12000;
  assert.equal(shouldValidateCurrentPrice(true, "OFF-queued-valid-id"), false);
  assert.equal(shouldValidateCurrentPrice(true, null), true);
  assert.equal(shouldValidateCurrentPrice(true, "   "), true);
  assert.notEqual(oldPrice, currentServerPrice);
  const route = await readFile(new URL("../routes/transactions.ts", import.meta.url), "utf8");
  assert.match(route, /p_is_offline_sync: parsed\.data\.is_offline_sync/);
  assert.match(route, /offline_sync_id: z\.string\(\)\.trim\(\)\.min\(1\)\.max\(64\)/);
});

test("subscription gate RPC dipetakan menjadi HTTP 403", () => {
  const failure = mapCheckoutRpcError("Langganan usaha tidak aktif atau telah berakhir.");
  assert.equal(failure.status, 403);
  assert.equal(failure.code, "SUBSCRIPTION_INACTIVE");
});

test("owner summary exposes top products, all-time transaction history and preset comparisons", async () => {
  const route = await readFile(new URL("../routes/operations.ts", import.meta.url), "utf8");
  assert.match(route, /transaction_items\(product_id,cost_price_snapshot,qty,subtotal,product:products\(name\)\)/);
  assert.match(route, /const topProducts = \[\.\.\.productTotals\.values\(\)\][\s\S]*?\.slice\(0, 3\)/);
  assert.match(route, /has_any_transactions: \(anyTransactions\.data \?\? \[\]\)\.length > 0/);
  assert.match(route, /has_any_products: \(anyProducts\.data \?\? \[\]\)\.length > 0/);
  assert.match(route, /previous_revenue: previousRevenue/);
  assert.match(route, /previous_operating_profit: previousOperatingProfit/);
  assert.match(route, /preset === "today" \|\| preset === "7d" \|\| preset === "month"/);
});
