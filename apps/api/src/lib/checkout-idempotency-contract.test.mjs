import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  applyCheckoutQtyDrafts,
  createCheckoutFingerprint,
  resolveCheckoutKeyRecord
} from "../../../web/src/lib/checkout-idempotency.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const readPosView=()=>["apps/web/src/components/PosView.tsx","apps/web/src/components/pos/types.ts","apps/web/src/components/pos/QuickCustomerModal.tsx","apps/web/src/components/pos/ThermalReceiptPrint.tsx","apps/web/src/components/pos/QrisFullscreenModal.tsx","apps/web/src/components/pos/ProductCatalogSection.tsx"].map(path=>read(path)).join("\n");
const read = path => readFileSync(resolve(root, path), "utf8");
const transactions = read("apps/api/src/routes/transactions.ts");
const pos = readPosView();


test("CREDIT due-date changes rotate keys and identical fingerprints reuse the stored key", () => {
  const cart = [{ id: "product-1", qty: 2 }];
  const base = createCheckoutFingerprint(cart, "CREDIT", "customer-1", "location-1", "2027-01-10");
  const unchanged = createCheckoutFingerprint(cart, "CREDIT", "customer-1", "location-1", "2027-01-10");
  const changedDueDate = createCheckoutFingerprint(cart, "CREDIT", "customer-1", "location-1", "2027-01-11");
  assert.equal(base, unchanged);
  const stored = { key: "stable-key-0001", fingerprint: base };
  let generated = 0;
  const reused = resolveCheckoutKeyRecord(stored, stored.key, unchanged, () => {
    generated += 1;
    return "unexpected-key";
  });
  assert.equal(reused, stored);
  assert.equal(generated, 0);
  const rotated = resolveCheckoutKeyRecord(stored, stored.key, changedDueDate, () => {
    generated += 1;
    return "rotated-key-0002";
  });
  assert.deepEqual(rotated, { key: "rotated-key-0002", fingerprint: changedDueDate });
  assert.equal(generated, 1);
});

test("checkout synchronously applies a pending quantity draft of 48 through updateQty", () => {
  const cart = [{ id: "product-1", qty: 1, stock_qty: 100, retail_price: 1250 }];
  const applied = [];
  const result = applyCheckoutQtyDrafts(cart, { "product-1": "48" }, (item, qty) => {
    applied.push({ id: item.id, qty });
  });
  assert.deepEqual(applied, [{ id: "product-1", qty: 48 }]);
  assert.equal(result.invalid, false);
  assert.equal(result.cart[0].qty, 48);
  const fingerprint = createCheckoutFingerprint(result.cart, "CASH", "", "location-1", "");
  assert.match(fingerprint, /"qty":48/);
});

test("checkout quantity drafts reject invalid and over-stock values without invoking updateQty", () => {
  const cart = [{ id: "product-1", qty: 1, stock_qty: 10 }];
  let calls = 0;
  const invalid = applyCheckoutQtyDrafts(cart, { "product-1": "1.5" }, () => { calls += 1; });
  const overStock = applyCheckoutQtyDrafts(cart, { "product-1": "48" }, () => { calls += 1; });
  assert.equal(invalid.invalid, true);
  assert.equal(overStock.invalid, true);
  assert.equal(calls, 0);
});


test("editable customer details and cash received do not rotate the checkout key", () => {
  const cart = [{ id: "product-1", qty: 1 }];
  const base = createCheckoutFingerprint(cart, "CASH", "", "location-1", "", "Buyer A", "081234567890", 50000);
  const changedName = createCheckoutFingerprint(cart, "CASH", "", "location-1", "", "Buyer B", "081234567890", 50000);
  const changedPhone = createCheckoutFingerprint(cart, "CASH", "", "location-1", "", "Buyer A", "089999999999", 50000);
  const changedCash = createCheckoutFingerprint(cart, "CASH", "", "location-1", "", "Buyer A", "081234567890", 90000);
  assert.equal(base, changedName);
  assert.equal(base, changedPhone);
  assert.equal(base, changedCash);
  const stored = { key: "retry-key-0001", fingerprint: base };
  assert.equal(resolveCheckoutKeyRecord(stored, stored.key, changedName, () => "wrong-name-key"), stored);
  assert.equal(resolveCheckoutKeyRecord(stored, stored.key, changedPhone, () => "wrong-phone-key"), stored);
  assert.equal(resolveCheckoutKeyRecord(stored, stored.key, changedCash, () => "wrong-cash-key"), stored);
});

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

test("POS delegates checkout key reuse and rotation to the tested resolver", () => {
  assert.ok(pos.includes("resolveCheckoutKeyRecord(stored, checkoutKey, fingerprint"));
  assert.ok(pos.includes("resolveCheckoutKeyRecord(storedBeforeSubmit, checkoutKey, submitFingerprint"));
  assert.ok(pos.includes("if (cart.length === 1)"));
  assert.ok(pos.includes("sessionStorage.removeItem(checkoutStorageKey)"));
});


