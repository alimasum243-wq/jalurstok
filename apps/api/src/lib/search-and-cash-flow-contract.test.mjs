import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = path => readFileSync(resolve(root, path), "utf8");
const migration = read("supabase/migrations/20261224170000_search_rpc_and_cash_flow_summary.sql");
const receivables = read("apps/api/src/routes/receivables.ts");
const payables = read("apps/api/src/routes/payables.ts");
const transactions = read("apps/api/src/routes/transactions.ts");
const operations = read("apps/api/src/routes/operations.ts");
const receivablesUi = read("apps/web/src/components/ReceivablesView.tsx");
const payablesUi = read("apps/web/src/components/PayablesView.tsx");
const transactionsUi = read("apps/web/src/components/TransactionsView.tsx");
const dashboardUi = readOwnerDashboard();

const readOwnerDashboard = () => {
  const paths = ["apps/web/src/components/OwnerDashboard.tsx","apps/web/src/components/owner-dashboard/types.ts","apps/web/src/components/owner-dashboard/CashInAndDepositsSection.tsx","apps/web/src/components/owner-dashboard/SalesPerformanceSection.tsx","apps/web/src/components/owner-dashboard/TrendSevenDaysSection.tsx","apps/web/src/components/owner-dashboard/TopProductsSection.tsx","apps/web/src/components/owner-dashboard/RecentExpensesSection.tsx"];
  return paths.map(path => read(path)).join("\n");
};
test("eligible receivable search v2 is additive, CREDIT-only, paginated and service-role-only", () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.list_eligible_receivable_transactions_v2\(\s*p_tenant_id uuid,\s*p_search text DEFAULT NULL,\s*p_limit integer DEFAULT 50,\s*p_offset integer DEFAULT 0/is);
  assert.match(migration, /LANGUAGE sql\s+STABLE\s+SECURITY DEFINER\s+SET search_path = ''/i);
  assert.match(migration, /t\.voided_at IS NULL[\s\S]*t\.payment_method = 'CREDIT'[\s\S]*NOT EXISTS[\s\S]*r\.status <> 'VOID'/);
  assert.match(migration, /t\.invoice_number ILIKE/);
  assert.match(migration, /LIMIT LEAST\(GREATEST\(COALESCE\(p_limit, 50\), 1\), 200\)/);
  assert.match(migration, /OFFSET GREATEST\(COALESCE\(p_offset, 0\), 0\)/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.list_eligible_receivable_transactions_v2[\s\S]*FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.list_eligible_receivable_transactions_v2[\s\S]*TO service_role/);
  assert.doesNotMatch(migration, /CREATE OR REPLACE FUNCTION public\.list_eligible_receivable_transactions_v1/i);
});

test("owner dashboard keeps its eight-argument signature and NULL net profit while adding credit sales", () => {
  assert.match(migration, /owner_dashboard_summary_v1\(\s*p_tenant_id UUID,\s*p_start TIMESTAMPTZ,\s*p_end TIMESTAMPTZ,\s*p_previous_start TIMESTAMPTZ,\s*p_previous_end TIMESTAMPTZ,\s*p_today_start TIMESTAMPTZ,\s*p_today_end TIMESTAMPTZ,\s*p_compare_period BOOLEAN DEFAULT FALSE/is);
  assert.match(migration, /COALESCE\(SUM\(tx\.total_amount\) FILTER \(WHERE tx\.payment_method = 'CREDIT'\), 0\)::NUMERIC\(14,2\) AS payment_credit/);
  assert.match(migration, /'payment_credit', current_metrics\.payment_credit/);
  assert.match(migration, /'net_profit', NULL[\s\S]*'net_profit_available', FALSE/);
});

test("cash flow RPC calculates settled sales, receivable inflows, expenses and payable outflows", () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.owner_cash_flow_summary_v1\(\s*p_tenant_id uuid,\s*p_start timestamptz,\s*p_end timestamptz/is);
  assert.match(migration, /LANGUAGE sql\s+STABLE\s+SECURITY DEFINER\s+SET search_path = ''/i);
  assert.match(migration, /payment_method IN \('CASH','TRANSFER','QRIS'\)/);
  assert.match(migration, /settlement_type IN \('CASH_REFUND','NON_CASH_REFUND'\)/);
  assert.match(migration, /customer_receivable_payments/);
  assert.match(migration, /supplier_payable_payments/);
  assert.match(migration, /expense_date >= \(p_start AT TIME ZONE 'Asia\/Jakarta'\)::date/);
  assert.match(migration, /'net_cash_flow',[\s\S]*sales\.sales_cash_in \+ receivables\.receivable_payments_in[\s\S]*expenses\.operating_expenses_out \+ payables\.payable_payments_out/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.owner_cash_flow_summary_v1[\s\S]*FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.owner_cash_flow_summary_v1[\s\S]*TO service_role/);
});

