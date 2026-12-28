import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const readPosView=()=>["apps/web/src/components/PosView.tsx","apps/web/src/components/pos/types.ts","apps/web/src/components/pos/QuickCustomerModal.tsx","apps/web/src/components/pos/ThermalReceiptPrint.tsx","apps/web/src/components/pos/QrisFullscreenModal.tsx","apps/web/src/components/pos/ProductCatalogSection.tsx"].map(path=>read(path)).join("\n");
const read = path => readFileSync(resolve(root, path), "utf8");
const migration = read("supabase/migrations/20261224160000_credit_checkout_atomic.sql");
const transactions = read("apps/api/src/routes/transactions.ts");
const receivables = read("apps/api/src/routes/receivables.ts");
const appSourcePaths = ["apps/web/src/App.tsx","apps/web/src/components/app/types.ts","apps/web/src/components/app/OfflineGuardView.tsx","apps/web/src/components/app/PasswordRecoveryView.tsx","apps/web/src/components/app/DesktopSidebar.tsx"];
const readAppSource = () => appSourcePaths.map(path => read(path)).join("\n");
const app = readAppSource();
const pos = readPosView();
const receipt = read("apps/web/src/lib/receipt.ts");
const checkoutPolicy = read("apps/api/src/lib/checkout-policy.mjs");
const { mapCheckoutRpcError } = await import("./checkout-policy.mjs");



test("credit migration expands payment constraint and keeps legacy sale RPCs untouched", () => {
  assert.match(migration, /pg_catalog\.pg_constraint[\s\S]*pg_get_constraintdef[\s\S]*payment_method/i);
  assert.match(migration, /CHECK \(payment_method IN \('CASH', 'TRANSFER', 'QRIS', 'CREDIT'\)\)/);
  assert.doesNotMatch(migration, /CREATE OR REPLACE FUNCTION public\.process_sale_transaction/i);
  assert.doesNotMatch(migration, /CREATE OR REPLACE FUNCTION public\.process_sale_checkout_v2/i);
  assert.match(transactions, /admin\.rpc\("process_sale_checkout_v2"/);
});

test("credit checkout RPC is atomic, locked down, tenant scoped and idempotent", () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.process_sale_checkout_credit_v1/);
  assert.match(migration, /SECURITY DEFINER[\s\S]*SET search_path = ''/);
  assert.match(migration, /assert_active_subscription\(p_tenant_id, TRUE\)/);
  assert.match(migration, /v_plan_id IS NULL OR v_plan_id NOT IN \('SALES_PRO', 'WHOLESALE'\)/);
  assert.match(migration, /v_allow_stock_transfer IS DISTINCT FROM TRUE/);
  assert.match(migration, /c\.tenant_id = p_tenant_id[\s\S]*c\.is_active = TRUE/);
  assert.match(migration, /pg_catalog\.pg_advisory_xact_lock/);
  assert.match(migration, /t\.tenant_id = p_tenant_id[\s\S]*t\.offline_sync_id = p_offline_sync_id/);
  assert.match(migration, /r\.tenant_id = p_tenant_id/);
  assert.match(migration, /v_existing_due_date/);
  assert.match(migration, /v_existing_payment_method <> 'CREDIT' OR v_receivable_id IS NULL/);
  assert.match(migration, /'duplicate', TRUE/);
  assert.match(migration, /'payment_method', 'CREDIT'[\s\S]*'receivable_id'[\s\S]*'transaction_id'[\s\S]*'invoice_number'[\s\S]*'total_amount'[\s\S]*'due_date'[\s\S]*'verification_token'[\s\S]*'duplicate'/);
  assert.match(migration, /public\.process_sale_transaction\([\s\S]*'TRANSFER'[\s\S]*p_offline_sync_id/);
  assert.match(migration, /payment_method = 'CREDIT',[\s\S]*cash_received = NULL,[\s\S]*change_amount = 0[\s\S]*IF NOT FOUND THEN/);
  assert.match(migration, /TRANSFER is only an internal compatibility value/);
  assert.match(migration, /INSERT INTO public\.customer_receivables/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.process_sale_checkout_credit_v1[\s\S]*FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.process_sale_checkout_credit_v1[\s\S]*TO service_role/);
});

