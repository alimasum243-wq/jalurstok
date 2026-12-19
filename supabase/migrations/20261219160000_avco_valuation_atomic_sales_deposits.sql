-- JalurStok: shared AVCO, complete inventory valuation, and atomic Sales deposits.
-- Additive function replacement only. Do not execute this migration against production
-- as part of development or CI. Apply only through an explicitly approved release process.

CREATE OR REPLACE FUNCTION public.recalculate_weighted_avco(
  p_old_stock BIGINT,
  p_old_cost NUMERIC,
  p_in_qty BIGINT,
  p_in_unit_cost NUMERIC
) RETURNS NUMERIC(14,2)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $function$
  SELECT CASE
    WHEN p_in_unit_cost IS NULL OR p_in_qty <= 0 THEN p_old_cost::NUMERIC(14,2)
    WHEN p_old_stock <= 0 THEN pg_catalog.round(p_in_unit_cost, 2)::NUMERIC(14,2)
    ELSE pg_catalog.round(
      ((p_old_stock::NUMERIC * COALESCE(p_old_cost, 0))
        + (p_in_qty::NUMERIC * p_in_unit_cost))
      / (p_old_stock + p_in_qty), 2
    )::NUMERIC(14,2)
  END;
$function$;

REVOKE ALL ON FUNCTION public.recalculate_weighted_avco(BIGINT, NUMERIC, BIGINT, NUMERIC)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recalculate_weighted_avco(BIGINT, NUMERIC, BIGINT, NUMERIC)
  TO service_role;

