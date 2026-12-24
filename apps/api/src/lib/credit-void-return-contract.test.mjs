import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { mapVoidRpcError, mapCustomerReturnRpcError } from "./checkout-policy.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = path => readFileSync(resolve(root, path), "utf8");
const migration = read("supabase/migrations/20261224200000_credit-void-return-cash-flow.sql");
const transactions = read("apps/api/src/routes/transactions.ts");

test("unpaid CREDIT void atomically VOIDes the receivable under row lock", () => {
 assert.match(migration,/v_tx\.payment_method = 'CREDIT'[\s\S]*FROM public\.customer_receivables AS cr[\s\S]*cr\.status <> 'VOID'[\s\S]*FOR UPDATE/);
 assert.match(migration,/v_receivable\.paid_amount > 0[\s\S]*v_receivable\.status IN \('PARTIAL', 'PAID'\)[\s\S]*RAISE EXCEPTION 'CREDIT_RECEIVABLE_HAS_PAYMENT'/);
 assert.match(migration,/v_receivable\.status = 'UNPAID' AND v_receivable\.paid_amount = 0[\s\S]*SET status = 'VOID', updated_at = now\(\)/);
 assert.match(migration,/CREATE OR REPLACE FUNCTION public\.void_sale_transaction[\s\S]*SECURITY DEFINER[\s\S]*SET search_path = ''/);
 assert.match(migration,/REVOKE ALL ON FUNCTION public\.void_sale_transaction[\s\S]*FROM PUBLIC, anon, authenticated[\s\S]*GRANT EXECUTE ON FUNCTION public\.void_sale_transaction[\s\S]*TO service_role/);
});

test("CREDIT cash and non-cash refunds are rejected while EXCHANGE remains supported", () => {
 assert.match(migration,/v_tx\.payment_method = 'CREDIT'[\s\S]*p_settlement_type IN \('CASH_REFUND', 'NON_CASH_REFUND'\)[\s\S]*RAISE EXCEPTION 'CREDIT_RETURN_REFUND_NOT_ALLOWED'/);
 assert.match(migration,/CREATE OR REPLACE FUNCTION public\.process_customer_return[\s\S]*SECURITY DEFINER[\s\S]*SET search_path = ''/);
 assert.match(migration,/REVOKE ALL ON FUNCTION public\.process_customer_return[\s\S]*FROM PUBLIC, anon, authenticated[\s\S]*GRANT EXECUTE ON FUNCTION public\.process_customer_return[\s\S]*TO service_role/);
 assert.match(migration,/p_settlement_type = 'EXCHANGE'/);
 assert.match(migration,/DAMAGED[\s\S]*recalculate_weighted_avco/);
});

test("cash flow refund deductions exclude voided and CREDIT transactions", () => {
 assert.match(migration,/FROM public\.customer_returns AS cr[\s\S]*JOIN public\.transactions AS tx[\s\S]*tx\.id = cr\.transaction_id[\s\S]*tx\.tenant_id = cr\.tenant_id[\s\S]*tx\.voided_at IS NULL[\s\S]*tx\.payment_method IN \('CASH', 'TRANSFER', 'QRIS'\)/);
 assert.match(migration,/CREATE OR REPLACE FUNCTION public\.owner_cash_flow_summary_v1[\s\S]*SECURITY DEFINER[\s\S]*SET search_path = ''/);
 assert.match(migration,/REVOKE ALL ON FUNCTION public\.owner_cash_flow_summary_v1[\s\S]*FROM PUBLIC, anon, authenticated[\s\S]*GRANT EXECUTE ON FUNCTION public\.owner_cash_flow_summary_v1[\s\S]*TO service_role/);
});

test("RPC mutation errors map to requested HTTP status and Indonesian guidance", () => {
 const voidFailure=mapVoidRpcError("CREDIT_RECEIVABLE_HAS_PAYMENT");
 assert.equal(voidFailure.status,409);assert.equal(voidFailure.code,"CREDIT_RECEIVABLE_HAS_PAYMENT");
 assert.match(voidFailure.message,/sudah memiliki pembayaran/i);
 const returnFailure=mapCustomerReturnRpcError("CREDIT_RETURN_REFUND_NOT_ALLOWED");
 assert.equal(returnFailure.status,400);assert.equal(returnFailure.code,"CREDIT_RETURN_REFUND_NOT_ALLOWED");
 assert.match(returnFailure.message,/Tukar Barang/i);assert.match(returnFailure.message,/Batalkan Nota/i);
 assert.match(transactions,/mapCustomerReturnRpcError\(error\.message\)/);
 assert.match(transactions,/mapVoidRpcError\(error\.message\)/);
});
