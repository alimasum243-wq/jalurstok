import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const STAGING_ORIGIN = "https://jalurstok-api-staging.jalurstok.workers.dev";
const requiredEnv = ["STAGING_OWNER_TOKEN", "STAGING_LOCATION_ID", "STAGING_PRODUCT_ID", "STAGING_SELLING_PRICE", "STAGING_ALLOW_MUTATIONS"];
const missingEnv = requiredEnv.filter(name => !process.env[name]);
if (missingEnv.length) throw new Error("Environment wajib belum diisi: " + missingEnv.join(", "));
if (process.env.STAGING_ALLOW_MUTATIONS !== "YES") throw new Error('E2E dibatalkan: STAGING_ALLOW_MUTATIONS harus persis "YES".');

const token = process.env.STAGING_OWNER_TOKEN;
const locationId = process.env.STAGING_LOCATION_ID;
const productId = process.env.STAGING_PRODUCT_ID;
const sellingPrice = Number(process.env.STAGING_SELLING_PRICE);
assert.ok(Number.isFinite(sellingPrice) && sellingPrice > 0, "STAGING_SELLING_PRICE harus angka positif.");
assert.match(locationId, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, "STAGING_LOCATION_ID harus UUID.");
assert.match(productId, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, "STAGING_PRODUCT_ID harus UUID.");

async function request(path, { method = "GET", body, idempotencyKey, auth = true } = {}) {
  const url = new URL(path, STAGING_ORIGIN);
  if (url.origin !== STAGING_ORIGIN) throw new Error("Permintaan di luar origin Staging ditolak.");
  const headers = { Accept: "application/json" };
  if (auth) headers.Authorization = "Bearer " + token;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const response = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(20000) });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(method + " " + path + " gagal (" + response.status + "): " + (payload?.message ?? "respons bukan JSON"));
  return payload;
}
function summaryValues(payload) {
  const value = payload?.data ?? {};
  const total = Number(value.total ?? 0), count = Number(value.count ?? 0);
  assert.ok(Number.isFinite(total) && Number.isFinite(count), "Ringkasan transaksi tidak valid.");
  return { total, count };
}
function historyRows(payload) {
  assert.ok(Array.isArray(payload?.data), "Riwayat transaksi tidak mengembalikan array.");
  return payload.data;
}

console.log("1/8 Memeriksa endpoint publik Staging...");
const health = await request("/health", { auth: false });
assert.equal(health?.status, "healthy", "Health endpoint Staging tidak sehat.");
const publicPlans = await request("/api/public/plans", { auth: false });
assert.equal(publicPlans?.success, true, "Endpoint paket publik gagal.");

console.log("2/8 Memeriksa autentikasi Owner...");
const me = await request("/api/me");
assert.equal(me?.success, true, "/api/me gagal.");
assert.equal(me?.data?.user?.role, "OWNER", "Token bukan akun OWNER.");

console.log("3/8 Memvalidasi lokasi dan katalog...");
const locations = await request("/api/locations");
assert.ok((locations?.data ?? []).some(item => item.id === locationId && item.is_locked !== true), "Lokasi Staging tidak ditemukan atau sedang dikunci.");
const catalog = await request("/api/products?location_id=" + encodeURIComponent(locationId));
const product = (catalog?.data ?? []).find(item => item.id === productId && item.is_active !== false);
assert.ok(product, "Produk Staging tidak ditemukan atau nonaktif.");
assert.ok(Number(product.stock_qty ?? 0) >= 1, "Stok produk Staging minimal harus satu.");

console.log("4/8 Mengambil baseline ringkasan dan riwayat...");
const baselineSummary = summaryValues(await request("/api/transactions/summary"));
const baselineHistory = historyRows(await request("/api/transactions?limit=100&offset=0"));
const baselineIds = new Set(baselineHistory.map(row => row.id));

console.log("5/8 Membuat checkout tunai Staging...");
const checkoutKey = randomUUID();
const checkout = await request("/api/transactions/checkout", {
  method: "POST", idempotencyKey: checkoutKey,
  body: { location_id: locationId, customer_name: "E2E Staging " + checkoutKey.slice(0, 8), payment_method: "CASH", cash_received: sellingPrice, offline_sync_id: checkoutKey, is_offline_sync: false, items: [{ product_id: productId, qty: 1, selling_price: sellingPrice }] }
});
assert.equal(checkout?.success, true, "Checkout Staging tidak berhasil.");
const checkoutData = checkout.data ?? {};
const responseTransactionId = checkoutData.id ?? checkoutData.transaction_id ?? checkoutData.transaction?.id ?? null;

console.log("6/8 Memeriksa riwayat dan ringkasan setelah checkout...");
const afterCheckoutHistory = historyRows(await request("/api/transactions?limit=100&offset=0"));
const transaction = (responseTransactionId ? afterCheckoutHistory.find(row => row.id === responseTransactionId) : null)
  ?? afterCheckoutHistory.find(row => !baselineIds.has(row.id) && row.payment_method === "CASH");
assert.ok(transaction?.id, "Transaksi checkout tidak ditemukan pada riwayat terbaru.");
assert.equal(transaction.location_id, locationId, "Transaksi tercatat pada lokasi yang salah.");
const afterCheckoutSummary = summaryValues(await request("/api/transactions/summary"));
assert.equal(afterCheckoutSummary.count, baselineSummary.count + 1, "Jumlah transaksi tidak bertambah satu setelah checkout.");
assert.equal(afterCheckoutSummary.total, baselineSummary.total + sellingPrice, "Total omzet tidak bertambah sesuai harga checkout.");

console.log("7/8 Menjalankan void dua kali dengan idempotency key yang sama...");
const voidKey = randomUUID(), voidBody = { idempotency_key: voidKey, reason: "Verifikasi E2E Staging otomatis" };
const voidPath = "/api/transactions/" + encodeURIComponent(transaction.id) + "/void";
const voidFirst = await request(voidPath, { method: "POST", body: voidBody, idempotencyKey: voidKey });
const voidSecond = await request(voidPath, { method: "POST", body: voidBody, idempotencyKey: voidKey });
assert.equal(voidFirst?.success, true, "Void transaksi pertama gagal.");
assert.equal(voidSecond?.success, true, "Pengulangan void idempoten gagal.");

console.log("8/8 Memastikan rollback ringkasan...");
const afterVoidHistory = historyRows(await request("/api/transactions?limit=100&offset=0"));
assert.ok(afterVoidHistory.find(row => row.id === transaction.id)?.voided_at, "Riwayat transaksi belum menunjukkan status void.");
const rollbackSummary = summaryValues(await request("/api/transactions/summary"));
assert.deepEqual(rollbackSummary, baselineSummary, "Ringkasan setelah void tidak kembali ke baseline.");
console.log("E2E Staging berhasil. Satu checkout tunai dibuat lalu di-void secara idempoten; ringkasan kembali ke baseline.");
