import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const readPosView=async()=>(await Promise.all(["apps/web/src/components/PosView.tsx","apps/web/src/components/pos/types.ts","apps/web/src/components/pos/QuickCustomerModal.tsx","apps/web/src/components/pos/ThermalReceiptPrint.tsx","apps/web/src/components/pos/QrisFullscreenModal.tsx","apps/web/src/components/pos/ProductCatalogSection.tsx"].map(path=>read(path)))).join("\n");
const read = path => readFile(join(root, path), "utf8");
const readSuperadmin = async () => {
  const [root, monitoring, tenants, billing, operations, shared] = await Promise.all([
    read("apps/api/src/routes/superadmin.ts"),
    read("apps/api/src/routes/superadmin/monitoring.ts"),
    read("apps/api/src/routes/superadmin/tenants.ts"),
    read("apps/api/src/routes/superadmin/billing.ts"),
    read("apps/api/src/routes/superadmin/operations.ts"),
    read("apps/api/src/routes/superadmin/shared.ts")
  ]);
  return [root, monitoring, tenants, billing, operations, shared].join("\n");
};


test("short invoice counter is tenant/date scoped, atomic, and supports four-digit sequences", async () => {
  const migration = await read("supabase/migrations/20261219040000_short_invoice_cash_and_customer_returns.sql");
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.tenant_invoice_counters/);
  assert.match(migration, /PRIMARY KEY \(tenant_id, invoice_date\)/);
  assert.match(migration, /ON CONFLICT \(tenant_id, invoice_date\)/);
  assert.match(migration, /last_seq = public\.tenant_invoice_counters\.last_seq \+ 1/);
  assert.match(migration, /to_char\(v_date, 'YYMMDD'\)/);
  assert.match(migration, /lpad\(v_seq::TEXT, 3, '0'\)/);
  assert.match(migration, /CASE WHEN v_seq < 1000 THEN lpad/);
  assert.match(migration, /Asia\/Jakarta/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.next_tenant_invoice_number\(UUID\) TO service_role/);
});

test("cash tender snapshots are nonnegative and passed from POS to receipt reprints", async () => {
  const [migration, checkoutMigration, api, pos, history, receipt] = await Promise.all([
    read("supabase/migrations/20261219040000_short_invoice_cash_and_customer_returns.sql"),
    read("supabase/migrations/20261219050000_atomic_checkout_owner_summary_rate_limits.sql"),
    read("apps/api/src/routes/transactions.ts"),
    readPosView(),
    read("apps/web/src/components/TransactionsView.tsx"),
    read("apps/web/src/lib/receipt.ts")
  ]);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS cash_received NUMERIC\(14,2\)/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS change_amount NUMERIC\(14,2\)/);
  assert.match(api, /cash_received: z\.number\(\)/);
  assert.match(api, /rpc\("process_sale_checkout_v2"/);
  assert.match(api, /p_cash_received: parsed\.data\.payment_method === "CASH"/);
  assert.match(checkoutMigration, /SET cash_received = CASE WHEN p_payment_method = 'CASH' THEN p_cash_received/);
  assert.match(checkoutMigration, /GREATEST\(0, p_cash_received - v_total\)/);
  assert.match(checkoutMigration, /'verification_token', v_verification_token/);
  assert.match(pos, /cash_received: pay === "CASH" \? received : null/);
  assert.match(history, /cashReceived:tx\.cash_received/);
  assert.match(history, /change:tx\.change_amount/);
  assert.match(receipt, /if\(data\.payment==="CASH"&&data\.cashReceived!=null\)/);
  assert.match(receipt, /if\(data\.payment==="CASH"&&data\.change!=null\)/);
});

