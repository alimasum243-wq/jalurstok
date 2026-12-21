import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");

test("owner sales performance attributes a return today to its original seller even when the sale predates the report", async () => {
  const source = await read("apps/api/src/routes/operations.ts");
  const start = source.indexOf('routes.get("/owner/sales-performance"');
  const end = source.indexOf('routes.', start + 1);
  const route = source.slice(start, end > start ? end : undefined);

  assert.match(route, /from\("customer_returns"\)/);
  assert.match(route, /transaction:transactions!customer_returns_transaction_id_fkey!inner\(tenant_id,user_id,voided_at\)/);
  assert.match(route, /\.in\("transaction\.user_id", salesIds\)/);
  assert.match(route, /\.gte\("created_at", from\)/);
  assert.match(route, /\.lte\("created_at", to\)/);
  assert.match(route, /const linkedTx = Array.isArray\(row\.transaction\) \? row\.transaction\[0\] : row\.transaction;/);
  assert.match(route, /const salesId = linkedTx\?\.user_id;/);
  assert.doesNotMatch(route, /row\.transaction\?\.\[0\]\?\.user_id/);
  assert.match(route, /netBySales\.set\(salesId, \(netBySales\.get\(salesId\) \?\? 0\) - Number\(row\.total_refund \?\? 0\)\)/);
  assert.doesNotMatch(route, /transactionIds\.length|\.in\("transaction_id", transactionIds\)/);
  assert.doesNotMatch(route, /\.gte\("transaction\.created_at"/);
});

test("transaction summary assigns cross-location returns to the original transaction location through the summary RPC", async () => {
  const [source, migration] = await Promise.all([
    read("apps/api/src/routes/transactions.ts"),
    read("supabase/migrations/20261221010000_db_integrity_and_free_tier_rpcs.sql")
  ]);
  const start = source.indexOf('txRoutes.get("/summary"');
  const end = source.indexOf('const customerReturnSchema', start);
  const route = source.slice(start, end);

  assert.match(route, /rpc\("transactions_daily_summary_v1"/);
  assert.match(route, /p_location_id: locationId/);
  assert.match(migration, /JOIN public\.transactions AS tx[\s\S]*?tx\.location_id = p_location_id/);
  assert.match(migration, /cr\.created_at >= p_start/);
  assert.match(migration, /tx\.voided_at IS NULL/);
});

test("owner dashboard summary subtracts cash and non-cash refunds and nets returned product quantities", async () => {
  const migration = await read("supabase/migrations/20261219060000_owner_dashboard_summary_returns.sql");
  assert.match(migration, /LANGUAGE SQL\s+SECURITY DEFINER\s+SET search_path = ''/);
  assert.match(migration, /FILTER \(WHERE cr\.settlement_type = 'CASH_REFUND'\)/);
  assert.match(migration, /FILTER \(WHERE cr\.settlement_type = 'NON_CASH_REFUND'\)/);
  assert.match(migration, /GREATEST\(0,[\s\S]*?SELECT payment_cash_refund FROM returns_current/);
  assert.match(migration, /GREATEST\(0,[\s\S]*?SELECT payment_non_cash_refund FROM returns_current/);
  assert.match(migration, /cri\.transaction_item_id = ti\.id/);
  assert.match(migration, /ti\.qty - COALESCE\(returned\.qty_returned, 0\)/);
  assert.match(migration, /ti\.subtotal - COALESCE\(returned\.refund_subtotal, 0\)/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.owner_dashboard_summary_v1[\s\S]*?FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.owner_dashboard_summary_v1[\s\S]*?TO service_role/);
});

test("inventory movement labels and tones cover purchases, customer returns, and voided sales", async () => {
  const source = await read("apps/web/src/lib/labels.ts");
  assert.match(source, /PURCHASE_IN: "Pembelian Stok"/);
  assert.match(source, /CUSTOMER_RETURN: "Retur Pembeli"/);
  assert.match(source, /SALE_VOID: "Pembatalan Penjualan"/);
  assert.match(source, /value === "PURCHASE_IN" \|\| value === "CUSTOMER_RETURN"/);
  assert.match(source, /value === "TRANSFER_OUT"[\s\S]*?\? "rose" : "slate"/);
});

test("warehouse operations displays a combined inventory valuation for all visible locations", async () => {
  const source = await read("apps/web/src/components/WarehouseOperationsView.tsx");
  assert.match(source, /Total Nilai Persediaan/);
  assert.match(source, /valuation\?\.locations/);
  assert.match(source, /valuation\.total_value/);
  assert.match(source, /valuationError/);
  assert.doesNotMatch(source, /balances\.reduce\(\(sum,row\)=>sum\+Number\(row\.quantity\)\*Number\(row\.product\.cost_price/);
});