CREATE OR REPLACE FUNCTION public.process_stock_purchase(
  p_tenant_id UUID, p_location_id UUID, p_supplier_id UUID,
  p_supplier_invoice TEXT, p_notes TEXT, p_items JSONB, p_user_id UUID
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_role TEXT; v_suspended BOOLEAN; v_location_locked BOOLEAN; v_purchase_id UUID;
  v_item RECORD; v_conversion INTEGER; v_purchase_unit TEXT; v_product_active BOOLEAN;
  v_old_cost NUMERIC(14,2); v_old_stock BIGINT; v_new_balance INTEGER;
  v_qty_base BIGINT; v_unit_cost_input NUMERIC(14,2); v_unit_cost_base NUMERIC(18,6);
  v_subtotal NUMERIC(14,2); v_total_cost NUMERIC(14,2) := 0; v_item_count INTEGER := 0;
BEGIN
  IF p_tenant_id IS NULL OR p_location_id IS NULL OR p_user_id IS NULL
    OR p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array'
    OR pg_catalog.jsonb_array_length(p_items) < 1 OR pg_catalog.jsonb_array_length(p_items) > 200
    OR (p_supplier_invoice IS NOT NULL AND pg_catalog.length(p_supplier_invoice) > 80)
    OR (p_notes IS NOT NULL AND pg_catalog.length(p_notes) > 2000) THEN
    RAISE EXCEPTION 'Data pembelian tidak valid.';
  END IF;
  SELECT t.is_suspended INTO v_suspended FROM public.tenants t WHERE t.id = p_tenant_id FOR SHARE;
  IF v_suspended IS DISTINCT FROM FALSE THEN RAISE EXCEPTION 'Usaha tidak ditemukan atau sedang ditangguhkan.'; END IF;
  PERFORM public.assert_active_subscription(p_tenant_id, FALSE);
  SELECT u.role INTO v_role FROM public.users u
    WHERE u.id = p_user_id AND u.tenant_id = p_tenant_id AND u.is_active = TRUE FOR SHARE;
  IF v_role IS NULL OR v_role NOT IN ('OWNER', 'WAREHOUSE_ADMIN') THEN RAISE EXCEPTION 'Pengguna tidak berhak mencatat pembelian.'; END IF;
  SELECT l.is_locked INTO v_location_locked FROM public.locations l
    WHERE l.id = p_location_id AND l.tenant_id = p_tenant_id FOR UPDATE;
  IF v_location_locked IS NULL THEN RAISE EXCEPTION 'Lokasi penerima tidak ditemukan dalam tenant.'; END IF;
  IF v_location_locked THEN RAISE EXCEPTION 'Lokasi penerima sedang dikunci.'; END IF;
  IF p_supplier_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.suppliers s WHERE s.id = p_supplier_id AND s.tenant_id = p_tenant_id AND s.is_active = TRUE
  ) THEN RAISE EXCEPTION 'Pemasok tidak ditemukan atau tidak aktif.'; END IF;
  INSERT INTO public.stock_purchases (tenant_id, location_id, supplier_id, supplier_invoice, notes, created_by)
  VALUES (p_tenant_id, p_location_id, p_supplier_id, NULLIF(pg_catalog.btrim(p_supplier_invoice), ''),
    NULLIF(pg_catalog.btrim(p_notes), ''), p_user_id) RETURNING id INTO v_purchase_id;
  FOR v_item IN
    SELECT item.product_id, item.qty_input, COALESCE(item.use_purchase_unit, FALSE) use_purchase_unit, item.unit_cost
    FROM pg_catalog.jsonb_to_recordset(p_items) AS item(product_id UUID, qty_input INTEGER, use_purchase_unit BOOLEAN, unit_cost NUMERIC)
    ORDER BY item.product_id
  LOOP
    v_item_count := v_item_count + 1;
    IF v_item.product_id IS NULL OR v_item.qty_input IS NULL OR v_item.qty_input < 1 OR v_item.qty_input > 1000000
      OR (v_item.unit_cost IS NOT NULL AND (v_item.unit_cost <= 0 OR v_item.unit_cost > 999999999999.99)) THEN
      RAISE EXCEPTION 'Detail barang pembelian tidak valid.';
    END IF;
    SELECT p.conversion_rate, p.purchase_unit, p.is_active, p.cost_price
      INTO v_conversion, v_purchase_unit, v_product_active, v_old_cost
      FROM public.products p WHERE p.id = v_item.product_id AND p.tenant_id = p_tenant_id FOR UPDATE;
    IF v_conversion IS NULL OR v_product_active IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'Produk pembelian tidak ditemukan atau tidak aktif.'; END IF;
    IF v_item.use_purchase_unit AND NULLIF(pg_catalog.btrim(v_purchase_unit), '') IS NULL THEN RAISE EXCEPTION 'Produk ini tidak memiliki satuan pembelian.'; END IF;
    v_qty_base := v_item.qty_input::BIGINT * CASE WHEN v_item.use_purchase_unit THEN v_conversion::BIGINT ELSE 1::BIGINT END;
    IF v_qty_base < 1 OR v_qty_base > 2147483647 THEN RAISE EXCEPTION 'Jumlah hasil konversi melebihi batas penyimpanan.'; END IF;
    v_unit_cost_input := v_item.unit_cost;
    IF v_unit_cost_input IS NOT NULL AND v_unit_cost_input <= 0 THEN
      RAISE EXCEPTION 'Detail barang pembelian tidak valid.';
    END IF;
    v_unit_cost_base := CASE WHEN v_unit_cost_input IS NULL THEN NULL
      WHEN v_item.use_purchase_unit THEN v_unit_cost_input / v_conversion ELSE v_unit_cost_input END;
    v_subtotal := CASE WHEN v_unit_cost_base IS NULL THEN NULL ELSE (v_qty_base * v_unit_cost_base)::NUMERIC(14,2) END;
    INSERT INTO public.location_stocks (tenant_id, location_id, product_id, quantity, updated_at)
      VALUES (p_tenant_id, p_location_id, v_item.product_id, 0, pg_catalog.now())
      ON CONFLICT (location_id, product_id) DO NOTHING;
    SELECT s.quantity INTO v_new_balance FROM public.location_stocks s
      WHERE s.tenant_id = p_tenant_id AND s.location_id = p_location_id AND s.product_id = v_item.product_id FOR UPDATE;
    IF v_new_balance IS NULL OR v_new_balance::BIGINT + v_qty_base > 2147483647 THEN RAISE EXCEPTION 'Saldo stok melebihi batas penyimpanan.'; END IF;
    UPDATE public.location_stocks s SET quantity = s.quantity + v_qty_base::INTEGER, updated_at = pg_catalog.now()
      WHERE s.tenant_id = p_tenant_id AND s.location_id = p_location_id AND s.product_id = v_item.product_id
      RETURNING s.quantity INTO v_new_balance;
    INSERT INTO public.stock_purchase_items (purchase_id, product_id, qty_input, use_purchase_unit, qty_base, unit_cost_base, subtotal)
      VALUES (v_purchase_id, v_item.product_id, v_item.qty_input, v_item.use_purchase_unit, v_qty_base::INTEGER, v_unit_cost_base, v_subtotal);
    INSERT INTO public.stock_ledgers (tenant_id, location_id, product_id, reference_type, reference_id, qty_change, balance_after, notes, created_by)
      VALUES (p_tenant_id, p_location_id, v_item.product_id, 'PURCHASE_IN', v_purchase_id, v_qty_base::INTEGER, v_new_balance, 'Pembelian stok', p_user_id);
    IF v_unit_cost_base IS NOT NULL AND v_unit_cost_base > 0 THEN
      SELECT COALESCE(pg_catalog.sum(s.quantity), 0)::BIGINT INTO v_old_stock
        FROM public.location_stocks s WHERE s.tenant_id = p_tenant_id AND s.product_id = v_item.product_id;
      v_old_stock := GREATEST(0, v_old_stock - v_qty_base);
      UPDATE public.products p SET cost_price = public.recalculate_weighted_avco(v_old_stock, v_old_cost, v_qty_base, v_unit_cost_base)
        WHERE p.id = v_item.product_id AND p.tenant_id = p_tenant_id;
    END IF;
    IF v_subtotal IS NOT NULL THEN v_total_cost := v_total_cost + v_subtotal; END IF;
  END LOOP;
  IF v_item_count < 1 THEN RAISE EXCEPTION 'Pembelian harus memiliki minimal satu barang.'; END IF;
  UPDATE public.stock_purchases p SET total_cost = v_total_cost WHERE p.id = v_purchase_id AND p.tenant_id = p_tenant_id;
  RETURN pg_catalog.jsonb_build_object('purchase_id', v_purchase_id, 'item_count', v_item_count, 'total_cost', v_total_cost);