test("sales deposit and cash reconciliation count only actual transfer and QRIS as non-cash", () => {
  assert.match(migration, /FILTER \(WHERE t\.payment_method IN \('TRANSFER', 'QRIS'\)\)/);
  assert.match(migration, /FILTER \(WHERE tx\.payment_method IN \('TRANSFER', 'QRIS'\)\)/);
  assert.doesNotMatch(migration, /payment_method\s*<>\s*'CASH'/);
});

test("API routes CREDIT through the atomic RPC while preserving ordinary checkout", () => {
  assert.match(transactions, /payment_method: z\.enum\(\["CASH", "TRANSFER", "QRIS", "CREDIT"\]\)/);
  assert.match(transactions, /payment_method === "CREDIT" && !value\.customer_id/);
  assert.match(transactions, /\["SALES_PRO", "WHOLESALE"\]\.includes\(subscription\.plan_id\)/);
  assert.match(transactions, /subscription\.plan\?\.allow_stock_transfer !== true/);
  assert.match(transactions, /Transaksi kredit tersedia[\s\S]*}, 403\)/);
  assert.match(transactions, /admin\.rpc\("process_sale_checkout_credit_v1"/);
  assert.match(transactions, /admin\.rpc\("process_sale_checkout_v2"/);
  assert.match(receivables, /routes\.get\("\/customers-lite"/);
  assert.match(receivables, /\["OWNER", "CASHIER", "SALES"\]\.includes\(user\.role\)/);
  assert.match(receivables, /\.eq\("tenant_id", user\.tenant_id\)[\s\S]*\.eq\("is_active", true\)/);
  assert.match(receivables, /\.select\("id,name,phone"\)[\s\S]*\.limit\(100\)/);
  assert.match(receivables, /\["SALES_PRO", "WHOLESALE"\]\.includes\(subscription\.plan_id\)/);
});


test("POS submits credit customer and due date, then resets both fields", () => {
  assert.ok(pos.includes('customer_id: pay === "CREDIT" ? selectedCustomerId : null'));
  assert.ok(pos.includes('due_date: pay === "CREDIT" && dueDate ? dueDate : null'));
  const successStart = pos.indexOf("if (res.ok) {");
  const successReset = pos.indexOf('setSelectedCustomerId(""); setDueDate("");', successStart);
  assert.ok(successStart >= 0 && successReset > successStart);
  const newSaleStart = pos.indexOf("Transaksi Baru");
  assert.ok(newSaleStart >= 0);
  assert.ok(pos.slice(newSaleStart - 250, newSaleStart).includes('setSelectedCustomerId("");setDueDate("");'));
});

test("credit checkout RPC errors map to actionable HTTP status codes", () => {
  const packageError = mapCheckoutRpcError("Transaksi kredit tersedia pada paket Bisnis & Sales Kanvas atau Grosir.");
  assert.equal(packageError.status, 403);
  assert.equal(packageError.code, "SUBSCRIPTION_INACTIVE");
  const customerError = mapCheckoutRpcError("Pelanggan tidak ditemukan atau tidak aktif.");
  assert.equal(customerError.status, 400);
  assert.equal(customerError.code, "TRANSACTION_INVALID");
  const duplicateError = mapCheckoutRpcError("ID sinkronisasi sudah digunakan oleh transaksi lain.");
  assert.equal(duplicateError.status, 409);
  assert.equal(duplicateError.code, "TRANSACTION_CONFLICT");
  assert.match(checkoutPolicy, /Transaksi kredit tersedia pada paket/);
  assert.match(checkoutPolicy, /Pelanggan tidak ditemukan atau tidak aktif/);
  assert.match(checkoutPolicy, /ID sinkronisasi sudah digunakan oleh transaksi lain/);
});

test("POS credit availability is package-derived and receipt prints credit terms", () => {
  assert.match(app, /const allowCredit=\["SALES_PRO","WHOLESALE"\]\.includes\(me\.subscription\?\.plan_id\?\?""\) && me\.subscription\?\.plan\?\.allow_stock_transfer===true/);
  assert.match(app, /allowCredit=\{allowCredit\}/);
  assert.match(pos, /allowCredit&&<button[\s\S]*setPay\("CREDIT"\)/);
  assert.match(pos, /api\/receivables\/customers-lite/);
  assert.match(pos, /Pilih pelanggan aktif/);
  assert.match(pos, /type="date"/);
  assert.match(pos, /Jatuh tempo:/);
  assert.match(receipt, /dueDate\?: string \| null/);
  assert.match(receipt, /data\.payment==="CREDIT"\)\{if\(data\.dueDate\)/);
});
