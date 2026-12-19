import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");

test("shared AVCO helper is immutable, search-path isolated, and handles all boundary cases", async () => {
  const sql = await read("supabase/migrations/20261219160000_avco_valuation_atomic_sales_deposits.sql");
  assert.match(sql, /FUNCTION public\.recalculate_weighted_avco\([\s\S]*?RETURNS NUMERIC\(14,2\)[\s\S]*?LANGUAGE sql[\s\S]*?IMMUTABLE[\s\S]*?SET search_path = ''/);
  assert.match(sql, /p_in_unit_cost IS NULL OR p_in_qty <= 0 THEN p_old_cost/);
  assert.match(sql, /p_old_stock <= 0 THEN pg_catalog\.round\(p_in_unit_cost, 2\)/);
  assert.match(sql, /p_old_stock::NUMERIC \* COALESCE\(p_old_cost, 0\)/);
  assert.match(sql, /p_in_qty::NUMERIC \* p_in_unit_cost/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.recalculate_weighted_avco[\s\S]*?FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.recalculate_weighted_avco[\s\S]*?TO service_role/);
});

test("purchase and inbound stock functions share AVCO without breaking the legacy inbound signature", async () => {
  const sql = await read("supabase/migrations/20261219160000_avco_valuation_atomic_sales_deposits.sql");
  assert.match(sql, /FUNCTION public\.process_stock_purchase\([\s\S]*?public\.recalculate_weighted_avco\(v_old_stock, v_old_cost, v_qty_base, v_unit_cost_base\)/);
  assert.match(sql, /FUNCTION public\.process_stock_inbound\([\s\S]*?p_user_id UUID\s*\)\s*RETURNS JSONB/);
  assert.match(sql, /p_qty_input, p_use_purchase_unit, p_notes, p_user_id, NULL::NUMERIC/);
  assert.match(sql, /p_user_id UUID,\s*p_unit_cost NUMERIC\s*\) RETURNS JSONB/);
  assert.doesNotMatch(sql, /p_unit_cost NUMERIC DEFAULT NULL/);
  assert.match(sql, /PERFORM public\.assert_active_subscription\(p_tenant_id, FALSE\)/);
  assert.match(sql, /v_unit_cost_input := v_item\.unit_cost;[\s\S]*?IF v_unit_cost_input IS NOT NULL AND v_unit_cost_input <= 0 THEN[\s\S]*?Detail barang pembelian tidak valid/);
  assert.match(sql, /v_unit_cost_base := CASE WHEN COALESCE\(p_use_purchase_unit, FALSE\) THEN p_unit_cost \/ v_conversion ELSE p_unit_cost END/);
  assert.match(sql, /INSERT INTO public\.location_stocks[\s\S]*?VALUES \(p_tenant_id, p_location_id, p_product_id, 0,[\s\S]*?ON CONFLICT \(location_id, product_id\) DO NOTHING[\s\S]*?SELECT s\.quantity INTO v_balance[\s\S]*?FOR UPDATE[\s\S]*?v_balance::BIGINT \+ v_qty > 2147483647[\s\S]*?Saldo stok melebihi batas penyimpanan/);
  assert.match(sql, /public\.recalculate_weighted_avco\(v_old_stock, v_old_cost, v_qty, v_unit_cost_base\)/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.process_stock_inbound\(UUID, UUID, UUID, INTEGER, BOOLEAN, TEXT, UUID\) FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.process_stock_inbound\(UUID, UUID, UUID, INTEGER, BOOLEAN, TEXT, UUID\) TO service_role/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.process_stock_inbound\(UUID, UUID, UUID, INTEGER, BOOLEAN, TEXT, UUID, NUMERIC\) FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.process_stock_inbound\(UUID, UUID, UUID, INTEGER, BOOLEAN, TEXT, UUID, NUMERIC\) TO service_role/);
});

test("customer returns preserve original HPP snapshot and restore weighted AVCO", async () => {
  const sql = await read("supabase/migrations/20261219160000_avco_valuation_atomic_sales_deposits.sql");
  assert.match(sql, /SELECT t\.is_suspended INTO v_suspended FROM public\.tenants t WHERE t\.id = p_tenant_id FOR SHARE[\s\S]*?PERFORM public\.assert_active_subscription\(p_tenant_id, FALSE\)/);
  assert.match(sql, /FOR v_item IN[\s\S]*?jsonb_array_elements\(p_items\)[\s\S]*?ORDER BY \(e\.value->>'transaction_item_id'\)::UUID/);
  assert.match(sql, /v_ti\.selling_price, v_ti\.cost_price_snapshot/);
  assert.match(sql, /SELECT COALESCE\(pg_catalog\.sum\(s\.quantity\), 0\)::BIGINT INTO v_old_stock/);
  assert.match(sql, /WHERE public\.location_stocks\.tenant_id = EXCLUDED\.tenant_id[\s\S]*?RETURNING quantity INTO v_balance;[\s\S]*?IF v_balance IS NULL THEN RAISE EXCEPTION 'Data stok tidak konsisten dengan tenant.'/);
  assert.match(sql, /v_ti\.cost_price_snapshot IS NOT NULL AND v_ti\.cost_price_snapshot >= 0\s+UPDATE public\.products[\s\S]*?recalculate_weighted_avco\(v_old_stock, v_old_cost, v_qty, v_ti\.cost_price_snapshot\)/);
  assert.doesNotMatch(sql, /v_ti\.cost_price_snapshot >= 0 AND v_old_stock > 0/);
  assert.match(sql, /public\.recalculate_weighted_avco\(v_old_stock, v_old_cost, v_qty, v_ti\.cost_price_snapshot\)/);
});

test("inventory valuation is complete, location-granular, and separates Sales from other locations", async () => {
  const sql = await read("supabase/migrations/20261219160000_avco_valuation_atomic_sales_deposits.sql");
  assert.match(sql, /FUNCTION public\.inventory_valuation_summary_v1\(p_tenant_id UUID\)[\s\S]*?RETURNS JSONB[\s\S]*?SECURITY DEFINER SET search_path = ''/);
  assert.match(sql, /s\.quantity::NUMERIC \* COALESCE\(p\.cost_price, 0\)/);
  assert.match(sql, /LEFT JOIN public\.location_stocks/);
  assert.match(sql, /'total_value'/);
  assert.match(sql, /'sales_value'[\s\S]*?location_type = 'SALES_AGENT'/);
  assert.match(sql, /'non_sales_value'[\s\S]*?location_type IS DISTINCT FROM 'SALES_AGENT'/);
  assert.match(sql, /'locations'[\s\S]*?'inventory_value'/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.inventory_valuation_summary_v1\(UUID\) FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.inventory_valuation_summary_v1\(UUID\) TO service_role/);
});

test("Sales deposit RPC locks the tenant-user-Jakarta-day key and commits calculations and upsert atomically", async () => {
  const sql = await read("supabase/migrations/20261219160000_avco_valuation_atomic_sales_deposits.sql");
  assert.match(sql, /FUNCTION public\.submit_sales_deposit_v1\(\s*p_tenant_id UUID, p_user_id UUID, p_location_id UUID, p_deposit_amount NUMERIC, p_notes TEXT\s*\)\s*RETURNS JSONB[\s\S]*?SECURITY DEFINER SET search_path = ''/);
  assert.match(sql, /pg_advisory_xact_lock\(pg_catalog\.hashtextextended\([\s\S]*?p_tenant_id::TEXT \|\| ':' \|\| p_user_id::TEXT \|\| ':' \|\| v_today::TEXT/);
  assert.match(sql, /AT TIME ZONE 'Asia\/Jakarta'/);
  assert.match(sql, /t\.voided_at IS NULL/);
  assert.match(sql, /cr\.settlement_type = 'CASH_REFUND'/);
  assert.match(sql, /cr\.settlement_type = 'NON_CASH_REFUND'/);
  assert.match(sql, /JOIN public\.transactions t ON t\.id = cr\.transaction_id AND t\.tenant_id = cr\.tenant_id/);
  assert.match(sql, /COALESCE\(pg_catalog\.sum\(t\.total_amount\) FILTER \(WHERE t\.payment_method = 'CASH'\), 0\),[\s\S]*?INTO v_cash_sales, v_non_cash_sales/);
  assert.doesNotMatch(sql, /COALESCE\(t\.cash_received,\s*t\.total_amount\)/);
  assert.match(sql, /SELECT t\.is_suspended INTO v_suspended FROM public\.tenants t WHERE t\.id = p_tenant_id FOR SHARE/);
  assert.match(sql, /PERFORM public\.assert_active_subscription\(p_tenant_id, TRUE\)/);
  assert.match(sql, /SELECT u\.role, u\.assigned_location_id INTO v_role, v_assigned_location_id/);
  assert.match(sql, /v_assigned_location_id IS DISTINCT FROM p_location_id/);
  assert.match(sql, /v_cash_received := GREATEST\(0, v_cash_sales - v_cash_refunds\)/);
  assert.match(sql, /v_non_cash_received := GREATEST\(0, v_non_cash_sales - v_non_cash_refunds\)/);
  assert.match(sql, /IF p_deposit_amount > v_cash_received THEN/);
  assert.match(sql, /v_existing\.status <> 'NEEDS_CORRECTION'/);
  assert.match(sql, /UPDATE public\.sales_deposits[\s\S]*?status = 'PENDING'/);
  assert.match(sql, /INSERT INTO public\.sales_deposits/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.submit_sales_deposit_v1\(UUID, UUID, UUID, NUMERIC, TEXT\) FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.submit_sales_deposit_v1\(UUID, UUID, UUID, NUMERIC, TEXT\) TO service_role/);
});
