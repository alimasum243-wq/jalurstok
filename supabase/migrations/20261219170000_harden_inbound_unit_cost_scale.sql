-- JalurStok: harden inbound unit-cost precision without changing the existing migration.
-- Additive replacement of the eight-argument inbound RPC only.
-- Apply through the approved release process; do not run against production during development.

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
  IF p_unit_cost IS NOT NULL AND (
    p_unit_cost <= 0
    OR p_unit_cost > 999999999999.99
    OR p_unit_cost <> pg_catalog.round(p_unit_cost, 2)
    OR pg_catalog.round(p_unit_cost, 2) <= 0
  ) THEN
    RAISE EXCEPTION 'HPP stok masuk tidak valid.';
  END IF;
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

REVOKE ALL ON FUNCTION public.process_stock_inbound(UUID, UUID, UUID, INTEGER, BOOLEAN, TEXT, UUID, NUMERIC)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_stock_inbound(UUID, UUID, UUID, INTEGER, BOOLEAN, TEXT, UUID, NUMERIC)
  TO service_role;