END;
$function$;
REVOKE ALL ON FUNCTION public.process_stock_purchase(UUID, UUID, UUID, TEXT, TEXT, JSONB, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_stock_purchase(UUID, UUID, UUID, TEXT, TEXT, JSONB, UUID) TO service_role;

-- Keep the original seven-argument RPC for existing callers; it delegates to the
-- eight-argument overload with a NULL unit cost.
CREATE OR REPLACE FUNCTION public.process_stock_inbound(
  p_tenant_id UUID, p_location_id UUID, p_product_id UUID,
  p_qty_input INTEGER, p_use_purchase_unit BOOLEAN, p_notes TEXT, p_user_id UUID
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
BEGIN
  RETURN public.process_stock_inbound(p_tenant_id, p_location_id, p_product_id,
    p_qty_input, p_use_purchase_unit, p_notes, p_user_id, NULL::NUMERIC);
END;
$function$;

CREATE OR REPLACE FUNCTION public.process_stock_inbound(
  p_tenant_id UUID, p_location_id UUID, p_product_id UUID,
  p_qty_input INTEGER, p_use_purchase_unit BOOLEAN, p_notes TEXT, p_user_id UUID,
  p_unit_cost NUMERIC
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_role TEXT; v_suspended BOOLEAN; v_locked BOOLEAN; v_conversion INTEGER; v_active BOOLEAN;
  v_old_cost NUMERIC(14,2); v_old_stock BIGINT; v_qty BIGINT; v_balance INTEGER;
  v_unit_cost_base NUMERIC(18,6);
BEGIN
  IF p_qty_input IS NULL OR p_qty_input < 1 OR p_qty_input > 1000000 THEN RAISE EXCEPTION 'Jumlah stok tidak valid.'; END IF;
  IF p_unit_cost IS NOT NULL AND (p_unit_cost <= 0 OR p_unit_cost > 999999999999.99) THEN RAISE EXCEPTION 'HPP stok masuk tidak valid.'; END IF;
  SELECT t.is_suspended INTO v_suspended FROM public.tenants t WHERE t.id = p_tenant_id FOR SHARE;
  IF v_suspended IS DISTINCT FROM FALSE THEN RAISE EXCEPTION 'Usaha tidak ditemukan atau sedang ditangguhkan.'; END IF;
  PERFORM public.assert_active_subscription(p_tenant_id, FALSE);
  SELECT u.role INTO v_role FROM public.users u WHERE u.id = p_user_id AND u.tenant_id = p_tenant_id AND u.is_active = TRUE FOR SHARE;
  IF v_role IS NULL OR v_role NOT IN ('OWNER', 'WAREHOUSE_ADMIN') THEN RAISE EXCEPTION 'Pengguna tidak berhak menambah stok.'; END IF;
  SELECT l.is_locked INTO v_locked FROM public.locations l WHERE l.id = p_location_id AND l.tenant_id = p_tenant_id FOR UPDATE;
  IF v_locked IS NULL THEN RAISE EXCEPTION 'Lokasi stok tidak ditemukan.'; END IF;
  IF v_locked THEN RAISE EXCEPTION 'Lokasi stok sedang dikunci.'; END IF;
  SELECT p.conversion_rate, p.is_active, p.cost_price INTO v_conversion, v_active, v_old_cost
    FROM public.products p WHERE p.id = p_product_id AND p.tenant_id = p_tenant_id FOR UPDATE;
  IF v_conversion IS NULL OR v_active IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'Produk tidak ditemukan atau tidak aktif.'; END IF;
  v_qty := p_qty_input::BIGINT * CASE WHEN COALESCE(p_use_purchase_unit, FALSE) THEN v_conversion::BIGINT ELSE 1::BIGINT END;
  IF v_qty > 2147483647 THEN RAISE EXCEPTION 'Jumlah stok hasil konversi melebihi batas penyimpanan.'; END IF;
  SELECT COALESCE(pg_catalog.sum(s.quantity), 0)::BIGINT INTO v_old_stock
    FROM public.location_stocks s WHERE s.tenant_id = p_tenant_id AND s.product_id = p_product_id;
  INSERT INTO public.location_stocks (tenant_id, location_id, product_id, quantity, updated_at)
    VALUES (p_tenant_id, p_location_id, p_product_id, 0, pg_catalog.now())
    ON CONFLICT (location_id, product_id) DO NOTHING;
  SELECT s.quantity INTO v_balance FROM public.location_stocks s
    WHERE s.tenant_id = p_tenant_id AND s.location_id = p_location_id AND s.product_id = p_product_id FOR UPDATE;
  IF v_balance IS NULL THEN RAISE EXCEPTION 'Data stok tidak konsisten dengan tenant.'; END IF;
  IF v_balance::BIGINT + v_qty > 2147483647 THEN RAISE EXCEPTION 'Saldo stok melebihi batas penyimpanan.'; END IF;
  UPDATE public.location_stocks s SET quantity = s.quantity + v_qty::INTEGER, updated_at = pg_catalog.now()
    WHERE s.tenant_id = p_tenant_id AND s.location_id = p_location_id AND s.product_id = p_product_id
    RETURNING s.quantity INTO v_balance;
  INSERT INTO public.stock_ledgers (tenant_id, location_id, product_id, reference_type, qty_change, balance_after, notes, created_by)
    VALUES (p_tenant_id, p_location_id, p_product_id, 'INBOUND', v_qty::INTEGER, v_balance,
      COALESCE(NULLIF(pg_catalog.btrim(p_notes), ''), 'Stok masuk'), p_user_id);
  IF p_unit_cost > 0 THEN
    v_unit_cost_base := CASE WHEN COALESCE(p_use_purchase_unit, FALSE) THEN p_unit_cost / v_conversion ELSE p_unit_cost END;
    UPDATE public.products p SET cost_price = public.recalculate_weighted_avco(v_old_stock, v_old_cost, v_qty, v_unit_cost_base)
      WHERE p.id = p_product_id AND p.tenant_id = p_tenant_id;
  END IF;
  RETURN pg_catalog.jsonb_build_object('added_base_qty', v_qty, 'balance_after', v_balance);
END;
$function$;
REVOKE ALL ON FUNCTION public.process_stock_inbound(UUID, UUID, UUID, INTEGER, BOOLEAN, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_stock_inbound(UUID, UUID, UUID, INTEGER, BOOLEAN, TEXT, UUID) TO service_role;
REVOKE ALL ON FUNCTION public.process_stock_inbound(UUID, UUID, UUID, INTEGER, BOOLEAN, TEXT, UUID, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_stock_inbound(UUID, UUID, UUID, INTEGER, BOOLEAN, TEXT, UUID, NUMERIC) TO service_role;

CREATE OR REPLACE FUNCTION public.process_customer_return(
  p_tenant_id UUID, p_user_id UUID, p_transaction_id UUID, p_return_location_id UUID,
  p_reason TEXT, p_items JSONB, p_settlement_type TEXT, p_refund_payment_method TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_tx public.transactions%ROWTYPE; v_user public.users%ROWTYPE; v_return_id UUID;
  v_suspended BOOLEAN;
  v_item JSONB; v_ti public.transaction_items%ROWTYPE; v_qty INTEGER; v_already_returned INTEGER;
  v_balance INTEGER; v_old_stock BIGINT; v_old_cost NUMERIC(14,2);
  v_refund NUMERIC(14,2) := 0; v_count INTEGER := 0;
BEGIN
  IF p_tenant_id IS NULL OR p_user_id IS NULL OR p_transaction_id IS NULL OR p_return_location_id IS NULL
    OR p_reason IS NULL OR pg_catalog.length(pg_catalog.btrim(p_reason)) NOT BETWEEN 1 AND 500
    OR p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array'
    OR pg_catalog.jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Data retur tidak valid.';
  END IF;
  SELECT t.is_suspended INTO v_suspended FROM public.tenants t WHERE t.id = p_tenant_id FOR SHARE;
  IF v_suspended IS DISTINCT FROM FALSE THEN RAISE EXCEPTION 'Usaha tidak ditemukan atau sedang ditangguhkan.'; END IF;
  PERFORM public.assert_active_subscription(p_tenant_id, FALSE);
  SELECT * INTO v_user FROM public.users u WHERE u.id = p_user_id AND u.tenant_id = p_tenant_id AND u.is_active = TRUE;
  IF NOT FOUND OR v_user.role NOT IN ('OWNER', 'WAREHOUSE_ADMIN', 'CASHIER') THEN RAISE EXCEPTION 'Pengguna tidak berwenang membuat retur.'; END IF;
  IF v_user.role <> 'OWNER' AND v_user.assigned_location_id IS DISTINCT FROM p_return_location_id THEN RAISE EXCEPTION 'Lokasi retur tidak sesuai penugasan pengguna.'; END IF;
  SELECT * INTO v_tx FROM public.transactions t WHERE t.id = p_transaction_id AND t.tenant_id = p_tenant_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transaksi tidak ditemukan pada usaha ini.'; END IF;
  IF v_tx.voided_at IS NOT NULL THEN RAISE EXCEPTION 'Transaksi yang dibatalkan tidak dapat diretur.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.locations l WHERE l.id = p_return_location_id AND l.tenant_id = p_tenant_id AND l.is_locked = FALSE) THEN
    RAISE EXCEPTION 'Lokasi retur tidak valid atau sedang dikunci.';
  END IF;
  IF p_settlement_type NOT IN ('CASH_REFUND', 'NON_CASH_REFUND', 'EXCHANGE') OR NOT (
    (p_settlement_type = 'CASH_REFUND' AND p_refund_payment_method = 'CASH') OR
    (p_settlement_type = 'NON_CASH_REFUND' AND p_refund_payment_method = 'NON_CASH') OR
    (p_settlement_type = 'EXCHANGE' AND p_refund_payment_method IS NULL)) THEN
    RAISE EXCEPTION 'Jenis penyelesaian retur dan metode pengembalian dana tidak konsisten.';
  END IF;
  INSERT INTO public.customer_returns (tenant_id, transaction_id, return_location_id, reason, settlement_type, refund_payment_method, created_by)
    VALUES (p_tenant_id, p_transaction_id, p_return_location_id, pg_catalog.btrim(p_reason), p_settlement_type, p_refund_payment_method, p_user_id)
    RETURNING id INTO v_return_id;
  FOR v_item IN
    SELECT e.value
    FROM pg_catalog.jsonb_array_elements(p_items) AS e(value)
    ORDER BY e.value->>'transaction_item_id'
  LOOP
    IF pg_catalog.jsonb_typeof(v_item) <> 'object' OR COALESCE(v_item->>'transaction_item_id', '') = ''
      OR COALESCE(v_item->>'qty', '') !~ '^[0-9]+$' THEN RAISE EXCEPTION 'Item retur tidak valid.'; END IF;
    v_qty := (v_item->>'qty')::INTEGER;
    IF v_qty <= 0 THEN RAISE EXCEPTION 'Jumlah retur harus lebih dari nol.'; END IF;
    SELECT ti.* INTO v_ti FROM public.transaction_items ti
      WHERE ti.id = (v_item->>'transaction_item_id')::UUID AND ti.transaction_id = p_transaction_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Item tidak termasuk dalam transaksi asal.'; END IF;
    SELECT COALESCE(pg_catalog.sum(cri.qty), 0)::INTEGER INTO v_already_returned
      FROM public.customer_return_items cri JOIN public.customer_returns cr ON cr.id = cri.return_id
      WHERE cr.tenant_id = p_tenant_id AND cr.transaction_id = p_transaction_id AND cri.transaction_item_id = v_ti.id;
    IF v_qty > (v_ti.qty - v_already_returned) THEN RAISE EXCEPTION 'Jumlah retur melebihi sisa barang yang belum diretur.'; END IF;
    INSERT INTO public.customer_return_items (return_id, transaction_item_id, product_id, qty, selling_price_snapshot, cost_price_snapshot, refund_subtotal)
      VALUES (v_return_id, v_ti.id, v_ti.product_id, v_qty, v_ti.selling_price, v_ti.cost_price_snapshot, pg_catalog.round(v_ti.selling_price * v_qty, 2));
    SELECT p.cost_price INTO v_old_cost FROM public.products p WHERE p.id = v_ti.product_id AND p.tenant_id = p_tenant_id FOR UPDATE;
    SELECT COALESCE(pg_catalog.sum(s.quantity), 0)::BIGINT INTO v_old_stock
      FROM public.location_stocks s WHERE s.tenant_id = p_tenant_id AND s.product_id = v_ti.product_id;
    INSERT INTO public.location_stocks (tenant_id, location_id, product_id, quantity)
      VALUES (p_tenant_id, p_return_location_id, v_ti.product_id, v_qty)
      ON CONFLICT (location_id, product_id)
      DO UPDATE SET quantity = public.location_stocks.quantity + EXCLUDED.quantity, updated_at = pg_catalog.now()
      WHERE public.location_stocks.tenant_id = EXCLUDED.tenant_id
      RETURNING quantity INTO v_balance;
    IF v_balance IS NULL THEN RAISE EXCEPTION 'Data stok tidak konsisten dengan tenant.'; END IF;
    IF v_ti.cost_price_snapshot IS NOT NULL AND v_ti.cost_price_snapshot >= 0 THEN
      UPDATE public.products p SET cost_price = public.recalculate_weighted_avco(v_old_stock, v_old_cost, v_qty, v_ti.cost_price_snapshot)
        WHERE p.id = v_ti.product_id AND p.tenant_id = p_tenant_id;
    END IF;
    INSERT INTO public.stock_ledgers (tenant_id, location_id, product_id, reference_type, reference_id, qty_change, balance_after, notes, created_by)
      VALUES (p_tenant_id, p_return_location_id, v_ti.product_id, 'CUSTOMER_RETURN', v_return_id, v_qty, v_balance, 'Retur pembeli: ' || pg_catalog.btrim(p_reason), p_user_id);
    v_refund := v_refund + pg_catalog.round(v_ti.selling_price * v_qty, 2);
    v_count := v_count + 1;
  END LOOP;
  IF v_count = 0 THEN RAISE EXCEPTION 'Pilih minimal satu item retur.'; END IF;
  UPDATE public.customer_returns SET total_refund = v_refund WHERE id = v_return_id AND tenant_id = p_tenant_id;
  INSERT INTO public.tenant_audit_logs (tenant_id, actor_user_id, action, entity_type, entity_id, summary, metadata)
    VALUES (p_tenant_id, p_user_id, 'CUSTOMER_RETURN_CREATED', 'customer_return', v_return_id,
      'Retur pembeli untuk nota ' || v_tx.invoice_number || ' berhasil dicatat.',
      pg_catalog.jsonb_build_object('transaction_id', p_transaction_id, 'invoice_number', v_tx.invoice_number,
        'return_location_id', p_return_location_id, 'reason', pg_catalog.btrim(p_reason),
        'settlement_type', p_settlement_type, 'refund_payment_method', p_refund_payment_method,
        'total_refund', v_refund, 'item_count', v_count));
  RETURN pg_catalog.jsonb_build_object('return_id', v_return_id, 'transaction_id', p_transaction_id,
    'invoice_number', v_tx.invoice_number, 'total_refund', v_refund, 'item_count', v_count,
    'settlement_type', p_settlement_type, 'refund_payment_method', p_refund_payment_method);
END;
$function$;
REVOKE ALL ON FUNCTION public.process_customer_return(UUID, UUID, UUID, UUID, TEXT, JSONB, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_customer_return(UUID, UUID, UUID, UUID, TEXT, JSONB, TEXT, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.inventory_valuation_summary_v1(p_tenant_id UUID)
RETURNS JSONB
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $function$
  WITH location_totals AS (
    SELECT l.id AS location_id, l.name AS location_name, l.type AS location_type,
      COALESCE(pg_catalog.sum(s.quantity::NUMERIC * COALESCE(p.cost_price, 0)), 0)::NUMERIC(18,2) AS inventory_value,
      COALESCE(pg_catalog.sum(s.quantity), 0)::BIGINT AS quantity
    FROM public.locations l
    LEFT JOIN public.location_stocks s ON s.tenant_id = p_tenant_id AND s.location_id = l.id
    LEFT JOIN public.products p ON p.id = s.product_id AND p.tenant_id = p_tenant_id
    WHERE l.tenant_id = p_tenant_id
    GROUP BY l.id, l.name, l.type
  )
  SELECT pg_catalog.jsonb_build_object(
    'total_value', COALESCE(pg_catalog.sum(inventory_value), 0),
    'sales_value', COALESCE(pg_catalog.sum(inventory_value) FILTER (WHERE location_type = 'SALES_AGENT'), 0),
    'non_sales_value', COALESCE(pg_catalog.sum(inventory_value) FILTER (WHERE location_type IS DISTINCT FROM 'SALES_AGENT'), 0),
    'locations', COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'location_id', location_id, 'location_name', location_name, 'location_type', location_type,
      'quantity', quantity, 'inventory_value', inventory_value
    ) ORDER BY location_name), '[]'::JSONB)
  ) FROM location_totals;
$function$;
REVOKE ALL ON FUNCTION public.inventory_valuation_summary_v1(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_valuation_summary_v1(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.submit_sales_deposit_v1(
  p_tenant_id UUID, p_user_id UUID, p_location_id UUID, p_deposit_amount NUMERIC, p_notes TEXT
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_today DATE := (pg_catalog.now() AT TIME ZONE 'Asia/Jakarta')::DATE;
  v_start TIMESTAMPTZ; v_end TIMESTAMPTZ; v_role TEXT; v_assigned_location_id UUID;
  v_suspended BOOLEAN; v_existing public.sales_deposits%ROWTYPE;
  v_cash_sales NUMERIC(14,2) := 0; v_non_cash_sales NUMERIC(14,2) := 0;
  v_cash_refunds NUMERIC(14,2) := 0; v_non_cash_refunds NUMERIC(14,2) := 0;
  v_cash_received NUMERIC(14,2) := 0; v_non_cash_received NUMERIC(14,2) := 0;
  v_deposit_id UUID;
BEGIN
  IF p_tenant_id IS NULL OR p_user_id IS NULL OR p_location_id IS NULL
    OR p_deposit_amount IS NULL OR p_deposit_amount < 0 OR p_deposit_amount > 999999999999.99
    OR (p_notes IS NOT NULL AND pg_catalog.length(p_notes) > 2000) THEN
    RAISE EXCEPTION 'Jumlah setoran tidak valid.';
  END IF;
  SELECT t.is_suspended INTO v_suspended FROM public.tenants t WHERE t.id = p_tenant_id FOR SHARE;
  IF v_suspended IS DISTINCT FROM FALSE THEN RAISE EXCEPTION 'Usaha tidak ditemukan atau sedang ditangguhkan.'; END IF;
  PERFORM public.assert_active_subscription(p_tenant_id, TRUE);
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_tenant_id::TEXT || ':' || p_user_id::TEXT || ':' || v_today::TEXT, 0
  ));
  SELECT u.role, u.assigned_location_id INTO v_role, v_assigned_location_id FROM public.users u
    WHERE u.id = p_user_id AND u.tenant_id = p_tenant_id AND u.is_active = TRUE FOR SHARE;
  IF v_role IS DISTINCT FROM 'SALES' THEN RAISE EXCEPTION 'Hanya Sales aktif yang dapat mengirim setoran.'; END IF;
  IF v_assigned_location_id IS DISTINCT FROM p_location_id THEN RAISE EXCEPTION 'Lokasi setoran tidak sesuai penugasan Sales.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.locations l WHERE l.id = p_location_id AND l.tenant_id = p_tenant_id AND l.type = 'SALES_AGENT') THEN
    RAISE EXCEPTION 'Lokasi Sales tidak valid.';
  END IF;
  v_start := v_today::TIMESTAMP AT TIME ZONE 'Asia/Jakarta';
  v_end := (v_today + 1)::TIMESTAMP AT TIME ZONE 'Asia/Jakarta';
  SELECT
    COALESCE(pg_catalog.sum(t.total_amount) FILTER (WHERE t.payment_method = 'CASH'), 0),
    COALESCE(pg_catalog.sum(t.total_amount) FILTER (WHERE t.payment_method <> 'CASH'), 0)
    INTO v_cash_sales, v_non_cash_sales
  FROM public.transactions t
  WHERE t.tenant_id = p_tenant_id AND t.location_id = p_location_id AND t.user_id = p_user_id
    AND t.voided_at IS NULL AND t.created_at >= v_start AND t.created_at < v_end;
  SELECT
    COALESCE(pg_catalog.sum(cr.total_refund) FILTER (WHERE cr.settlement_type = 'CASH_REFUND'), 0),
    COALESCE(pg_catalog.sum(cr.total_refund) FILTER (WHERE cr.settlement_type = 'NON_CASH_REFUND'), 0)
    INTO v_cash_refunds, v_non_cash_refunds
  FROM public.customer_returns cr
  JOIN public.transactions t ON t.id = cr.transaction_id AND t.tenant_id = cr.tenant_id
  WHERE cr.tenant_id = p_tenant_id AND t.location_id = p_location_id AND t.user_id = p_user_id
    AND t.voided_at IS NULL AND cr.created_at >= v_start AND cr.created_at < v_end
    AND cr.settlement_type IN ('CASH_REFUND', 'NON_CASH_REFUND');
  v_cash_received := GREATEST(0, v_cash_sales - v_cash_refunds);
  v_non_cash_received := GREATEST(0, v_non_cash_sales - v_non_cash_refunds);
  IF p_deposit_amount > v_cash_received THEN RAISE EXCEPTION 'Jumlah setoran tidak boleh melebihi penerimaan tunai hari ini.'; END IF;
  SELECT * INTO v_existing FROM public.sales_deposits d
    WHERE d.tenant_id = p_tenant_id AND d.sales_user_id = p_user_id AND d.deposit_date = v_today FOR UPDATE;
  IF FOUND AND v_existing.status <> 'NEEDS_CORRECTION' THEN
    RAISE EXCEPTION 'Setoran hari ini sudah dikirim dan sedang menunggu pemeriksaan.';
  END IF;
  IF FOUND THEN
    UPDATE public.sales_deposits d SET sales_location_id = p_location_id,
      sales_total = GREATEST(0, v_cash_sales - v_cash_refunds) + GREATEST(0, v_non_cash_sales - v_non_cash_refunds),
      cash_received = v_cash_received, non_cash_received = v_non_cash_received,
      deposit_amount = p_deposit_amount, notes = NULLIF(pg_catalog.btrim(p_notes), ''),
      status = 'PENDING', reviewed_by = NULL, reviewed_at = NULL, review_note = NULL
    WHERE d.id = v_existing.id AND d.tenant_id = p_tenant_id RETURNING d.id INTO v_deposit_id;
  ELSE
    INSERT INTO public.sales_deposits (tenant_id, sales_user_id, sales_location_id, deposit_date,
      sales_total, cash_received, non_cash_received, deposit_amount, notes, status)
    VALUES (p_tenant_id, p_user_id, p_location_id, v_today,
      GREATEST(0, v_cash_sales - v_cash_refunds) + GREATEST(0, v_non_cash_sales - v_non_cash_refunds),
      v_cash_received, v_non_cash_received, p_deposit_amount, NULLIF(pg_catalog.btrim(p_notes), ''), 'PENDING')
    RETURNING id INTO v_deposit_id;
  END IF;
  RETURN pg_catalog.jsonb_build_object('deposit_id', v_deposit_id, 'deposit_date', v_today,
    'sales_total', GREATEST(0, v_cash_sales - v_cash_refunds) + GREATEST(0, v_non_cash_sales - v_non_cash_refunds),
    'cash_received', v_cash_received, 'non_cash_received', v_non_cash_received,
    'deposit_amount', p_deposit_amount, 'status', 'PENDING');
END;
$function$;
REVOKE ALL ON FUNCTION public.submit_sales_deposit_v1(UUID, UUID, UUID, NUMERIC, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_sales_deposit_v1(UUID, UUID, UUID, NUMERIC, TEXT) TO service_role;