test("server endpoints support query, bounded pagination and has_more without changing data array shape", () => {
  assert.match(receivables, /list_eligible_receivable_transactions_v2[\s\S]*p_search:[\s\S]*p_limit:[\s\S]*p_offset:/);
  assert.match(receivables, /routes\.get\("\/customers"[\s\S]*c\.req\.query\("q"\)[\s\S]*active_only[\s\S]*\.range\(offset, offset \+ limit\)[\s\S]*pagination: \{ limit, offset, has_more:/);
  assert.match(receivables, /routes\.get\("\/"[\s\S]*c\.req\.query\("q"\)[\s\S]*reference_label\.ilike[\s\S]*customer_id\.in\.\([\s\S]*pagination: \{ limit, offset, has_more:/);
  assert.match(payables, /routes\.get\("\/"[\s\S]*c\.req\.query\("q"\)[\s\S]*reference_label\.ilike[\s\S]*supplier_id\.in\.\([\s\S]*pagination:\{limit,offset,has_more:/);
  assert.match(receivables, /name\.ilike\.%"\+search\+"%,phone\.ilike\.%"\+search\+"%"\)\.limit\(100\)/);
  assert.match(payables, /name\.ilike\.%"\+search\+"%,phone\.ilike\.%"\+search\+"%"\)\.limit\(100\)/);
  assert.match(transactions, /txRoutes\.get\("\/"[\s\S]*c\.req\.query\("q"\)[\s\S]*payment_method/);
  assert.match(transactions, /invoice_number\.ilike[\s\S]*customer_name\.ilike[\s\S]*customer_phone\.ilike/);
  assert.match(transactions, /\.range\(offset, offset \+ limit\)[\s\S]*pagination/);
  assert.match(transactions, /user\.assigned_location_id[\s\S]*query = query\.eq\("location_id", user\.assigned_location_id\)/);
});

test("POST receivable rejects linked transactions that are not CREDIT", () => {
  assert.match(receivables, /select\("id,invoice_number,total_amount,voided_at,payment_method"\)/);
  assert.match(receivables, /tx\.payment_method !== "CREDIT"[\s\S]*Hanya nota penjualan Kredit \/ Kasbon yang dapat ditautkan ke Buku Piutang\. Gunakan pencatatan piutang manual untuk tagihan di luar nota kredit\.[\s\S]*400/);
});

test("Owner summary attaches cash flow fail-soft and frontend uses debounced search/pagination", () => {
  assert.match(operations, /owner_cash_flow_summary_v1[\s\S]*summary\.cash_flow = cashFlow[\s\S]*summary\.cash_flow = null/);
  for (const ui of [receivablesUi, payablesUi, transactionsUi]) {
    assert.match(ui, /window\.setTimeout[\s\S]*300/);
    assert.match(ui, /Muat lebih banyak/);
  }
  assert.match(receivablesUi, /async function loadEligible\(\)/);
  assert.match(receivablesUi, /\[search,status,customerSearch\]/);
  assert.match(receivablesUi, /\[eligibleSearch\]/);
  assert.doesNotMatch(receivablesUi, /\[search,status,customerSearch,eligibleSearch\]/);
  assert.match(receivablesUi, /eligible-transactions\?"\+eligibleParams/);
  assert.match(receivablesUi, /Cari nota kredit POS/);
});

test("Owner dashboard labels credit sales as not cash and renders simplified cash flow honestly", () => {
  assert.match(dashboardUi, /Penjualan Kredit/);
  assert.match(dashboardUi, /Belum diterima sebagai kas/);
  assert.equal((dashboardUi.match(/Arus Kas Operasional Sederhana/g) ?? []).length, 1);
  assert.match(dashboardUi, /Cicilan Piutang Masuk/);
  assert.match(dashboardUi, /Pembayaran Utang Supplier/);
  assert.match(dashboardUi, /pembelian stok tunai langsung \(di luar Buku Utang\), modal, pajak, dan penyusutan/);
  assert.match(dashboardUi, /summary\?\.payment_credit/);
});

test("protected sale checkout RPCs and AVCO code are not redefined by this migration", () => {
  for (const name of ["process_sale_transaction", "process_sale_checkout_v2", "process_sale_checkout_credit_v1"]) {
    assert.doesNotMatch(migration, new RegExp("CREATE\\s+OR\\s+REPLACE\\s+FUNCTION\\s+public\\." + name, "i"));
  }
  assert.doesNotMatch(migration, /CREATE OR REPLACE FUNCTION public\.(process_sale_transaction|process_sale_checkout_v2|process_sale_checkout_credit_v1)/i);
  assert.match(transactions, /admin\.rpc\("process_sale_checkout_credit_v1"/);
  assert.match(transactions, /admin\.rpc\("process_sale_checkout_v2"/);
});
