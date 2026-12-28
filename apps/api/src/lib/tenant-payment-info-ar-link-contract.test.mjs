import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = path => readFileSync(resolve(root, path), "utf8");

const appSourcePaths = ["apps/web/src/App.tsx","apps/web/src/components/app/types.ts","apps/web/src/components/app/OfflineGuardView.tsx","apps/web/src/components/app/PasswordRecoveryView.tsx","apps/web/src/components/app/DesktopSidebar.tsx"];
const readAppSource = () => appSourcePaths.map(path => read(path)).join("\n");

test("tenant payment info migration is additive and preserves auth context quotas", () => {
  const sql = read("supabase/migrations/20261224150000_tenant_payment_info_and_ar_tx_uidx.sql");
  assert.match(sql, /ADD COLUMN IF NOT EXISTS payment_accounts JSONB NOT NULL DEFAULT '\[\]'::jsonb/i);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS payment_note TEXT/i);
  assert.match(sql, /jsonb_array_length\(payment_accounts\) <= 10\) NOT VALID/i);
  assert.match(sql, /char_length\(payment_note\) <= 500\) NOT VALID/i);
  assert.match(sql, /customer_receivables_tx_uidx[\s\S]*WHERE transaction_id IS NOT NULL AND status <> 'VOID'/);
  assert.match(sql, /supplier_payables_purchase_uidx[\s\S]*WHERE purchase_id IS NOT NULL AND status <> 'VOID'/);
  assert.match(sql, /'payment_accounts'[\s\S]*'payment_note'/);
  assert.match(sql, /'max_staff'[\s\S]*'max_products'[\s\S]*'max_warehouses'[\s\S]*'max_sales_or_stores'/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.get_auth_context_v1\(UUID\) TO service_role/);
});

test("payment info endpoint is owner-only, strict and audited", () => {
  const api = read("apps/api/src/routes/business-profile.ts");
  assert.match(api, /paymentAccountSchema[\s\S]*z\.enum\(\["BANK", "EWALLET"\]\)/);
  assert.match(api, /payment_accounts: z\.array\(paymentAccountSchema\)\.max\(10\)/);
  assert.match(api, /routes\.patch\("\/payment-info"/);
  assert.match(api, /user\.role !== "OWNER"/);
  assert.match(api, /BUSINESS_PAYMENT_INFO_UPDATED/);
});

test("receivables eligible POS notes exclude voided and already-linked transactions through RPC", () => {
  const sql = read("supabase/migrations/20261224153000_eligible_receivable_transactions_rpc.sql");
  assert.match(sql, /t\.voided_at IS NULL/i);
  assert.match(sql, /NOT EXISTS\s*\([\s\S]*customer_receivables/i);
  assert.match(sql, /list_eligible_receivable_transactions_v1/);
  assert.match(sql, /REVOKE ALL ON FUNCTION[\s\S]*FROM PUBLIC, anon, authenticated/i);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION[\s\S]*TO service_role/i);
  const api = read("apps/api/src/routes/receivables.ts");
  assert.match(api, /\.rpc\("list_eligible_receivable_transactions_v2"/);
  assert.match(api, /select\("id,invoice_number,total_amount,voided_at,payment_method"\)/);
  assert.match(api, /if \(tx\.voided_at\) return c\.json\(\{ success: false, message: "Nota yang sudah dibatalkan tidak dapat dijadikan piutang\." \}, 400\)/);
});

test("receivables link POS notes safely and report unique conflicts", () => {
  const api = read("apps/api/src/routes/receivables.ts");
  assert.match(api, /routes\.get\("\/eligible-transactions"/);
  assert.match(api, /\.eq\("tenant_id", user\.tenant_id\)/);
  assert.match(api, /customer_receivables_tx_uidx/);
  assert.match(api, /Nota transaksi ini sudah tercatat di Buku Piutang/);
  assert.doesNotMatch(api, /process_sale_checkout_v2|stock_ledgers|AVCO/);
});

test("web UI edits tenant payment info and links eligible POS notes in reminders", () => {
  const branding = read("apps/web/src/components/BusinessBrandingSettings.tsx");
  const receivables = read("apps/web/src/components/ReceivablesView.tsx");
  const app = readAppSource();
  assert.match(branding, /Rekening &amp; E-Wallet Toko/);
  assert.match(branding, /\/api\/business-profile\/payment-info/);
  assert.match(receivables, /\/api\/receivables\/eligible-transactions/);
  assert.match(receivables, /Tautkan Nota POS/);
  assert.match(receivables, /Mohon kirim bukti transfer setelah pembayaran\./);
  assert.match(app, /paymentAccounts=\{me\.tenant\.payment_accounts/);
  assert.match(app, /qrisImageUrl=\{me\.tenant\.qris_image_url\}/);
});