test("partial customer returns enforce settlement consistency and atomic stock/audit updates", async () => {
  const [migration, api, history] = await Promise.all([
    read("supabase/migrations/20261219040000_short_invoice_cash_and_customer_returns.sql"),
    read("apps/api/src/routes/transactions.ts"),
    read("apps/web/src/components/TransactionsView.tsx")
  ]);
  for (const type of ["CASH_REFUND", "NON_CASH_REFUND", "EXCHANGE"]) assert.ok(migration.includes(type));
  assert.match(migration, /refund_payment_method = 'CASH'/);
  assert.match(migration, /refund_payment_method = 'NON_CASH'/);
  assert.match(migration, /settlement_type = 'EXCHANGE' AND refund_payment_method IS NULL/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.process_customer_return/);
  assert.match(migration, /FOR UPDATE/);
  assert.match(migration, /v_qty > \(v_ti\.qty - v_already_returned\)/);
  assert.match(migration, /ON CONFLICT \(location_id, product_id\)/);
  assert.match(migration, /public\.location_stocks\.quantity \+ EXCLUDED\.quantity/);
  assert.match(migration, /'CUSTOMER_RETURN'/);
  assert.match(migration, /'CUSTOMER_RETURN_CREATED'/);
  assert.match(migration, /customer_returns cr[\s\S]*cr\.created_at/);
  assert.match(migration, /'total_cogs'/);
  assert.match(migration, /cr\.created_at[\s\S]*returned_cogs/);
  assert.match(migration, /EXISTS \([\s\S]*FROM public\.customer_returns cr[\s\S]*cr\.transaction_id = p_transaction_id/);
  assert.match(api, /process_customer_return/);
  assert.match(api, /p_settlement_type: parsed\.data\.settlement_type/);
  assert.match(api, /z\.enum\(\["CASH", "NON_CASH"\]\)/);
  assert.match(history, /CASH_REFUND/);
  assert.match(history, /NON_CASH_REFUND/);
  assert.match(history, /EXCHANGE/);
  assert.match(history, /Barang pengganti dicatat sebagai transaksi baru di Kasir/);
  assert.match(history, /RETUR SEBAGIAN/);
  assert.match(history, /SUDAH DIRETUR/);
});

test("tenant deletion removes customer return headers before transactions atomically", async () => {
  const [source, migration] = await Promise.all([
    readSuperadmin(),
    read("supabase/migrations/20261221010000_db_integrity_and_free_tier_rpcs.sql")
  ]);
  assert.match(source, /delete_tenant_data_atomic/);
  assert.ok(migration.indexOf("DELETE FROM public.customer_returns") < migration.indexOf("DELETE FROM public.transactions"));
});

test("non-cash returns use the NON_CASH method and preserve full profit analytics", async () => {
  const migration = await read("supabase/migrations/20261219040000_short_invoice_cash_and_customer_returns.sql");
  const api = await read("apps/api/src/routes/transactions.ts");
  const returnStart = migration.indexOf("CREATE OR REPLACE FUNCTION public.process_customer_return");
  const returnEnd = migration.indexOf("$function$;", migration.indexOf("AS $function$", returnStart) + 1);
  const returnFunction = migration.slice(returnStart, returnEnd);
  assert.match(returnFunction, /p_settlement_type = 'NON_CASH_REFUND' AND p_refund_payment_method = 'NON_CASH'/);
  assert.doesNotMatch(returnFunction, /p_refund_payment_method IN \\('TRANSFER', 'QRIS'\\)/);

  const analyticsStart = migration.indexOf("CREATE OR REPLACE FUNCTION public.platform_admin_sales_analytics");
  const analyticsEnd = migration.indexOf("$function$;", migration.indexOf("AS $function$", analyticsStart) + 1);
  const analytics = migration.slice(analyticsStart, analyticsEnd);
  for (const field of ["total_gross_profit", "total_expenses", "total_operating_profit", "operating_expenses"]) {
    assert.ok(analytics.includes(field), `Missing profit analytics field: ${field}`);
  }
  assert.ok(analytics.includes("oe.expense_date >= (p_from AT TIME ZONE 'Asia/Jakarta')::date"));
  assert.match(analytics, /ORDER BY operating_profit DESC/);
  assert.ok(analytics.includes("cr.created_at"));

  const summaryStart = api.indexOf('txRoutes.get("/summary"');
  const summaryEnd = api.indexOf('txRoutes.post("/:id/returns"', summaryStart);
  const summary = api.slice(summaryStart, summaryEnd);
  assert.match(summary, /rpc\("transactions_daily_summary_v1"/);
  assert.match(summary, /p_location_id: locationId/);
  const dailySummary = await read("supabase/migrations/20261221010000_db_integrity_and_free_tier_rpcs.sql");
  assert.match(dailySummary, /sum\(cri\.refund_subtotal\)/);
  assert.match(dailySummary, /tx\.voided_at IS NULL/);
});
