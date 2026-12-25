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
  assert.match(pos, /stored\?\.key === checkoutKey && stored\.fingerprint === fingerprint/);
  assert.match(pos, /const next = \{ key: crypto\.randomUUID\(\), fingerprint \}/);
  assert.match(pos, /storedBeforeSubmit\?\.fingerprint !== submitFingerprint/);
});


test("checkout fingerprint is canonical and includes items, payment, customer, and location", () => {
  assert.match(pos, /function createCheckoutFingerprint\(cart: CartItem\[\], payment: string, customerId: string, locationId: string\)/);
  assert.match(pos, /sort\(\(a, b\) => a\.product_id\.localeCompare\(b\.product_id\)\)/);
  assert.match(pos, /payment_method: payment, customer_id: payment === "CREDIT" \? customerId : null, location_id: locationId/);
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
