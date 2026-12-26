import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = path => readFileSync(resolve(root, path), "utf8");
const transactions = read("apps/api/src/routes/transactions.ts");
const pos = read("apps/web/src/components/PosView.tsx");

test("checkout requires a valid idempotency key from body or Idempotency-Key header", () => {
  assert.match(transactions, /offline_sync_id:\s*z\.string\(\)\.trim\(\)\.min\(8\)\.max\(64\)\.regex\(\/\^\[A-Za-z0-9_-\]\+\$\/\)/);
  assert.match(transactions, /c\.req\.header\("Idempotency-Key"\)/);
  assert.match(transactions, /bodyKey\s*\|\|\s*headerKey/);
  assert.match(transactions, /IDEMPOTENCY_KEY_REQUIRED/);
  assert.match(transactions, /IDEMPOTENCY_KEY_INVALID/);
  assert.match(transactions, /Kunci idempotensi wajib dikirim/);
});

test("checkout keeps ONLINE_ONLY rejection and forwards key to both checkout RPCs", () => {
  assert.match(transactions, /is_offline_sync === true[\s\S]*code:\s*"ONLINE_ONLY"/);
  assert.match(transactions, /admin\.rpc\("process_sale_checkout_credit_v1"[\s\S]*p_offline_sync_id:\s*parsed\.data\.offline_sync_id/);
  assert.match(transactions, /admin\.rpc\("process_sale_checkout_v2"[\s\S]*p_offline_sync_id:\s*parsed\.data\.offline_sync_id/);
  assert.doesNotMatch(transactions, /p_offline_sync_id:\s*parsed\.data\.offline_sync_id\s*\?\?\s*null/);
});

test("POS persists a per-tenant, user, and location key and sends it on checkout", () => {
  assert.match(pos, /jalurstok:pos:checkout:\$\{tenantId\}:\$\{scope\}:\$\{locationId\}/);
  assert.match(pos, /const \{ data \} = await supabase\.auth\.getSession\(\)/);
  assert.match(pos, /const scope = userId \|\| "anonymous-session"/);
  assert.doesNotMatch(pos, /supabase\.auth\.getUser\(\)/);
  assert.match(pos, /sessionStorage\.getItem\(storageKey\)/);
  assert.match(pos, /sessionStorage\.setItem\(storageKey, JSON\.stringify\(record\)\)/);
  assert.match(pos, /headers:\{"Idempotency-Key":submitKey\}/);
  assert.match(pos, /offline_sync_id:\s*submitKey/);
});

test("POS preserves keys for identical fingerprints and rotates keys when transaction contents change", () => {
  assert.match(pos, /if \(cart\.length === 1\)[\s\S]*sessionStorage\.removeItem\(checkoutStorageKey\)[\s\S]*setCheckoutKey\(""/);
  assert.ok(pos.includes("stored?.key === checkoutKey && stored.fingerprint === fingerprint"));
  assert.ok(pos.includes("const next = { key: crypto.randomUUID(), fingerprint }"));
  assert.match(pos, /storedBeforeSubmit\?\.fingerprint !== submitFingerprint/);
});


test("checkout fingerprint is canonical and includes items, payment, customer, and location", () => {
  assert.ok(pos.includes("function createCheckoutFingerprint(cart: CartItem[], payment: string, customerId: string, locationId: string, dueDate: string, customerName: string, cashReceived: number)"));
  assert.match(pos, /sort\(\(a, b\) => a\.product_id\.localeCompare\(b\.product_id\)\)/);
  assert.ok(pos.includes('customer_id: payment === "CREDIT" ? customerId : null'));
  assert.ok(pos.includes('customer_name: payment === "CREDIT" ? null : customerName.trim() || null'));
  assert.ok(pos.includes('due_date: payment === "CREDIT" ? dueDate || null : null'));
  assert.ok(pos.includes('cash_received: payment === "CASH" ? cashReceived : null'));
});

test("checkout key is reused for an identical fingerprint and rotated for changed contents", () => {
  assert.match(pos, /stored\?\.key === checkoutKey && stored\.fingerprint === fingerprint/);
  assert.match(pos, /const next = \{ key: crypto\.randomUUID\(\), fingerprint \}/);
  assert.ok(pos.includes("Number.isSafeInteger(qty)"));
  assert.match(pos, /offline_sync_id: submitKey/);
});

test("duplicate checkout never shows a receipt when the submitted key fingerprint changed", () => {
  assert.match(pos, /duplicate && \(latestRecord\?\.key !== submitKey \|\| latestRecord\.fingerprint !== submitFingerprint\)/);
  assert.match(pos, /setReceipt\(null\)/);
  assert.match(pos, /Transaksi ini sudah tersimpan sebelumnya\. Periksa Riwayat Penjualan\./);
});


test("POS quantity input keeps an editable text draft and commits only on blur or Enter", () => {
  assert.match(pos, /const \[qtyDrafts, setQtyDrafts\] = useState<Record<string, string>>\(\{\}\)/);
  assert.match(pos, /value=\{qtyDrafts\[item\.id\] \?\? String\(item\.qty\)\}/);
  assert.match(pos, /onChange=\{event=>setQtyDrafts\(current=>\(\{\.\.\.current,\[item\.id\]:event\.target\.value\}\)\)\}/);
  assert.match(pos, /onBlur=\{\(\)=>commitQtyDraft\(item\)\}/);
  assert.match(pos, /event\.key===\"Enter\"\)[\s\S]*event\.currentTarget\.blur\(\)/);
  assert.match(pos, /updateQty\(item, qty\)/);
  assert.ok(pos.includes("Number.isSafeInteger(qty)"));
});


test("checkout key restoration does not require a network user lookup and has a tenant/location fallback scope", () => {
  assert.match(pos, /supabase\.auth\.getSession\(\)/);
  assert.match(pos, /const scope = userId \|\| "anonymous-session"/);
  assert.match(pos, /jalurstok:pos:checkout:\$\{tenantId\}:\$\{scope\}:\$\{locationId\}/);
  assert.match(pos, /setCheckoutKeyReady\(true\)/);
});


test("checkout applies every pending quantity draft through updateQty before deriving its fingerprint and payload", () => {
  const start = pos.indexOf("async function checkout()");
  const end = pos.indexOf("const receiptPdfData", start);
  const checkout = pos.slice(start, end);
  assert.ok(checkout.indexOf("const draftsToApply = qtyDrafts") < checkout.indexOf("updateQty(item, qty)"));
  assert.ok(checkout.indexOf("updateQty(item, qty)") < checkout.indexOf("createCheckoutFingerprint(checkoutCart"));
  assert.ok(checkout.indexOf("createCheckoutFingerprint(checkoutCart") < checkout.indexOf("items: checkoutCart.map"));
  assert.ok(checkout.includes("const checkoutTotal = checkoutCart.reduce("));
  assert.ok(checkout.includes("const checkoutChange = Math.max(0, received - checkoutTotal)"));
});

test("changing the CREDIT due date rotates the checkout fingerprint while an unchanged fingerprint reuses its key", () => {
  assert.ok(pos.includes('due_date: payment === "CREDIT" ? dueDate || null : null'));
  assert.ok(pos.includes("stored?.key === checkoutKey && stored.fingerprint === fingerprint"));
  assert.ok(pos.includes("const next = { key: crypto.randomUUID(), fingerprint }"));
  assert.ok(pos.includes("dueDate, customerName, received"));
});


test("cash received is fingerprinted for CASH because the checkout RPC persists the amount", () => {
  const migration = read("supabase/migrations/20261225010000_benchmark_foundation_and_payment_ledger.sql");
  assert.match(migration, /SET cash_received = CASE WHEN p_payment_method = 'CASH' THEN p_cash_received/);
  assert.ok(pos.includes('cash_received: payment === "CASH" ? cashReceived : null'));
});
