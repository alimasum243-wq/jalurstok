-- Additive landed-cost support for direct purchases and partial PO receiving.
-- Existing purchase RPC arities remain callable through optional trailing parameters.

ALTER TABLE public.stock_purchase_items
  ADD COLUMN IF NOT EXISTS shipping_cost_allocated NUMERIC(14,2) NOT NULL DEFAULT 0;

DROP FUNCTION IF EXISTS public.process_stock_purchase(UUID,UUID,UUID,TEXT,TEXT,JSONB,UUID);
DROP FUNCTION IF EXISTS public.create_purchase_order(UUID,UUID,UUID,TEXT,TEXT,DATE,JSONB,UUID,TEXT);
DROP FUNCTION IF EXISTS public.receive_stock_purchase_items(UUID,UUID,JSONB,UUID,TEXT);

CREATE OR REPLACE FUNCTION public.process_stock_purchase(
  p_tenant_id UUID, p_location_id UUID, p_supplier_id UUID,
  p_supplier_invoice TEXT, p_notes TEXT, p_items JSONB, p_user_id UUID,
  p_shipping_cost NUMERIC(14,2) DEFAULT 0
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_role TEXT; v_suspended BOOLEAN; v_location_locked BOOLEAN; v_purchase_id UUID;
  v_item RECORD; v_conversion INTEGER; v_purchase_unit TEXT; v_product_active BOOLEAN;
  v_old_cost NUMERIC(14,2); v_old_stock BIGINT; v_new_balance INTEGER;
  v_qty_base BIGINT; v_unit_cost_input NUMERIC(14,2); v_unit_cost_base NUMERIC(18,6);
  v_subtotal NUMERIC(14,2); v_total_cost NUMERIC(14,2) := 0; v_item_count INTEGER := 0;
  v_plan_id TEXT; v_total_subtotal NUMERIC(14,2) := 0; v_total_qty NUMERIC(18,2) := 0;
  v_largest_product_id UUID; v_shipping_alloc NUMERIC(14,2) := 0;
  v_non_largest_alloc NUMERIC(14,2) := 0; v_effective_unit_cost NUMERIC(18,6);
BEGIN
  IF p_tenant_id IS NULL OR p_location_id IS NULL OR p_user_id IS NULL
    OR p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array'
    OR pg_catalog.jsonb_array_length(p_items) < 1 OR pg_catalog.jsonb_array_length(p_items) > 200
    OR (p_supplier_invoice IS NOT NULL AND pg_catalog.length(p_supplier_invoice) > 80)
    OR (p_notes IS NOT NULL AND pg_catalog.length(p_notes) > 2000)
    OR p_shipping_cost IS NULL OR p_shipping_cost < 0 OR p_shipping_cost > 999999999999.99 THEN
    RAISE EXCEPTION 'Data pembelian tidak valid.';
  END IF;
  SELECT t.is_suspended INTO v_suspended FROM public.tenants t WHERE t.id = p_tenant_id FOR SHARE;
  IF v_suspended IS DISTINCT FROM FALSE THEN RAISE EXCEPTION 'Usaha tidak ditemukan atau sedang ditangguhkan.'; END IF;
  PERFORM public.assert_active_subscription(p_tenant_id, FALSE);
  SELECT s.plan_id INTO v_plan_id FROM public.tenant_subscriptions s
    WHERE s.tenant_id = p_tenant_id ORDER BY s.created_at DESC LIMIT 1 FOR SHARE;
  IF p_shipping_cost > 0 AND v_plan_id NOT IN ('SALES_PRO', 'WHOLESALE') THEN
    RAISE EXCEPTION 'Ongkos kirim pembelian tersedia pada paket Pro dan Wholesale.';
  END IF;
  IF EXISTS (SELECT x.product_id FROM pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID)
    GROUP BY x.product_id HAVING pg_catalog.count(*) > 1) THEN
    RAISE EXCEPTION 'Produk pembelian tidak boleh duplikat.';
  END IF;
  WITH item_costs AS (
    SELECT x.product_id,
      (x.qty_input::BIGINT * CASE WHEN COALESCE(x.use_purchase_unit,FALSE) THEN p.conversion_rate::BIGINT ELSE 1::BIGINT END) AS qty_base,
      CASE WHEN x.unit_cost IS NULL THEN 0::NUMERIC(14,2) ELSE
        ((x.qty_input::BIGINT * CASE WHEN COALESCE(x.use_purchase_unit,FALSE) THEN p.conversion_rate::BIGINT ELSE 1::BIGINT END)
          * (CASE WHEN COALESCE(x.use_purchase_unit,FALSE) THEN x.unit_cost / NULLIF(p.conversion_rate,0) ELSE x.unit_cost END))::NUMERIC(14,2) END AS subtotal
    FROM pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID,qty_input INTEGER,use_purchase_unit BOOLEAN,unit_cost NUMERIC)
    LEFT JOIN public.products p ON p.id=x.product_id AND p.tenant_id=p_tenant_id
  )
  SELECT COALESCE(pg_catalog.sum(subtotal),0), COALESCE(pg_catalog.sum(qty_base),0),
    (pg_catalog.array_agg(product_id ORDER BY subtotal DESC,qty_base DESC,product_id))[1]
  INTO v_total_subtotal,v_total_qty,v_largest_product_id FROM item_costs;
  IF p_shipping_cost > 0 AND v_total_qty <= 0 THEN RAISE EXCEPTION 'Data pembelian tidak valid.'; END IF;
  WITH item_costs AS (
    SELECT x.product_id,
      (x.qty_input::BIGINT * CASE WHEN COALESCE(x.use_purchase_unit,FALSE) THEN p.conversion_rate::BIGINT ELSE 1::BIGINT END) AS qty_base,
      CASE WHEN x.unit_cost IS NULL THEN 0::NUMERIC(14,2) ELSE
        ((x.qty_input::BIGINT * CASE WHEN COALESCE(x.use_purchase_unit,FALSE) THEN p.conversion_rate::BIGINT ELSE 1::BIGINT END)
          * (CASE WHEN COALESCE(x.use_purchase_unit,FALSE) THEN x.unit_cost / NULLIF(p.conversion_rate,0) ELSE x.unit_cost END))::NUMERIC(14,2) END AS subtotal
    FROM pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID,qty_input INTEGER,use_purchase_unit BOOLEAN,unit_cost NUMERIC)
    LEFT JOIN public.products p ON p.id=x.product_id AND p.tenant_id=p_tenant_id
  )
  SELECT COALESCE(pg_catalog.sum(pg_catalog.round(
    CASE WHEN v_total_subtotal > 0 THEN subtotal / v_total_subtotal * p_shipping_cost
      ELSE qty_base::NUMERIC / NULLIF(v_total_qty,0) * p_shipping_cost END,2)),0)
  INTO v_non_largest_alloc FROM item_costs WHERE product_id <> v_largest_product_id;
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
  INSERT INTO public.stock_purchases (tenant_id, location_id, supplier_id, supplier_invoice, notes, created_by, shipping_cost)
  VALUES (p_tenant_id, p_location_id, p_supplier_id, NULLIF(pg_catalog.btrim(p_supplier_invoice), ''),
    NULLIF(pg_catalog.btrim(p_notes), ''), p_user_id, p_shipping_cost) RETURNING id INTO v_purchase_id;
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
    v_shipping_alloc := CASE WHEN p_shipping_cost <= 0 THEN 0
      WHEN v_item.product_id = v_largest_product_id THEN p_shipping_cost - v_non_largest_alloc
      WHEN v_total_subtotal > 0 THEN pg_catalog.round(COALESCE(v_subtotal,0) / v_total_subtotal * p_shipping_cost,2)
      ELSE pg_catalog.round(v_qty_base::NUMERIC / NULLIF(v_total_qty,0) * p_shipping_cost,2) END;
    v_effective_unit_cost := CASE WHEN v_unit_cost_base IS NULL AND v_shipping_alloc = 0 THEN NULL
      ELSE (COALESCE(v_subtotal,0) + v_shipping_alloc) / NULLIF(v_qty_base,0) END;
    INSERT INTO public.location_stocks (tenant_id, location_id, product_id, quantity, updated_at)
      VALUES (p_tenant_id, p_location_id, v_item.product_id, 0, pg_catalog.now())
      ON CONFLICT (location_id, product_id) DO NOTHING;
    SELECT s.quantity INTO v_new_balance FROM public.location_stocks s
      WHERE s.tenant_id = p_tenant_id AND s.location_id = p_location_id AND s.product_id = v_item.product_id FOR UPDATE;
    IF v_new_balance IS NULL OR v_new_balance::BIGINT + v_qty_base > 2147483647 THEN RAISE EXCEPTION 'Saldo stok melebihi batas penyimpanan.'; END IF;
    UPDATE public.location_stocks s SET quantity = s.quantity + v_qty_base::INTEGER, updated_at = pg_catalog.now()
      WHERE s.tenant_id = p_tenant_id AND s.location_id = p_location_id AND s.product_id = v_item.product_id
      RETURNING s.quantity INTO v_new_balance;
    INSERT INTO public.stock_purchase_items (purchase_id, product_id, qty_input, use_purchase_unit, qty_base, unit_cost_base, subtotal, shipping_cost_allocated)
      VALUES (v_purchase_id, v_item.product_id, v_item.qty_input, v_item.use_purchase_unit, v_qty_base::INTEGER, v_unit_cost_base, v_subtotal, v_shipping_alloc);
    INSERT INTO public.stock_ledgers (tenant_id, location_id, product_id, reference_type, reference_id, qty_change, balance_after, notes, created_by)
      VALUES (p_tenant_id, p_location_id, v_item.product_id, 'PURCHASE_IN', v_purchase_id, v_qty_base::INTEGER, v_new_balance, 'Pembelian stok', p_user_id);
    IF v_effective_unit_cost IS NOT NULL AND v_effective_unit_cost > 0 THEN
      SELECT COALESCE(pg_catalog.sum(s.quantity), 0)::BIGINT INTO v_old_stock
        FROM public.location_stocks s WHERE s.tenant_id = p_tenant_id AND s.product_id = v_item.product_id;
      v_old_stock := GREATEST(0, v_old_stock - v_qty_base);
      UPDATE public.products p SET cost_price = public.recalculate_weighted_avco(v_old_stock, v_old_cost, v_qty_base, v_effective_unit_cost)
        WHERE p.id = v_item.product_id AND p.tenant_id = p_tenant_id;
    END IF;
    IF v_subtotal IS NOT NULL THEN v_total_cost := v_total_cost + v_subtotal; END IF;
  END LOOP;
  IF v_item_count < 1 THEN RAISE EXCEPTION 'Pembelian harus memiliki minimal satu barang.'; END IF;
  UPDATE public.stock_purchases p SET total_cost = v_total_cost WHERE p.id = v_purchase_id AND p.tenant_id = p_tenant_id;
  RETURN pg_catalog.jsonb_build_object('purchase_id', v_purchase_id, 'item_count', v_item_count, 'total_cost', v_total_cost, 'shipping_cost', p_shipping_cost);
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_purchase_order(
  p_tenant_id UUID,
  p_location_id UUID,
  p_supplier_id UUID,
  p_supplier_invoice TEXT,
  p_notes TEXT,
  p_expected_date DATE,
  p_items JSONB,
  p_user_id UUID,
  p_status TEXT DEFAULT 'ORDERED',
  p_shipping_cost NUMERIC(14,2) DEFAULT 0
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_role TEXT;
  v_suspended BOOLEAN;
  v_locked BOOLEAN;
  v_purchase_id UUID;
  v_item RECORD;
  v_conversion INTEGER;
  v_purchase_unit TEXT;
  v_active BOOLEAN;
  v_qty_base BIGINT;
  v_unit_cost_base NUMERIC(18,6);
  v_subtotal NUMERIC(14,2);
  v_total NUMERIC(14,2) := 0;
  v_count INTEGER := 0;
  v_plan_id TEXT;
BEGIN
  IF p_tenant_id IS NULL OR p_location_id IS NULL OR p_user_id IS NULL
    OR p_status NOT IN ('DRAFT', 'ORDERED')
    OR p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array'
    OR pg_catalog.jsonb_array_length(p_items) < 1 OR pg_catalog.jsonb_array_length(p_items) > 200
    OR (p_supplier_invoice IS NOT NULL AND pg_catalog.length(p_supplier_invoice) > 80)
    OR (p_notes IS NOT NULL AND pg_catalog.length(p_notes) > 2000)
    OR p_shipping_cost IS NULL OR p_shipping_cost < 0 OR p_shipping_cost > 999999999999.99 THEN
    RAISE EXCEPTION 'Data pesanan pembelian tidak valid.';
  END IF;

  SELECT t.is_suspended INTO v_suspended
  FROM public.tenants AS t WHERE t.id = p_tenant_id FOR SHARE;
  IF v_suspended IS DISTINCT FROM FALSE THEN
    RAISE EXCEPTION 'Usaha tidak ditemukan atau sedang ditangguhkan.';
  END IF;
  PERFORM public.assert_active_subscription(p_tenant_id, FALSE);
  SELECT s.plan_id INTO v_plan_id FROM public.tenant_subscriptions s
    WHERE s.tenant_id=p_tenant_id ORDER BY s.created_at DESC LIMIT 1 FOR SHARE;
  IF p_shipping_cost > 0 AND v_plan_id NOT IN ('SALES_PRO','WHOLESALE') THEN
    RAISE EXCEPTION 'Ongkos kirim pembelian tersedia pada paket Pro dan Wholesale.';
  END IF;

  SELECT u.role INTO v_role
  FROM public.users AS u
  WHERE u.id = p_user_id AND u.tenant_id = p_tenant_id AND u.is_active = TRUE
  FOR SHARE;
  IF v_role IS NULL OR v_role NOT IN ('OWNER', 'WAREHOUSE_ADMIN') THEN
    RAISE EXCEPTION 'Pengguna tidak berhak membuat pesanan pembelian.';
  END IF;

  SELECT l.is_locked INTO v_locked
  FROM public.locations AS l
  WHERE l.id = p_location_id AND l.tenant_id = p_tenant_id
  FOR UPDATE;
  IF v_locked IS NULL THEN RAISE EXCEPTION 'Lokasi penerima tidak ditemukan dalam tenant.'; END IF;
  IF v_locked THEN RAISE EXCEPTION 'Lokasi penerima sedang dikunci.'; END IF;

  IF p_supplier_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.suppliers AS s
    WHERE s.id = p_supplier_id AND s.tenant_id = p_tenant_id AND s.is_active = TRUE
  ) THEN RAISE EXCEPTION 'Pemasok tidak ditemukan atau tidak aktif.'; END IF;
  IF EXISTS (
    SELECT x.product_id
    FROM pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID, qty_input INTEGER, use_purchase_unit BOOLEAN, unit_cost NUMERIC)
    GROUP BY x.product_id HAVING pg_catalog.count(*) > 1
  ) THEN RAISE EXCEPTION 'Produk pesanan tidak boleh duplikat.'; END IF;

  INSERT INTO public.stock_purchases (
    tenant_id, location_id, supplier_id, supplier_invoice, notes,
    created_by, status, expected_date, updated_at, shipping_cost
  ) VALUES (
    p_tenant_id, p_location_id, p_supplier_id,
    NULLIF(pg_catalog.btrim(p_supplier_invoice), ''),
    NULLIF(pg_catalog.btrim(p_notes), ''),
    p_user_id, p_status, p_expected_date, pg_catalog.now(), p_shipping_cost
  ) RETURNING id INTO v_purchase_id;

  FOR v_item IN
    SELECT x.product_id, x.qty_input, COALESCE(x.use_purchase_unit, FALSE) AS use_purchase_unit, x.unit_cost
    FROM pg_catalog.jsonb_to_recordset(p_items)
      AS x(product_id UUID, qty_input INTEGER, use_purchase_unit BOOLEAN, unit_cost NUMERIC)
    ORDER BY x.product_id
  LOOP
    v_count := v_count + 1;
    IF v_item.product_id IS NULL OR v_item.qty_input IS NULL
      OR v_item.qty_input < 1 OR v_item.qty_input > 1000000
      OR (v_item.unit_cost IS NOT NULL AND (v_item.unit_cost <= 0 OR v_item.unit_cost > 999999999999.99
        OR pg_catalog.round(v_item.unit_cost, 2) <> v_item.unit_cost)) THEN
      RAISE EXCEPTION 'Detail barang pesanan tidak valid.';
    END IF;

    SELECT p.conversion_rate, p.purchase_unit, p.is_active
      INTO v_conversion, v_purchase_unit, v_active
    FROM public.products AS p
    WHERE p.id = v_item.product_id AND p.tenant_id = p_tenant_id
    FOR UPDATE;
    IF v_conversion IS NULL OR v_active IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'Produk pesanan tidak ditemukan atau tidak aktif.';
    END IF;
    IF v_item.use_purchase_unit AND NULLIF(pg_catalog.btrim(v_purchase_unit), '') IS NULL THEN
      RAISE EXCEPTION 'Produk ini tidak memiliki satuan pembelian.';
    END IF;

    v_qty_base := v_item.qty_input::BIGINT *
      CASE WHEN v_item.use_purchase_unit THEN v_conversion::BIGINT ELSE 1::BIGINT END;
    IF v_qty_base < 1 OR v_qty_base > 2147483647 THEN
      RAISE EXCEPTION 'Jumlah hasil konversi melebihi batas penyimpanan.';
    END IF;

    v_unit_cost_base := CASE
      WHEN v_item.unit_cost IS NULL THEN NULL
      WHEN v_item.use_purchase_unit THEN v_item.unit_cost / v_conversion
      ELSE v_item.unit_cost
    END;
    IF v_unit_cost_base IS NOT NULL AND pg_catalog.round(v_unit_cost_base, 2) <> v_unit_cost_base THEN
      RAISE EXCEPTION 'Harga beli per satuan dasar maksimal 2 angka desimal.';
    END IF;
    v_subtotal := CASE WHEN v_unit_cost_base IS NULL THEN NULL
      ELSE (v_qty_base * v_unit_cost_base)::NUMERIC(14,2) END;

    INSERT INTO public.stock_purchase_items (
      purchase_id, product_id, qty_input, use_purchase_unit, qty_base,
      qty_received_base, unit_cost_base, subtotal
    ) VALUES (
      v_purchase_id, v_item.product_id, v_item.qty_input, v_item.use_purchase_unit,
      v_qty_base::INTEGER, 0, v_unit_cost_base, v_subtotal
    );
    IF v_subtotal IS NOT NULL THEN v_total := v_total + v_subtotal; END IF;
  END LOOP;

  IF v_count < 1 THEN RAISE EXCEPTION 'Pesanan harus memiliki minimal satu barang.'; END IF;
  UPDATE public.stock_purchases AS p
  SET total_cost = v_total, updated_at = pg_catalog.now()
  WHERE p.id = v_purchase_id AND p.tenant_id = p_tenant_id;

  INSERT INTO public.tenant_audit_logs (
    tenant_id, actor_user_id, action, entity_type, entity_id, summary, metadata
  ) VALUES (
    p_tenant_id, p_user_id, 'PURCHASE_ORDER_CREATED', 'stock_purchase', v_purchase_id,
    'Pesanan pembelian dibuat tanpa menambah stok.',
    pg_catalog.jsonb_build_object('status', p_status, 'location_id', p_location_id,
      'supplier_id', p_supplier_id, 'item_count', v_count, 'expected_date', p_expected_date)
  );

  RETURN pg_catalog.jsonb_build_object(
    'purchase_id', v_purchase_id, 'status', p_status, 'item_count', v_count, 'total_cost', v_total, 'shipping_cost', p_shipping_cost
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.receive_stock_purchase_items(
  p_tenant_id UUID,
  p_purchase_id UUID,
  p_items JSONB,
  p_user_id UUID,
  p_notes TEXT,
  p_shipping_cost NUMERIC(14,2) DEFAULT 0
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_role TEXT;
  v_suspended BOOLEAN;
  v_purchase public.stock_purchases%ROWTYPE;
  v_locked BOOLEAN;
  v_item RECORD;
  v_purchase_item public.stock_purchase_items%ROWTYPE;
  v_old_stock BIGINT;
  v_old_cost NUMERIC(14,2);
  v_balance INTEGER;
  v_new_received BIGINT;
  v_count INTEGER := 0;
  v_total_received BIGINT := 0;
  v_remaining BOOLEAN;
  v_total_subtotal NUMERIC(14,2) := 0; v_total_qty NUMERIC(18,2) := 0;
  v_largest_product_id UUID; v_line_shipping_share NUMERIC(14,2) := 0;
  v_non_largest_alloc NUMERIC(14,2) := 0; v_shipping_alloc NUMERIC(14,2) := 0;
  v_effective_unit_cost NUMERIC(18,6);
BEGIN
  IF p_tenant_id IS NULL OR p_purchase_id IS NULL OR p_user_id IS NULL
    OR p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array'
    OR pg_catalog.jsonb_array_length(p_items) < 1 OR pg_catalog.jsonb_array_length(p_items) > 200
    OR (p_notes IS NOT NULL AND pg_catalog.length(p_notes) > 2000) THEN
    RAISE EXCEPTION 'Data penerimaan pembelian tidak valid.';
  END IF;
  IF EXISTS (
    SELECT x.product_id
    FROM pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID, qty_receive_base BIGINT)
    GROUP BY x.product_id HAVING pg_catalog.count(*) > 1
  ) THEN RAISE EXCEPTION 'Produk penerimaan tidak boleh duplikat.'; END IF;

  SELECT t.is_suspended INTO v_suspended
  FROM public.tenants AS t WHERE t.id = p_tenant_id FOR SHARE;
  IF v_suspended IS DISTINCT FROM FALSE THEN RAISE EXCEPTION 'Usaha tidak ditemukan atau sedang ditangguhkan.'; END IF;
  PERFORM public.assert_active_subscription(p_tenant_id, FALSE);
  SELECT u.role INTO v_role
  FROM public.users AS u
  WHERE u.id = p_user_id AND u.tenant_id = p_tenant_id AND u.is_active = TRUE
  FOR SHARE;
  IF v_role IS NULL OR v_role NOT IN ('OWNER', 'WAREHOUSE_ADMIN') THEN
    RAISE EXCEPTION 'Pengguna tidak berhak menerima pembelian.';
  END IF;

  SELECT p.* INTO v_purchase
  FROM public.stock_purchases AS p
  WHERE p.id = p_purchase_id AND p.tenant_id = p_tenant_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pesanan pembelian tidak ditemukan.'; END IF;
  IF p_shipping_cost IS NULL OR p_shipping_cost < 0 OR p_shipping_cost > 999999999999.99 THEN RAISE EXCEPTION 'Ongkos kirim tidak valid.'; END IF;
  IF v_purchase.status NOT IN ('ORDERED', 'PARTIAL') THEN
    RAISE EXCEPTION 'Status pesanan tidak dapat menerima barang.';
  END IF;

  SELECT l.is_locked INTO v_locked
  FROM public.locations AS l
  WHERE l.id = v_purchase.location_id AND l.tenant_id = p_tenant_id
  FOR UPDATE;
  IF v_locked IS NULL THEN RAISE EXCEPTION 'Lokasi penerima tidak ditemukan dalam tenant.'; END IF;
  IF v_locked THEN RAISE EXCEPTION 'Lokasi penerima sedang dikunci.'; END IF;

  SELECT COALESCE(pg_catalog.sum(COALESCE(pi.subtotal,0)),0), COALESCE(pg_catalog.sum(pi.qty_base),0),
    (pg_catalog.array_agg(pi.product_id ORDER BY COALESCE(pi.subtotal,0) DESC,pi.qty_base DESC,pi.product_id))[1]
  INTO v_total_subtotal,v_total_qty,v_largest_product_id
  FROM public.stock_purchase_items pi WHERE pi.purchase_id=p_purchase_id;
  SELECT COALESCE(pg_catalog.sum(pg_catalog.round(
    CASE WHEN v_total_subtotal > 0 THEN COALESCE(pi.subtotal,0) / v_total_subtotal * v_purchase.shipping_cost
      ELSE pi.qty_base::NUMERIC / NULLIF(v_total_qty,0) * v_purchase.shipping_cost END,2)),0)
  INTO v_non_largest_alloc FROM public.stock_purchase_items pi
  WHERE pi.purchase_id=p_purchase_id AND pi.product_id <> v_largest_product_id;

  -- Lock all product rows in a stable product_id order before stock rows.
  PERFORM p.id
  FROM public.products AS p
  JOIN public.stock_purchase_items AS pi
    ON pi.product_id = p.id AND pi.purchase_id = p_purchase_id
  JOIN pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID, qty_receive_base BIGINT)
    ON x.product_id = p.id
  WHERE p.tenant_id = p_tenant_id
  ORDER BY p.id
  FOR UPDATE OF p;

  FOR v_item IN
    SELECT x.product_id, x.qty_receive_base
    FROM pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID, qty_receive_base BIGINT)
    ORDER BY x.product_id
  LOOP
    IF v_item.product_id IS NULL OR v_item.qty_receive_base IS NULL
      OR v_item.qty_receive_base <= 0 OR v_item.qty_receive_base > 2147483647 THEN
      RAISE EXCEPTION 'Jumlah penerimaan harus bilangan bulat positif.';
    END IF;

    SELECT pi.* INTO v_purchase_item
    FROM public.stock_purchase_items AS pi
    WHERE pi.purchase_id = p_purchase_id AND pi.product_id = v_item.product_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Produk tidak termasuk dalam pesanan pembelian.'; END IF;

    v_new_received := v_purchase_item.qty_received_base::BIGINT + v_item.qty_receive_base;
    IF v_new_received > v_purchase_item.qty_base OR v_new_received > 2147483647 THEN
      RAISE EXCEPTION 'Penerimaan melebihi sisa jumlah pesanan (over-receive).';
    END IF;

    v_line_shipping_share := CASE WHEN v_purchase.shipping_cost <= 0 THEN 0
      WHEN v_purchase_item.product_id = v_largest_product_id THEN v_purchase.shipping_cost - v_non_largest_alloc
      WHEN v_total_subtotal > 0 THEN pg_catalog.round(COALESCE(v_purchase_item.subtotal,0) / v_total_subtotal * v_purchase.shipping_cost,2)
      ELSE pg_catalog.round(v_purchase_item.qty_base::NUMERIC / NULLIF(v_total_qty,0) * v_purchase.shipping_cost,2) END;
    v_shipping_alloc := CASE WHEN v_new_received >= v_purchase_item.qty_base
      THEN v_line_shipping_share - COALESCE(v_purchase_item.shipping_cost_allocated,0)
      ELSE pg_catalog.round(v_line_shipping_share * v_new_received / v_purchase_item.qty_base,2)
        - COALESCE(v_purchase_item.shipping_cost_allocated,0) END;

    SELECT p.cost_price INTO v_old_cost
    FROM public.products AS p
    WHERE p.id = v_item.product_id AND p.tenant_id = p_tenant_id;
    SELECT COALESCE(pg_catalog.sum(s.quantity), 0)::BIGINT INTO v_old_stock
    FROM public.location_stocks AS s
    WHERE s.tenant_id = p_tenant_id AND s.product_id = v_item.product_id;

    INSERT INTO public.location_stocks (tenant_id, location_id, product_id, quantity, updated_at)
    VALUES (p_tenant_id, v_purchase.location_id, v_item.product_id, 0, pg_catalog.now())
    ON CONFLICT (location_id, product_id) DO NOTHING;

    INSERT INTO public.location_stocks (tenant_id, location_id, product_id, quantity, updated_at)
    VALUES (p_tenant_id, v_purchase.location_id, v_item.product_id, v_item.qty_receive_base::INTEGER, pg_catalog.now())
    ON CONFLICT (location_id, product_id)
    DO UPDATE SET quantity = public.location_stocks.quantity + EXCLUDED.quantity,
      updated_at = pg_catalog.now()
    WHERE public.location_stocks.tenant_id = EXCLUDED.tenant_id
      AND public.location_stocks.quantity::BIGINT + EXCLUDED.quantity::BIGINT <= 2147483647
    RETURNING quantity INTO v_balance;
    IF v_balance IS NULL THEN RAISE EXCEPTION 'Saldo stok melebihi batas atau data tenant tidak konsisten.'; END IF;

    UPDATE public.stock_purchase_items AS pi
    SET qty_received_base = v_new_received::INTEGER,
        shipping_cost_allocated = COALESCE(pi.shipping_cost_allocated,0) + v_shipping_alloc
    WHERE pi.id = v_purchase_item.id AND pi.purchase_id = p_purchase_id;

    INSERT INTO public.stock_ledgers (
      tenant_id, location_id, product_id, reference_type, reference_id,
      qty_change, balance_after, notes, created_by
    ) VALUES (
      p_tenant_id, v_purchase.location_id, v_item.product_id, 'PURCHASE_IN', p_purchase_id,
      v_item.qty_receive_base::INTEGER, v_balance,
      COALESCE(NULLIF(pg_catalog.btrim(p_notes), ''), 'Penerimaan pesanan pembelian'),
      p_user_id
    );

    v_effective_unit_cost := CASE WHEN v_purchase_item.unit_cost_base IS NULL AND v_shipping_alloc = 0 THEN NULL
      ELSE ((COALESCE(v_purchase_item.subtotal,0) * v_item.qty_receive_base / v_purchase_item.qty_base) + v_shipping_alloc)
        / NULLIF(v_item.qty_receive_base,0) END;
    IF v_effective_unit_cost IS NOT NULL AND v_effective_unit_cost > 0 THEN
      UPDATE public.products AS p
      SET cost_price = public.recalculate_weighted_avco(
        v_old_stock, v_old_cost, v_item.qty_receive_base, v_effective_unit_cost
      )
      WHERE p.id = v_item.product_id AND p.tenant_id = p_tenant_id;
    END IF;

    v_count := v_count + 1;
    v_total_received := v_total_received + v_item.qty_receive_base;
  END LOOP;

  SELECT EXISTS (
    SELECT 1 FROM public.stock_purchase_items AS pi
    WHERE pi.purchase_id = p_purchase_id AND pi.qty_received_base < pi.qty_base
  ) INTO v_remaining;

  UPDATE public.stock_purchases AS p
  SET status = CASE WHEN v_remaining THEN 'PARTIAL' ELSE 'RECEIVED' END,
      received_at = CASE WHEN v_remaining THEN NULL ELSE pg_catalog.now() END,
      updated_at = pg_catalog.now()
  WHERE p.id = p_purchase_id AND p.tenant_id = p_tenant_id;

  INSERT INTO public.tenant_audit_logs (
    tenant_id, actor_user_id, action, entity_type, entity_id, summary, metadata
  ) VALUES (
    p_tenant_id, p_user_id, 'PURCHASE_ITEMS_RECEIVED', 'stock_purchase', p_purchase_id,
    'Penerimaan barang pesanan pembelian dicatat.',
    pg_catalog.jsonb_build_object('item_count', v_count, 'qty_received_base', v_total_received,
      'status', CASE WHEN v_remaining THEN 'PARTIAL' ELSE 'RECEIVED' END)
  );

  RETURN pg_catalog.jsonb_build_object(
    'purchase_id', p_purchase_id,
    'item_count', v_count,
    'qty_received_base', v_total_received,
    'status', CASE WHEN v_remaining THEN 'PARTIAL' ELSE 'RECEIVED' END
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.process_stock_purchase(UUID,UUID,UUID,TEXT,TEXT,JSONB,UUID,NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_stock_purchase(UUID,UUID,UUID,TEXT,TEXT,JSONB,UUID,NUMERIC) TO service_role;

REVOKE ALL ON FUNCTION public.create_purchase_order(UUID,UUID,UUID,TEXT,TEXT,DATE,JSONB,UUID,TEXT,NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_purchase_order(UUID,UUID,UUID,TEXT,TEXT,DATE,JSONB,UUID,TEXT,NUMERIC) TO service_role;

REVOKE ALL ON FUNCTION public.receive_stock_purchase_items(UUID,UUID,JSONB,UUID,TEXT,NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.receive_stock_purchase_items(UUID,UUID,JSONB,UUID,TEXT,NUMERIC) TO service_role;