test("checkout fingerprint is canonical and contains persisted transaction fields", () => {
  const first = createCheckoutFingerprint(
    [{ id: "product-b", qty: 2 }, { id: "product-a", qty: 1 }],
    "CREDIT", "customer-1", "location-1", "2027-01-10"
  );
  const reordered = createCheckoutFingerprint(
    [{ id: "product-a", qty: 1 }, { id: "product-b", qty: 2 }],
    "CREDIT", "customer-1", "location-1", "2027-01-10"
  );
  assert.equal(first, reordered);
  assert.deepEqual(JSON.parse(first), {
    items: [{ product_id: "product-a", qty: 1 }, { product_id: "product-b", qty: 2 }],
    payment_method: "CREDIT",
    customer_id: "customer-1",
    due_date: "2027-01-10",
    location_id: "location-1"
  });
});

test("checkout submits the resolved fingerprint key with the payload", () => {
  assert.match(pos, /offline_sync_id:\s*submitKey/);
  assert.match(pos, /headers:\{"Idempotency-Key":submitKey\}/);
  assert.match(pos, /if \(submitRecord\.key !== checkoutKey/);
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


test("checkout applies synchronous quantity drafts before deriving its fingerprint and request payload", () => {
  const start = pos.indexOf("async function checkout()");
  const end = pos.indexOf("const receiptPdfData", start);
  const checkout = pos.slice(start, end);
  assert.ok(checkout.indexOf("applyCheckoutQtyDrafts(cart, qtyDrafts, updateQty)") < checkout.indexOf("createCheckoutFingerprint(checkoutCart"));
  assert.ok(checkout.indexOf("createCheckoutFingerprint(checkoutCart") < checkout.indexOf("items: checkoutCart.map"));
  assert.ok(checkout.includes("const checkoutTotal = checkoutCart.reduce("));
  assert.ok(checkout.includes("const checkoutChange = Math.max(0, received - checkoutTotal)"));
});

test("changing the CREDIT due date rotates the checkout fingerprint while an unchanged fingerprint reuses its key", () => {
  const cart = [{ id: "product-1", qty: 2 }];
  const first = createCheckoutFingerprint(cart, "CREDIT", "customer-1", "location-1", "2027-01-10");
  const same = createCheckoutFingerprint(cart, "CREDIT", "customer-1", "location-1", "2027-01-10");
  const changed = createCheckoutFingerprint(cart, "CREDIT", "customer-1", "location-1", "2027-01-11");
  const stored = { key: "credit-key-0001", fingerprint: first };
  assert.equal(resolveCheckoutKeyRecord(stored, stored.key, same, () => "unused-key"), stored);
  assert.deepEqual(resolveCheckoutKeyRecord(stored, stored.key, changed, () => "new-credit-key"), {
    key: "new-credit-key",
    fingerprint: changed
  });
});


test("item, quantity, payment method, and location changes rotate the checkout fingerprint", () => {
  const cart = [{ id: "product-1", qty: 1 }];
  const base = createCheckoutFingerprint(cart, "CASH", "", "location-1", "");
  assert.notEqual(base, createCheckoutFingerprint([{ id: "product-2", qty: 1 }], "CASH", "", "location-1", ""));
  assert.notEqual(base, createCheckoutFingerprint([{ id: "product-1", qty: 2 }], "CASH", "", "location-1", ""));
  assert.notEqual(base, createCheckoutFingerprint(cart, "TRANSFER", "", "location-1", ""));
  assert.notEqual(base, createCheckoutFingerprint(cart, "CASH", "", "location-2", ""));
});

test("CREDIT customer and due-date changes rotate the checkout fingerprint", () => {
  const cart = [{ id: "product-1", qty: 1 }];
  const base = createCheckoutFingerprint(cart, "CREDIT", "customer-1", "location-1", "2027-01-10");
  assert.notEqual(base, createCheckoutFingerprint(cart, "CREDIT", "customer-2", "location-1", "2027-01-10"));
  assert.notEqual(base, createCheckoutFingerprint(cart, "CREDIT", "customer-1", "location-1", "2027-01-11"));
});

test("non-CREDIT fingerprints contain only items, payment method, and location", () => {
  const fingerprint = JSON.parse(createCheckoutFingerprint([{ id: "product-1", qty: 1 }], "CASH", "", "location-1", ""));
  assert.deepEqual(fingerprint, {
    items: [{ product_id: "product-1", qty: 1 }],
    payment_method: "CASH",
    location_id: "location-1"
  });
});

test("reloading with the same fingerprint reuses the persisted checkout key", () => {
  const fingerprint = createCheckoutFingerprint([{ id: "product-1", qty: 1 }], "CASH", "", "location-1", "");
  const persisted = { key: "reload-key-0001", fingerprint };
  assert.equal(resolveCheckoutKeyRecord(persisted, persisted.key, fingerprint, () => "new-key"), persisted);
});
