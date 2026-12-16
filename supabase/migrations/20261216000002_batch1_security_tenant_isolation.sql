-- Batch 1: database access hardening and tenant-safe atomic inventory operations.
-- Existing migration history is intentionally left unchanged.

ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.location_stocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_ledgers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_transfer_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transaction_items ENABLE ROW LEVEL SECURITY;

-- Restrict only JalurStok business tables; do not alter unrelated public objects
-- or default privileges for future tables managed by other components.
REVOKE ALL ON TABLE
  public.platform_admins,
  public.subscription_plans,
  public.tenants,
  public.tenant_subscriptions,
  public.locations,
  public.users,
  public.products,
  public.location_stocks,
  public.stock_ledgers,
  public.stock_transfers,
  public.stock_transfer_items,
  public.transactions,
  public.transaction_items
FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.register_tenant(
  p_auth_user_id UUID, p_company_name TEXT, p_full_name TEXT, p_email TEXT
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_tenant_id UUID;
  v_warehouse_id UUID;
  v_auth_email TEXT;
BEGIN
  IF p_auth_user_id IS NULL
    OR p_company_name IS NULL OR pg_catalog.length(pg_catalog.btrim(p_company_name)) < 2 OR pg_catalog.length(p_company_name) > 120
    OR p_full_name IS NULL OR pg_catalog.length(pg_catalog.btrim(p_full_name)) < 2 OR pg_catalog.length(p_full_name) > 120
    OR p_email IS NULL OR pg_catalog.length(p_email) > 254
  THEN
    RAISE EXCEPTION 'Data registrasi tidak valid.';
  END IF;

  SELECT u.email INTO v_auth_email FROM auth.users AS u WHERE u.id = p_auth_user_id;
  IF v_auth_email IS NULL OR pg_catalog.lower(v_auth_email) <> pg_catalog.lower(p_email) THEN
    RAISE EXCEPTION 'Identitas akun registrasi tidak valid.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.users AS u WHERE u.id = p_auth_user_id) THEN
    RAISE EXCEPTION 'Akun sudah terdaftar.';
  END IF;

  INSERT INTO public.tenants (business_name)
  VALUES (pg_catalog.btrim(p_company_name))
  RETURNING id INTO v_tenant_id;

  INSERT INTO public.locations (tenant_id, name, type)
  VALUES (v_tenant_id, 'Gudang Pusat', 'WAREHOUSE')
  RETURNING id INTO v_warehouse_id;

  INSERT INTO public.users (id, tenant_id, assigned_location_id, name, email, role)
  VALUES (p_auth_user_id, v_tenant_id, v_warehouse_id, pg_catalog.btrim(p_full_name), pg_catalog.lower(pg_catalog.btrim(p_email)), 'OWNER');

  INSERT INTO public.tenant_subscriptions (tenant_id, plan_id, status, billing_cycle, current_period_end)
  VALUES (v_tenant_id, 'SALES_PRO', 'TRIALING', 'MONTHLY', pg_catalog.now() + interval '14 days');

  RETURN pg_catalog.jsonb_build_object('tenant_id', v_tenant_id, 'warehouse_id', v_warehouse_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.process_sale_transaction(
  p_tenant_id UUID, p_location_id UUID, p_user_id UUID, p_invoice_number TEXT,
  p_customer_name TEXT, p_customer_phone TEXT, p_payment_method TEXT,
  p_offline_sync_id TEXT, p_items JSONB
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_tx_id UUID;
  v_existing_invoice TEXT;
  v_total NUMERIC(14,2) := 0;
  v_item JSONB;
  v_product_id UUID;
  v_qty INTEGER;
  v_price NUMERIC(14,2);
  v_cost NUMERIC(14,2);
  v_retail NUMERIC(14,2);
  v_wholesale NUMERIC(14,2);
  v_wholesale_min INTEGER;
  v_expected NUMERIC(14,2);
  v_stock INTEGER;
  v_new_stock INTEGER;
  v_subtotal NUMERIC(14,2);
  v_role TEXT;
  v_assigned_location UUID;
  v_suspended BOOLEAN;
  v_locked BOOLEAN;
BEGIN
  IF p_tenant_id IS NULL OR p_location_id IS NULL OR p_user_id IS NULL
    OR p_invoice_number IS NULL OR pg_catalog.length(p_invoice_number) > 64
    OR p_payment_method NOT IN ('CASH', 'TRANSFER', 'QRIS')
    OR p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array'
    OR pg_catalog.jsonb_array_length(p_items) < 1 OR pg_catalog.jsonb_array_length(p_items) > 200
  THEN
    RAISE EXCEPTION 'Data transaksi tidak valid.';
  END IF;

  SELECT t.is_suspended INTO v_suspended FROM public.tenants AS t WHERE t.id = p_tenant_id FOR SHARE;
  IF v_suspended IS DISTINCT FROM FALSE THEN
    RAISE EXCEPTION 'Usaha tidak ditemukan atau sedang ditangguhkan.';
  END IF;

  SELECT u.role, u.assigned_location_id INTO v_role, v_assigned_location
  FROM public.users AS u
  WHERE u.id = p_user_id AND u.tenant_id = p_tenant_id AND u.is_active = TRUE
  FOR SHARE;
  IF v_role IS NULL OR v_role NOT IN ('OWNER', 'WAREHOUSE_ADMIN', 'CASHIER', 'SALES') THEN
    RAISE EXCEPTION 'Pengguna tidak berhak membuat transaksi.';
  END IF;
  IF v_role IN ('CASHIER', 'SALES') AND v_assigned_location IS DISTINCT FROM p_location_id THEN
    RAISE EXCEPTION 'Lokasi transaksi tidak sesuai penugasan pengguna.';
  END IF;

  SELECT l.is_locked INTO v_locked FROM public.locations AS l
  WHERE l.id = p_location_id AND l.tenant_id = p_tenant_id FOR SHARE;
  IF v_locked IS NULL THEN RAISE EXCEPTION 'Lokasi transaksi tidak ditemukan.'; END IF;
  IF v_locked THEN RAISE EXCEPTION 'Lokasi transaksi sedang dikunci.'; END IF;

  IF p_offline_sync_id IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(p_tenant_id::TEXT || ':' || p_offline_sync_id, 0)
    );
    SELECT t.id, t.invoice_number INTO v_tx_id, v_existing_invoice
    FROM public.transactions AS t
    WHERE t.tenant_id = p_tenant_id AND t.offline_sync_id = p_offline_sync_id;
    IF v_tx_id IS NOT NULL THEN
      RETURN pg_catalog.jsonb_build_object('transaction_id', v_tx_id, 'invoice_number', v_existing_invoice, 'duplicate', TRUE);
    END IF;
  END IF;

  INSERT INTO public.transactions (
    tenant_id, location_id, user_id, invoice_number, customer_name, customer_phone,
    total_amount, payment_method, offline_sync_id
  ) VALUES (
    p_tenant_id, p_location_id, p_user_id, p_invoice_number, p_customer_name, p_customer_phone,
    0, p_payment_method, p_offline_sync_id
  ) RETURNING id INTO v_tx_id;

  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_items)
  LOOP
    IF pg_catalog.jsonb_typeof(v_item) <> 'object'
      OR v_item->>'product_id' IS NULL OR v_item->>'qty' IS NULL OR v_item->>'selling_price' IS NULL
    THEN
      RAISE EXCEPTION 'Detail produk transaksi tidak valid.';
    END IF;

    v_product_id := (v_item->>'product_id')::UUID;
    v_qty := (v_item->>'qty')::INTEGER;
    v_price := (v_item->>'selling_price')::NUMERIC(14,2);
    IF v_qty < 1 OR v_qty > 1000000 OR v_price < 0 OR v_price > 1000000000000 THEN
      RAISE EXCEPTION 'Jumlah atau harga produk tidak valid.';
    END IF;

    SELECT p.cost_price, p.retail_price, p.wholesale_price, p.wholesale_min_qty
    INTO v_cost, v_retail, v_wholesale, v_wholesale_min
    FROM public.products AS p
    WHERE p.id = v_product_id AND p.tenant_id = p_tenant_id AND p.is_active = TRUE
    FOR SHARE;
    IF v_cost IS NULL THEN RAISE EXCEPTION 'Produk tidak ditemukan atau tidak aktif.'; END IF;

    v_expected := v_retail;
    IF v_wholesale IS NOT NULL AND v_wholesale_min IS NOT NULL AND v_qty >= v_wholesale_min THEN
      v_expected := v_wholesale;
    END IF;
    IF v_price <> v_expected THEN RAISE EXCEPTION 'Harga produk tidak sesuai dengan harga yang berlaku.'; END IF;

    SELECT s.quantity INTO v_stock FROM public.location_stocks AS s
    WHERE s.tenant_id = p_tenant_id AND s.location_id = p_location_id AND s.product_id = v_product_id
    FOR UPDATE;
    IF COALESCE(v_stock, 0) < v_qty THEN
      RAISE EXCEPTION 'Stok tidak mencukupi untuk produk %', v_product_id;
    END IF;

    v_new_stock := v_stock - v_qty;
    v_subtotal := v_price * v_qty;
    v_total := v_total + v_subtotal;

    UPDATE public.location_stocks SET quantity = v_new_stock, updated_at = pg_catalog.now()
    WHERE tenant_id = p_tenant_id AND location_id = p_location_id AND product_id = v_product_id;

    INSERT INTO public.transaction_items (transaction_id, product_id, cost_price_snapshot, selling_price, qty, subtotal)
    VALUES (v_tx_id, v_product_id, v_cost, v_price, v_qty, v_subtotal);

    INSERT INTO public.stock_ledgers (
      tenant_id, location_id, product_id, reference_type, reference_id,
      qty_change, balance_after, notes, created_by
    ) VALUES (
      p_tenant_id, p_location_id, v_product_id, 'SALE', v_tx_id,
      -v_qty, v_new_stock, 'Penjualan ' || p_invoice_number, p_user_id
    );
  END LOOP;

  UPDATE public.transactions SET total_amount = v_total WHERE id = v_tx_id AND tenant_id = p_tenant_id;
  RETURN pg_catalog.jsonb_build_object(
    'transaction_id', v_tx_id, 'invoice_number', p_invoice_number,
    'total_amount', v_total, 'duplicate', FALSE
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.process_stock_inbound(
  p_tenant_id UUID, p_location_id UUID, p_product_id UUID,
  p_qty_input INTEGER, p_use_purchase_unit BOOLEAN, p_notes TEXT, p_user_id UUID
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_role TEXT;
  v_suspended BOOLEAN;
  v_locked BOOLEAN;
  v_conversion INTEGER;
  v_active BOOLEAN;
  v_qty BIGINT;
  v_balance INTEGER;
BEGIN
  IF p_qty_input IS NULL OR p_qty_input < 1 OR p_qty_input > 1000000 THEN
    RAISE EXCEPTION 'Jumlah stok tidak valid.';
  END IF;

  SELECT t.is_suspended INTO v_suspended FROM public.tenants AS t WHERE t.id = p_tenant_id FOR SHARE;
  IF v_suspended IS DISTINCT FROM FALSE THEN RAISE EXCEPTION 'Usaha tidak ditemukan atau sedang ditangguhkan.'; END IF;

  SELECT u.role INTO v_role FROM public.users AS u
  WHERE u.id = p_user_id AND u.tenant_id = p_tenant_id AND u.is_active = TRUE FOR SHARE;
  IF v_role IS NULL OR v_role NOT IN ('OWNER', 'WAREHOUSE_ADMIN') THEN
    RAISE EXCEPTION 'Pengguna tidak berhak menambah stok.';
  END IF;

  SELECT l.is_locked INTO v_locked FROM public.locations AS l
  WHERE l.id = p_location_id AND l.tenant_id = p_tenant_id FOR UPDATE;
  IF v_locked IS NULL THEN RAISE EXCEPTION 'Lokasi stok tidak ditemukan.'; END IF;
  IF v_locked THEN RAISE EXCEPTION 'Lokasi stok sedang dikunci.'; END IF;

  SELECT p.conversion_rate, p.is_active INTO v_conversion, v_active
  FROM public.products AS p WHERE p.id = p_product_id AND p.tenant_id = p_tenant_id FOR SHARE;
  IF v_conversion IS NULL OR v_active IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Produk tidak ditemukan atau tidak aktif.';
  END IF;

  v_qty := p_qty_input::BIGINT * CASE WHEN COALESCE(p_use_purchase_unit, FALSE) THEN v_conversion::BIGINT ELSE 1::BIGINT END;
  IF v_qty > 2147483647 THEN
    RAISE EXCEPTION 'Jumlah stok hasil konversi melebihi batas penyimpanan.';
  END IF;

  INSERT INTO public.location_stocks (tenant_id, location_id, product_id, quantity, updated_at)
  VALUES (p_tenant_id, p_location_id, p_product_id, v_qty, pg_catalog.now())
  ON CONFLICT (location_id, product_id)
  DO UPDATE SET quantity = public.location_stocks.quantity + EXCLUDED.quantity, updated_at = pg_catalog.now()
  WHERE public.location_stocks.tenant_id = EXCLUDED.tenant_id
  RETURNING quantity INTO v_balance;

  IF v_balance IS NULL THEN RAISE EXCEPTION 'Data stok tidak konsisten dengan tenant.'; END IF;

  INSERT INTO public.stock_ledgers (
    tenant_id, location_id, product_id, reference_type, qty_change, balance_after, notes, created_by
  ) VALUES (
    p_tenant_id, p_location_id, p_product_id, 'INBOUND', v_qty, v_balance,
    COALESCE(NULLIF(pg_catalog.btrim(p_notes), ''), 'Stok masuk'), p_user_id
  );

  RETURN pg_catalog.jsonb_build_object('added_base_qty', v_qty, 'balance_after', v_balance);
END;
$$;

CREATE OR REPLACE FUNCTION public.process_stock_transfer(
  p_tenant_id UUID, p_from_location_id UUID, p_to_location_id UUID,
  p_notes TEXT, p_items JSONB, p_user_id UUID
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_role TEXT;
  v_suspended BOOLEAN;
  v_location RECORD;
  v_location_count INTEGER := 0;
  v_source_locked BOOLEAN;
  v_destination_locked BOOLEAN;
  v_item RECORD;
  v_source_qty INTEGER;
  v_source_balance INTEGER;
  v_destination_balance INTEGER;
  v_transfer_id UUID;
BEGIN
  IF p_tenant_id IS NULL OR p_from_location_id IS NULL OR p_to_location_id IS NULL
    OR p_from_location_id = p_to_location_id OR p_items IS NULL
    OR pg_catalog.jsonb_typeof(p_items) <> 'array'
    OR pg_catalog.jsonb_array_length(p_items) < 1 OR pg_catalog.jsonb_array_length(p_items) > 200
  THEN
    RAISE EXCEPTION 'Data transfer tidak valid atau lokasi asal dan tujuan sama.';
  END IF;

  SELECT t.is_suspended INTO v_suspended FROM public.tenants AS t WHERE t.id = p_tenant_id FOR SHARE;
  IF v_suspended IS DISTINCT FROM FALSE THEN RAISE EXCEPTION 'Usaha tidak ditemukan atau sedang ditangguhkan.'; END IF;

  SELECT u.role INTO v_role FROM public.users AS u
  WHERE u.id = p_user_id AND u.tenant_id = p_tenant_id AND u.is_active = TRUE FOR SHARE;
  IF v_role IS NULL OR v_role NOT IN ('OWNER', 'WAREHOUSE_ADMIN') THEN
    RAISE EXCEPTION 'Pengguna tidak berhak melakukan transfer stok.';
  END IF;

  FOR v_location IN
    SELECT l.id, l.is_locked FROM public.locations AS l
    WHERE l.tenant_id = p_tenant_id AND l.id IN (p_from_location_id, p_to_location_id)
    ORDER BY l.id FOR UPDATE
  LOOP
    v_location_count := v_location_count + 1;
    IF v_location.id = p_from_location_id THEN v_source_locked := v_location.is_locked;
    ELSIF v_location.id = p_to_location_id THEN v_destination_locked := v_location.is_locked;
    END IF;
  END LOOP;

  IF v_location_count <> 2 THEN RAISE EXCEPTION 'Lokasi asal atau tujuan tidak ditemukan dalam tenant.'; END IF;
  IF v_source_locked OR v_destination_locked THEN RAISE EXCEPTION 'Lokasi asal atau tujuan sedang dikunci.'; END IF;

  FOR v_item IN
    SELECT item.product_id, pg_catalog.sum(item.qty)::INTEGER AS qty
    FROM pg_catalog.jsonb_to_recordset(p_items) AS item(product_id UUID, qty INTEGER)
    GROUP BY item.product_id ORDER BY item.product_id
  LOOP
    IF v_item.product_id IS NULL OR v_item.qty IS NULL OR v_item.qty < 1 OR v_item.qty > 1000000 THEN
      RAISE EXCEPTION 'Detail transfer tidak valid.';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.products AS p
      WHERE p.id = v_item.product_id AND p.tenant_id = p_tenant_id AND p.is_active = TRUE
    ) THEN
      RAISE EXCEPTION 'Produk transfer tidak ditemukan atau tidak aktif.';
    END IF;

    SELECT s.quantity INTO v_source_qty FROM public.location_stocks AS s
    WHERE s.tenant_id = p_tenant_id AND s.location_id = p_from_location_id AND s.product_id = v_item.product_id
    FOR UPDATE;
    IF COALESCE(v_source_qty, 0) < v_item.qty THEN
      RAISE EXCEPTION 'Stok sumber tidak mencukupi untuk produk %.', v_item.product_id;
    END IF;
  END LOOP;

  INSERT INTO public.stock_transfers (
    tenant_id, from_location_id, to_location_id, status, notes, created_by
  ) VALUES (
    p_tenant_id, p_from_location_id, p_to_location_id, 'COMPLETED', p_notes, p_user_id
  ) RETURNING id INTO v_transfer_id;

  FOR v_item IN
    SELECT item.product_id, pg_catalog.sum(item.qty)::INTEGER AS qty
    FROM pg_catalog.jsonb_to_recordset(p_items) AS item(product_id UUID, qty INTEGER)
    GROUP BY item.product_id ORDER BY item.product_id
  LOOP
    UPDATE public.location_stocks SET quantity = quantity - v_item.qty, updated_at = pg_catalog.now()
    WHERE tenant_id = p_tenant_id AND location_id = p_from_location_id AND product_id = v_item.product_id
    RETURNING quantity INTO v_source_balance;

    INSERT INTO public.location_stocks (tenant_id, location_id, product_id, quantity, updated_at)
    VALUES (p_tenant_id, p_to_location_id, v_item.product_id, v_item.qty, pg_catalog.now())
    ON CONFLICT (location_id, product_id)
    DO UPDATE SET quantity = public.location_stocks.quantity + EXCLUDED.quantity, updated_at = pg_catalog.now()
    WHERE public.location_stocks.tenant_id = EXCLUDED.tenant_id
    RETURNING quantity INTO v_destination_balance;

    IF v_destination_balance IS NULL THEN RAISE EXCEPTION 'Data stok tujuan tidak konsisten dengan tenant.'; END IF;

    INSERT INTO public.stock_transfer_items (transfer_id, product_id, qty)
    VALUES (v_transfer_id, v_item.product_id, v_item.qty);

    INSERT INTO public.stock_ledgers (
      tenant_id, location_id, product_id, reference_type, reference_id,
      qty_change, balance_after, notes, created_by
    ) VALUES
    (p_tenant_id, p_from_location_id, v_item.product_id, 'TRANSFER_OUT', v_transfer_id, -v_item.qty, v_source_balance, 'Transfer stok keluar', p_user_id),
    (p_tenant_id, p_to_location_id, v_item.product_id, 'TRANSFER_IN', v_transfer_id, v_item.qty, v_destination_balance, 'Transfer stok masuk', p_user_id);
  END LOOP;

  RETURN pg_catalog.jsonb_build_object('transfer_id', v_transfer_id, 'status', 'COMPLETED');
END;
$$;

-- SECURITY DEFINER functions are callable only by the trusted API service role.
REVOKE ALL ON FUNCTION public.register_tenant(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.process_sale_transaction(UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.process_stock_inbound(UUID, UUID, UUID, INTEGER, BOOLEAN, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.process_stock_transfer(UUID, UUID, UUID, TEXT, JSONB, UUID) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.register_tenant(UUID, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.process_sale_transaction(UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.process_stock_inbound(UUID, UUID, UUID, INTEGER, BOOLEAN, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.process_stock_transfer(UUID, UUID, UUID, TEXT, JSONB, UUID) TO service_role;
