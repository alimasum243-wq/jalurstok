-- Correct legacy product-import overload and isolate JSONB type guards.
-- Preserve the Revisi 3 business logic and service_role-only RPC grants.

DROP FUNCTION IF EXISTS public.commit_product_import_batch(UUID, UUID, TEXT, TEXT, JSONB);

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
  v_shipping_alloc NUMERIC(14,2) := 0; v_effective_unit_cost NUMERIC(18,6);
  v_shipping_map JSONB := '{}'::JSONB;
BEGIN
  IF p_tenant_id IS NULL OR p_location_id IS NULL OR p_user_id IS NULL
    OR p_items IS NULL
    OR (p_supplier_invoice IS NOT NULL AND pg_catalog.length(p_supplier_invoice) > 80)
    OR (p_notes IS NOT NULL AND pg_catalog.length(p_notes) > 2000)
    OR p_shipping_cost IS NULL OR p_shipping_cost < 0 OR p_shipping_cost > 999999999999.99 THEN
    RAISE EXCEPTION 'Data pembelian tidak valid.';
  END IF;
  IF pg_catalog.jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'Data pembelian harus berupa daftar item.';
  END IF;
  IF pg_catalog.jsonb_array_length(p_items) < 1 OR pg_catalog.jsonb_array_length(p_items) > 200 THEN
    RAISE EXCEPTION 'Pembelian harus berisi 1 sampai 200 item.';
  END IF;
  SELECT t.is_suspended INTO v_suspended FROM public.tenants t WHERE t.id = p_tenant_id FOR SHARE;
  IF v_suspended IS DISTINCT FROM FALSE THEN RAISE EXCEPTION 'Usaha tidak ditemukan atau sedang ditangguhkan.'; END IF;
  PERFORM public.assert_active_subscription(p_tenant_id, FALSE);
  SELECT s.plan_id INTO v_plan_id FROM public.tenant_subscriptions s
    WHERE s.tenant_id = p_tenant_id ORDER BY s.created_at DESC, s.id DESC LIMIT 1 FOR SHARE;
  IF p_shipping_cost > 0 AND v_plan_id NOT IN ('SALES_PRO', 'WHOLESALE') THEN
    RAISE EXCEPTION 'Ongkos kirim pembelian tersedia pada paket Pro dan Wholesale.';
  END IF;
  IF EXISTS (SELECT x.product_id FROM pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID)
    GROUP BY x.product_id HAVING pg_catalog.count(*) > 1) THEN
    RAISE EXCEPTION 'Produk pembelian tidak boleh duplikat.';
  END IF;
  IF p_shipping_cost > 0 AND EXISTS (
    SELECT 1 FROM pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID, unit_cost NUMERIC)
    WHERE x.unit_cost IS NULL OR x.unit_cost <= 0
  ) THEN
    RAISE EXCEPTION 'Harga beli wajib diisi jika ongkos kirim lebih dari 0.';
  END IF;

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

  IF p_shipping_cost > 0 THEN
    WITH item_costs AS (
      SELECT x.product_id,
        (x.qty_input::BIGINT * CASE WHEN COALESCE(x.use_purchase_unit, FALSE) THEN p.conversion_rate::BIGINT ELSE 1::BIGINT END) AS qty_base,
        ((x.qty_input::BIGINT * CASE WHEN COALESCE(x.use_purchase_unit, FALSE) THEN p.conversion_rate::BIGINT ELSE 1::BIGINT END)
          * (CASE WHEN COALESCE(x.use_purchase_unit, FALSE) THEN x.unit_cost / NULLIF(p.conversion_rate, 0) ELSE x.unit_cost END))::NUMERIC(14,2) AS subtotal
      FROM pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID, qty_input INTEGER, use_purchase_unit BOOLEAN, unit_cost NUMERIC)
      JOIN public.products p ON p.id = x.product_id AND p.tenant_id = p_tenant_id
    ),
    totals AS (
      SELECT COALESCE(pg_catalog.sum(subtotal), 0) AS total_subtotal,
             COALESCE(pg_catalog.sum(qty_base), 0) AS total_qty,
             pg_catalog.round(p_shipping_cost * 100)::BIGINT AS target_cents
      FROM item_costs
    ),
    raw_alloc AS (
      SELECT ic.product_id,
        CASE WHEN t.total_subtotal > 0 THEN (ic.subtotal / t.total_subtotal) * t.target_cents
             ELSE (ic.qty_base::NUMERIC / NULLIF(t.total_qty, 0)) * t.target_cents END AS exact_cents,
        t.target_cents
      FROM item_costs ic CROSS JOIN totals t
    ),
    floored AS (
      SELECT product_id,
        pg_catalog.floor(COALESCE(exact_cents, 0))::BIGINT AS base_cents,
        COALESCE(exact_cents, 0) - pg_catalog.floor(COALESCE(exact_cents, 0)) AS frac,
        target_cents,
        pg_catalog.row_number() OVER (ORDER BY (COALESCE(exact_cents, 0) - pg_catalog.floor(COALESCE(exact_cents, 0))) DESC, product_id) AS rn
      FROM raw_alloc
    ),
    distributed AS (
      SELECT f.product_id,
        (f.base_cents + CASE WHEN f.rn <= GREATEST(0, f.target_cents - pg_catalog.sum(f.base_cents) OVER ()) THEN 1 ELSE 0 END)::NUMERIC / 100 AS alloc_amount
      FROM floored f
    )
    SELECT COALESCE(pg_catalog.jsonb_object_agg(product_id::TEXT, alloc_amount), '{}'::JSONB)
      INTO v_shipping_map
    FROM distributed;
  END IF;

  INSERT INTO public.stock_purchases (
    tenant_id, location_id, supplier_id, supplier_invoice, notes, created_by, shipping_cost, shipping_cost_locked_at
  ) VALUES (
    p_tenant_id, p_location_id, p_supplier_id, NULLIF(pg_catalog.btrim(p_supplier_invoice), ''),
    NULLIF(pg_catalog.btrim(p_notes), ''), p_user_id, p_shipping_cost, pg_catalog.now()
  ) RETURNING id INTO v_purchase_id;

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
    v_unit_cost_base := CASE WHEN v_unit_cost_input IS NULL THEN NULL
      WHEN v_item.use_purchase_unit THEN v_unit_cost_input / v_conversion ELSE v_unit_cost_input END;
    v_subtotal := CASE WHEN v_unit_cost_base IS NULL THEN NULL ELSE (v_qty_base * v_unit_cost_base)::NUMERIC(14,2) END;
    v_shipping_alloc := CASE WHEN p_shipping_cost <= 0 THEN 0
      ELSE COALESCE((v_shipping_map->>v_item.product_id::TEXT)::NUMERIC(14,2), 0) END;
    -- Never compute AVCO from shipping alone when unit_cost is NULL.
    v_effective_unit_cost := CASE WHEN v_unit_cost_base IS NULL THEN NULL
      ELSE (v_subtotal + v_shipping_alloc) / NULLIF(v_qty_base, 0) END;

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
  IF p_shipping_cost > 0 THEN
    INSERT INTO public.tenant_audit_logs (tenant_id, actor_user_id, action, entity_type, entity_id, summary, metadata)
    VALUES (p_tenant_id, p_user_id, 'PURCHASE_SHIPPING_ALLOCATED', 'stock_purchase', v_purchase_id,
      'Ongkos kirim pembelian dialokasikan ke landed cost.',
      pg_catalog.jsonb_build_object('shipping_cost', p_shipping_cost, 'total_cost', v_total_cost));
  END IF;
  RETURN pg_catalog.jsonb_build_object('purchase_id', v_purchase_id, 'item_count', v_item_count, 'total_cost', v_total_cost, 'shipping_cost', p_shipping_cost);
END;
$function$;
REVOKE ALL ON FUNCTION public.process_stock_purchase(UUID,UUID,UUID,TEXT,TEXT,JSONB,UUID,NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_stock_purchase(UUID,UUID,UUID,TEXT,TEXT,JSONB,UUID,NUMERIC) TO service_role;

CREATE OR REPLACE FUNCTION public.receive_stock_purchase_items(
  p_tenant_id UUID,
  p_purchase_id UUID,
  p_items JSONB,
  p_user_id UUID,
  p_notes TEXT,
  p_shipping_cost NUMERIC(14,2) DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_role TEXT;
  v_suspended BOOLEAN;
  v_locked BOOLEAN;
  v_plan_id TEXT;
  v_purchase public.stock_purchases%ROWTYPE;
  v_item RECORD;
  v_purchase_item public.stock_purchase_items%ROWTYPE;
  v_old_cost NUMERIC(14,2);
  v_old_stock BIGINT;
  v_balance INTEGER;
  v_new_received BIGINT;
  v_count INTEGER := 0;
  v_total_received BIGINT := 0;
  v_remaining BOOLEAN;
  v_old_shipping NUMERIC(14,2) := 0;
  v_effective_shipping NUMERIC(14,2) := 0;
  v_already_allocated NUMERIC(14,2) := 0;
  v_shipping_map JSONB := '{}'::JSONB;
  v_line_shipping_share NUMERIC(14,2) := 0;
  v_shipping_alloc NUMERIC(14,2) := 0;
  v_effective_unit_cost NUMERIC(18,6);
BEGIN
  IF p_tenant_id IS NULL OR p_purchase_id IS NULL OR p_user_id IS NULL
    OR p_items IS NULL
    OR (p_notes IS NOT NULL AND pg_catalog.length(p_notes) > 2000) THEN
    RAISE EXCEPTION 'Data penerimaan pembelian tidak valid.';
  END IF;
  IF pg_catalog.jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'Data penerimaan pembelian harus berupa daftar item.';
  END IF;
  IF pg_catalog.jsonb_array_length(p_items) < 1 OR pg_catalog.jsonb_array_length(p_items) > 200 THEN
    RAISE EXCEPTION 'Penerimaan pembelian harus berisi 1 sampai 200 item.';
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
  SELECT s.plan_id INTO v_plan_id FROM public.tenant_subscriptions s
    WHERE s.tenant_id = p_tenant_id ORDER BY s.created_at DESC, s.id DESC LIMIT 1 FOR SHARE;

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
  IF v_purchase.status NOT IN ('ORDERED', 'PARTIAL') THEN
    RAISE EXCEPTION 'Status pesanan tidak dapat menerima barang.';
  END IF;

  v_old_shipping := COALESCE(v_purchase.shipping_cost, 0);
  IF p_shipping_cost IS NOT NULL THEN
    IF p_shipping_cost < 0 OR p_shipping_cost > 999999999999.99 THEN
      RAISE EXCEPTION 'Ongkos kirim tidak valid.';
    END IF;
    IF p_shipping_cost <> v_old_shipping THEN
      IF v_purchase.shipping_cost_locked_at IS NOT NULL OR EXISTS (
        SELECT 1 FROM public.stock_purchase_items AS pi
        WHERE pi.purchase_id = p_purchase_id AND pi.qty_received_base > 0
      ) THEN
        RAISE EXCEPTION 'Landed cost sudah dikunci setelah penerimaan barang dimulai.';
      END IF;
      IF p_shipping_cost > 0 AND v_plan_id NOT IN ('SALES_PRO', 'WHOLESALE') THEN
        RAISE EXCEPTION 'Ongkos kirim pembelian tersedia pada paket Pro dan Wholesale.';
      END IF;
      SELECT COALESCE(pg_catalog.sum(COALESCE(pi.shipping_cost_allocated, 0)), 0)
        INTO v_already_allocated
      FROM public.stock_purchase_items AS pi WHERE pi.purchase_id = p_purchase_id;
      IF p_shipping_cost < v_already_allocated THEN
        RAISE EXCEPTION 'Ongkos kirim tidak boleh lebih kecil dari biaya yang sudah dialokasikan sebelumnya.';
      END IF;
      UPDATE public.stock_purchases SET shipping_cost = p_shipping_cost, updated_at = pg_catalog.now()
        WHERE id = p_purchase_id AND tenant_id = p_tenant_id;
      INSERT INTO public.tenant_audit_logs (tenant_id, actor_user_id, action, entity_type, entity_id, summary, metadata)
      VALUES (p_tenant_id, p_user_id, 'PURCHASE_SHIPPING_UPDATED', 'stock_purchase', p_purchase_id,
        'Ongkos kirim pesanan pembelian diperbarui saat penerimaan.',
        pg_catalog.jsonb_build_object('old_shipping_cost', v_old_shipping, 'new_shipping_cost', p_shipping_cost));
    END IF;
    v_effective_shipping := p_shipping_cost;
  ELSE
    v_effective_shipping := v_old_shipping;
  END IF;

  IF v_effective_shipping > 0 AND EXISTS (
    SELECT 1 FROM public.stock_purchase_items AS pi
    WHERE pi.purchase_id = p_purchase_id AND (pi.unit_cost_base IS NULL OR pi.unit_cost_base <= 0)
  ) THEN
    RAISE EXCEPTION 'Harga beli wajib diisi sebelum mengalokasikan ongkos kirim.';
  END IF;

  SELECT l.is_locked INTO v_locked
  FROM public.locations AS l
  WHERE l.id = v_purchase.location_id AND l.tenant_id = p_tenant_id
  FOR UPDATE;
  IF v_locked IS NULL THEN RAISE EXCEPTION 'Lokasi penerima tidak ditemukan dalam tenant.'; END IF;
  IF v_locked THEN RAISE EXCEPTION 'Lokasi penerima sedang dikunci.'; END IF;

  IF v_effective_shipping > 0 THEN
    WITH totals AS (
      SELECT COALESCE(pg_catalog.sum(COALESCE(pi.subtotal, 0)), 0) AS total_subtotal,
             COALESCE(pg_catalog.sum(pi.qty_base), 0) AS total_qty,
             pg_catalog.round(v_effective_shipping * 100)::BIGINT AS target_cents
      FROM public.stock_purchase_items pi WHERE pi.purchase_id = p_purchase_id
    ),
    raw_alloc AS (
      SELECT pi.product_id,
        CASE WHEN t.total_subtotal > 0 THEN (COALESCE(pi.subtotal, 0) / t.total_subtotal) * t.target_cents
             ELSE (pi.qty_base::NUMERIC / NULLIF(t.total_qty, 0)) * t.target_cents END AS exact_cents,
        t.target_cents
      FROM public.stock_purchase_items pi CROSS JOIN totals t
      WHERE pi.purchase_id = p_purchase_id
    ),
    floored AS (
      SELECT product_id,
        pg_catalog.floor(COALESCE(exact_cents, 0))::BIGINT AS base_cents,
        COALESCE(exact_cents, 0) - pg_catalog.floor(COALESCE(exact_cents, 0)) AS frac,
        target_cents,
        pg_catalog.row_number() OVER (ORDER BY (COALESCE(exact_cents, 0) - pg_catalog.floor(COALESCE(exact_cents, 0))) DESC, product_id) AS rn
      FROM raw_alloc
    ),
    distributed AS (
      SELECT f.product_id,
        (f.base_cents + CASE WHEN f.rn <= GREATEST(0, f.target_cents - pg_catalog.sum(f.base_cents) OVER ()) THEN 1 ELSE 0 END)::NUMERIC / 100 AS alloc_amount
      FROM floored f
    )
    SELECT COALESCE(pg_catalog.jsonb_object_agg(product_id::TEXT, alloc_amount), '{}'::JSONB)
      INTO v_shipping_map
    FROM distributed;
  END IF;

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

    v_line_shipping_share := CASE WHEN v_effective_shipping <= 0 THEN 0
      ELSE COALESCE((v_shipping_map->>v_purchase_item.product_id::TEXT)::NUMERIC(14,2), 0) END;
    v_shipping_alloc := GREATEST(0,
      CASE WHEN v_new_received >= v_purchase_item.qty_base
        THEN v_line_shipping_share - COALESCE(v_purchase_item.shipping_cost_allocated, 0)
        ELSE pg_catalog.round(v_line_shipping_share * v_new_received / v_purchase_item.qty_base, 2)
          - COALESCE(v_purchase_item.shipping_cost_allocated, 0)
      END
    );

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
        shipping_cost_allocated = COALESCE(pi.shipping_cost_allocated, 0) + v_shipping_alloc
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

    -- Never compute AVCO from shipping alone or zero cost when unit_cost_base is NULL.
    v_effective_unit_cost := CASE WHEN v_purchase_item.unit_cost_base IS NULL THEN NULL
      ELSE ((COALESCE(v_purchase_item.subtotal, 0) * v_item.qty_receive_base / v_purchase_item.qty_base) + v_shipping_alloc)
        / NULLIF(v_item.qty_receive_base, 0) END;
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
      shipping_cost_locked_at = COALESCE(p.shipping_cost_locked_at, pg_catalog.now()),
      updated_at = pg_catalog.now()
  WHERE p.id = p_purchase_id AND p.tenant_id = p_tenant_id;

  INSERT INTO public.tenant_audit_logs (
    tenant_id, actor_user_id, action, entity_type, entity_id, summary, metadata
  ) VALUES (
    p_tenant_id, p_user_id, 'PURCHASE_ITEMS_RECEIVED', 'stock_purchase', p_purchase_id,
    'Penerimaan barang pesanan pembelian dicatat.',
    pg_catalog.jsonb_build_object('item_count', v_count, 'qty_received_base', v_total_received,
      'shipping_cost', v_effective_shipping,
      'status', CASE WHEN v_remaining THEN 'PARTIAL' ELSE 'RECEIVED' END)
  );

  RETURN pg_catalog.jsonb_build_object(
    'purchase_id', p_purchase_id,
    'item_count', v_count,
    'qty_received_base', v_total_received,
    'shipping_cost', v_effective_shipping,
    'status', CASE WHEN v_remaining THEN 'PARTIAL' ELSE 'RECEIVED' END
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.receive_stock_purchase_items(UUID,UUID,JSONB,UUID,TEXT,NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.receive_stock_purchase_items(UUID,UUID,JSONB,UUID,TEXT,NUMERIC) TO service_role;

CREATE OR REPLACE FUNCTION public.commit_product_import_batch(
  p_tenant_id UUID,
  p_user_id UUID,
  p_idempotency_key TEXT,
  p_duplicate_mode TEXT,
  p_rows JSONB,
  p_location_id UUID DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_batch_id UUID;
  v_existing_status TEXT;
  v_existing_summary JSONB;
  v_item JSONB;
  v_row_number INTEGER;
  v_action TEXT;
  v_data JSONB;
  v_product_id UUID;
  v_existing_product_id UUID;
  v_current public.products%ROWTYPE;
  v_sku TEXT;
  v_barcode TEXT;
  v_name TEXT;
  v_brand TEXT;
  v_base_unit TEXT;
  v_purchase_unit TEXT;
  v_conversion_rate INTEGER;
  v_cost_price NUMERIC;
  v_retail_price NUMERIC;
  v_wholesale_price NUMERIC;
  v_wholesale_min_qty INTEGER;
  v_is_active BOOLEAN;
  v_initial_stock INTEGER;
  v_inserted INTEGER := 0;
  v_updated INTEGER := 0;
  v_skipped INTEGER := 0;
  v_errors INTEGER := 0;
  v_results JSONB := '[]'::JSONB;
  v_summary JSONB;
BEGIN
  IF p_tenant_id IS NULL OR p_user_id IS NULL
    OR p_idempotency_key IS NULL OR pg_catalog.length(pg_catalog.btrim(p_idempotency_key)) < 8
    OR p_duplicate_mode NOT IN ('SKIP', 'UPDATE')
    OR p_rows IS NULL
  THEN
    RAISE EXCEPTION 'Data import produk tidak valid.';
  END IF;
  IF pg_catalog.jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'Data import produk harus berupa daftar baris.';
  END IF;
  IF pg_catalog.jsonb_array_length(p_rows) > 5000 THEN
    RAISE EXCEPTION 'Data import produk maksimal 5.000 baris.';
  END IF;

  IF p_location_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.locations AS l WHERE l.id = p_location_id AND l.tenant_id = p_tenant_id AND l.is_locked = FALSE
  ) THEN
    RAISE EXCEPTION 'Lokasi stok awal tidak valid atau sedang dikunci.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.users AS u
    WHERE u.id = p_user_id
      AND u.tenant_id = p_tenant_id
      AND u.is_active = TRUE
      AND u.role IN ('OWNER', 'WAREHOUSE_ADMIN')
  ) THEN
    RAISE EXCEPTION 'Pengguna tidak berhak mengimpor produk.';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_tenant_id::TEXT || ':product-import', 0)
  );

  SELECT b.id, b.status, b.summary_json
    INTO v_batch_id, v_existing_status, v_existing_summary
  FROM public.product_import_batches AS b
  WHERE b.tenant_id = p_tenant_id
    AND b.idempotency_key = p_idempotency_key;

  IF v_batch_id IS NOT NULL THEN
    IF v_existing_status = 'COMPLETED' THEN
      RETURN v_existing_summary;
    END IF;
    RAISE EXCEPTION 'Import dengan kunci ini sedang diproses.';
  END IF;

  INSERT INTO public.product_import_batches (
    tenant_id, location_id, created_by, idempotency_key, duplicate_mode, total_rows, status
  ) VALUES (
    p_tenant_id, p_location_id, p_user_id, p_idempotency_key, p_duplicate_mode,
    pg_catalog.jsonb_array_length(p_rows), 'PROCESSING'
  )
  RETURNING id INTO v_batch_id;

  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_rows)
  LOOP
    v_row_number := 0;
    v_sku := '';
    BEGIN
      IF pg_catalog.jsonb_typeof(v_item) <> 'object' THEN
        v_errors := v_errors + 1;
        v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'row_number', v_row_number, 'status', 'ERROR', 'sku', v_sku,
          'message', 'Format baris import tidak valid.'
        ));
        CONTINUE;
      END IF;

      v_row_number := CASE
        WHEN COALESCE(v_item->>'row_number', '') ~ '^[0-9]{1,9}$' THEN (v_item->>'row_number')::INTEGER
        ELSE 0
      END;
      v_action := COALESCE(v_item->>'action', 'INVALID');
      v_data := v_item->'data';
      IF pg_catalog.jsonb_typeof(v_data) = 'object' THEN
        v_sku := pg_catalog.btrim(COALESCE(v_data->>'sku', ''));
      END IF;

      v_initial_stock := COALESCE(NULLIF(v_item->>'initial_stock', '')::INTEGER, 0);
      IF v_initial_stock < 0 OR v_initial_stock > 1000000 THEN
        v_errors := v_errors + 1;
        v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('row_number', v_row_number, 'status', 'ERROR', 'sku', v_sku, 'message', 'Stok awal harus antara 0 dan 1.000.000.'));
        CONTINUE;
      END IF;
      IF v_initial_stock > 0 AND (p_location_id IS NULL OR v_action <> 'INSERT') THEN
        v_errors := v_errors + 1;
        v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('row_number', v_row_number, 'status', 'ERROR', 'sku', v_sku, 'message', 'Stok awal hanya dapat dicatat untuk produk baru dan memerlukan lokasi.'));
        CONTINUE;
      END IF;

      IF v_action = 'INVALID' THEN
        v_errors := v_errors + 1;
        v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'row_number', v_row_number, 'status', 'INVALID',
          'message', COALESCE(v_item->>'message', 'Data tidak valid.')
        ));
        CONTINUE;
      END IF;

      IF v_action = 'SKIP' THEN
        v_skipped := v_skipped + 1;
        v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'row_number', v_row_number, 'status', 'SKIPPED',
          'message', COALESCE(v_item->>'message', 'Produk dilewati sesuai pilihan.')
        ));
        CONTINUE;
      END IF;

      IF v_data IS NULL OR pg_catalog.jsonb_typeof(v_data) <> 'object'
        OR v_action NOT IN ('INSERT', 'UPDATE')
      THEN
        v_errors := v_errors + 1;
        v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'row_number', v_row_number, 'status', 'ERROR', 'sku', v_sku, 'message', 'Data atau tindakan import tidak valid.'
        ));
        CONTINUE;
      END IF;

      v_sku := pg_catalog.btrim(COALESCE(v_data->>'sku', ''));
      v_barcode := NULLIF(pg_catalog.btrim(COALESCE(v_data->>'barcode', '')), '');
      v_name := pg_catalog.btrim(COALESCE(v_data->>'name', ''));
      v_brand := NULLIF(pg_catalog.btrim(COALESCE(v_data->>'brand', '')), '');
      v_base_unit := pg_catalog.upper(pg_catalog.btrim(COALESCE(v_data->>'base_unit', 'PCS')));
      v_purchase_unit := NULLIF(pg_catalog.btrim(COALESCE(v_data->>'purchase_unit', '')), '');
      v_conversion_rate := COALESCE(NULLIF(v_data->>'conversion_rate', '')::INTEGER, 1);
      v_cost_price := COALESCE(NULLIF(v_data->>'cost_price', '')::NUMERIC, 0);
      v_retail_price := COALESCE(NULLIF(v_data->>'retail_price', '')::NUMERIC, 0);
      v_wholesale_price := NULLIF(v_data->>'wholesale_price', '')::NUMERIC;
      v_wholesale_min_qty := NULLIF(v_data->>'wholesale_min_qty', '')::INTEGER;
      v_is_active := COALESCE(NULLIF(v_data->>'is_active', '')::BOOLEAN, TRUE);
      IF v_action = 'UPDATE' THEN
        v_product_id := NULLIF(v_item->>'product_id', '')::UUID;
        IF v_product_id IS NULL THEN
          RAISE EXCEPTION 'Produk tujuan pembaruan tidak valid.';
        END IF;

        SELECT p.* INTO v_current
        FROM public.products AS p
        WHERE p.id = v_product_id AND p.tenant_id = p_tenant_id
        FOR UPDATE;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Produk tujuan pembaruan tidak ditemukan pada usaha ini.';
        END IF;

        IF v_base_unit IS DISTINCT FROM v_current.base_unit
          OR v_purchase_unit IS DISTINCT FROM v_current.purchase_unit
          OR v_conversion_rate IS DISTINCT FROM v_current.conversion_rate THEN
          v_errors := v_errors + 1;
          v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
            'row_number', v_row_number, 'status', 'ERROR', 'sku', v_sku,
            'message', 'Perubahan satuan dasar, satuan beli, atau konversi tidak diizinkan melalui import.'
          ));
          CONTINUE;
        END IF;

        SELECT p.id INTO v_existing_product_id
        FROM public.products AS p
        WHERE p.tenant_id = p_tenant_id
          AND p.id <> v_product_id
          AND (
            pg_catalog.lower(pg_catalog.btrim(p.sku)) = pg_catalog.lower(v_sku)
            OR (v_barcode IS NOT NULL AND pg_catalog.btrim(COALESCE(p.barcode, '')) = v_barcode)
          )
        LIMIT 1;
        IF v_existing_product_id IS NOT NULL THEN
          RAISE EXCEPTION 'SKU atau barcode sudah digunakan produk lain.';
        END IF;

        -- Preserve cost_price and unit/conversion fields; HPP changes require OWNER cost revaluation.
        UPDATE public.products
        SET sku = v_sku,
            barcode = v_barcode,
            name = v_name,
            brand = v_brand,
            retail_price = v_retail_price,
            wholesale_price = v_wholesale_price,
            wholesale_min_qty = v_wholesale_min_qty,
            is_active = v_is_active
        WHERE id = v_product_id AND tenant_id = p_tenant_id;

        v_updated := v_updated + 1;
        v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'row_number', v_row_number, 'status', 'UPDATED', 'sku', v_sku,
          'message', CASE
            WHEN v_cost_price IS DISTINCT FROM v_current.cost_price
              THEN 'Produk diperbarui. Harga modal dipertahankan (gunakan Koreksi HPP Owner untuk mengubah HPP).'
            ELSE 'Informasi produk berhasil diperbarui.'
          END
        ));
      ELSE
        SELECT p.id INTO v_existing_product_id
        FROM public.products AS p
        WHERE p.tenant_id = p_tenant_id
          AND (
            pg_catalog.lower(pg_catalog.btrim(p.sku)) = pg_catalog.lower(v_sku)
            OR (v_barcode IS NOT NULL AND pg_catalog.btrim(COALESCE(p.barcode, '')) = v_barcode)
          )
        LIMIT 1;

        IF v_existing_product_id IS NOT NULL THEN
          v_skipped := v_skipped + 1;
          v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
            'row_number', v_row_number, 'status', 'SKIPPED',
            'message', 'SKU atau barcode sudah digunakan produk lain.'
          ));
        ELSE
          INSERT INTO public.products (
            tenant_id, sku, barcode, name, brand, base_unit, purchase_unit,
            conversion_rate, cost_price, retail_price, wholesale_price,
            wholesale_min_qty, is_active
          ) VALUES (
            p_tenant_id, v_sku, v_barcode, v_name, v_brand, v_base_unit,
            v_purchase_unit, v_conversion_rate, v_cost_price, v_retail_price,
            v_wholesale_price, v_wholesale_min_qty, v_is_active
          ) RETURNING id INTO v_product_id;

          IF v_initial_stock > 0 THEN
            PERFORM public.process_stock_inbound(
              p_tenant_id, p_location_id, v_product_id, v_initial_stock, FALSE,
              'Stok awal import produk · Batch ' || p_idempotency_key || ' · Baris ' || v_row_number,
              p_user_id
            );
          END IF;

          v_inserted := v_inserted + 1;
          v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
            'row_number', v_row_number, 'status', 'INSERTED', 'sku', v_sku,
            'message', 'Produk berhasil ditambahkan.'
          ));
        END IF;
      END IF;
    EXCEPTION
      WHEN unique_violation THEN
        v_errors := v_errors + 1;
        v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'row_number', v_row_number, 'status', 'ERROR', 'sku', v_sku,
          'message', 'SKU sudah digunakan produk lain.'
        ));
      WHEN OTHERS THEN
        v_errors := v_errors + 1;
        v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'row_number', v_row_number, 'status', 'ERROR', 'sku', v_sku,
          'message', 'Baris gagal disimpan. Periksa kembali data produk.'
        ));
    END;
  END LOOP;

  v_summary := pg_catalog.jsonb_build_object(
    'batch_id', v_batch_id,
    'total_rows', pg_catalog.jsonb_array_length(p_rows),
    'inserted_count', v_inserted,
    'updated_count', v_updated,
    'skipped_count', v_skipped,
    'error_count', v_errors,
    'rows', v_results
  );

  UPDATE public.product_import_batches
  SET inserted_count = v_inserted,
      updated_count = v_updated,
      skipped_count = v_skipped,
      error_count = v_errors,
      status = 'COMPLETED',
      summary_json = v_summary
  WHERE id = v_batch_id AND tenant_id = p_tenant_id;

  INSERT INTO public.tenant_audit_logs (
    tenant_id, actor_user_id, action, entity_type, entity_id, summary, metadata
  ) VALUES (
    p_tenant_id, p_user_id, 'PRODUCT_BULK_IMPORT', 'product_import_batch', v_batch_id,
    'Import produk selesai: ' || v_inserted || ' ditambahkan, ' ||
      v_updated || ' diperbarui, ' || v_skipped || ' dilewati, ' || v_errors || ' bermasalah.',
    v_summary
  );

  RETURN v_summary;
END;
$function$;
REVOKE ALL ON FUNCTION public.commit_product_import_batch(UUID, UUID, TEXT, TEXT, JSONB, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commit_product_import_batch(UUID, UUID, TEXT, TEXT, JSONB, UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.process_customer_return(
  p_tenant_id UUID, p_user_id UUID, p_transaction_id UUID, p_return_location_id UUID,
  p_reason TEXT, p_items JSONB, p_settlement_type TEXT, p_refund_payment_method TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_tx public.transactions%ROWTYPE; v_user public.users%ROWTYPE; v_return_id UUID;
  v_suspended BOOLEAN; v_team_activities_enabled BOOLEAN := FALSE;
  v_item JSONB; v_ti public.transaction_items%ROWTYPE; v_qty INTEGER; v_already_returned INTEGER;
  v_balance INTEGER; v_old_stock BIGINT; v_old_cost NUMERIC(14,2);
  v_condition TEXT; v_damaged_units BIGINT := 0;
  v_refund NUMERIC(14,2) := 0; v_count INTEGER := 0;
BEGIN
  IF p_tenant_id IS NULL OR p_user_id IS NULL OR p_transaction_id IS NULL OR p_return_location_id IS NULL
    OR p_reason IS NULL OR pg_catalog.length(pg_catalog.btrim(p_reason)) NOT BETWEEN 1 AND 500
    OR p_items IS NULL THEN
    RAISE EXCEPTION 'Data retur tidak valid.';
  END IF;
  IF pg_catalog.jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'Data retur harus berupa daftar item.';
  END IF;
  IF pg_catalog.jsonb_array_length(p_items) < 1 OR pg_catalog.jsonb_array_length(p_items) > 200 THEN
    RAISE EXCEPTION 'Retur harus berisi 1 sampai 200 item.';
  END IF;
  SELECT t.is_suspended INTO v_suspended FROM public.tenants t WHERE t.id = p_tenant_id FOR SHARE;
  IF v_suspended IS DISTINCT FROM FALSE THEN RAISE EXCEPTION 'Usaha tidak ditemukan atau sedang ditangguhkan.'; END IF;
  PERFORM public.assert_active_subscription(p_tenant_id, FALSE);
  SELECT COALESCE(sp.allow_stock_transfer = TRUE AND sp.max_staff IS DISTINCT FROM 0, FALSE)
    INTO v_team_activities_enabled
  FROM public.tenant_subscriptions ts
  JOIN public.subscription_plans sp ON sp.id = ts.plan_id
  WHERE ts.tenant_id = p_tenant_id
  ORDER BY ts.created_at DESC, ts.id DESC
  LIMIT 1;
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
  IF v_tx.payment_method = 'CREDIT'
     AND p_settlement_type IN ('CASH_REFUND', 'NON_CASH_REFUND') THEN
    RAISE EXCEPTION 'CREDIT_RETURN_REFUND_NOT_ALLOWED';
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
    v_condition := COALESCE(NULLIF(pg_catalog.upper(pg_catalog.btrim(v_item->>'item_condition')), ''), 'SELLABLE');
    IF v_condition NOT IN ('SELLABLE', 'DAMAGED') THEN RAISE EXCEPTION 'Kondisi barang retur tidak valid.'; END IF;
    v_qty := (v_item->>'qty')::INTEGER;
    IF v_qty <= 0 THEN RAISE EXCEPTION 'Jumlah retur harus lebih dari nol.'; END IF;
    SELECT ti.* INTO v_ti FROM public.transaction_items ti
      WHERE ti.id = (v_item->>'transaction_item_id')::UUID AND ti.transaction_id = p_transaction_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Item tidak termasuk dalam transaksi asal.'; END IF;
    SELECT COALESCE(pg_catalog.sum(cri.qty), 0)::INTEGER INTO v_already_returned
      FROM public.customer_return_items cri JOIN public.customer_returns cr ON cr.id = cri.return_id
      WHERE cr.tenant_id = p_tenant_id AND cr.transaction_id = p_transaction_id AND cri.transaction_item_id = v_ti.id;
    IF v_qty > (v_ti.qty - v_already_returned) THEN RAISE EXCEPTION 'Jumlah retur melebihi sisa barang yang belum diretur.'; END IF;
    INSERT INTO public.customer_return_items (return_id, transaction_item_id, product_id, qty, selling_price_snapshot, cost_price_snapshot, refund_subtotal, item_condition)
      VALUES (v_return_id, v_ti.id, v_ti.product_id, v_qty, v_ti.selling_price, v_ti.cost_price_snapshot, pg_catalog.round(v_ti.selling_price * v_qty, 2), v_condition);
    IF v_condition = 'DAMAGED' THEN
      v_damaged_units := v_damaged_units + v_qty;
    ELSE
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
      INSERT INTO public.stock_ledgers (tenant_id, location_id, product_id, reference_type, reference_id, qty_change, balance_after, unit_cost_snapshot, notes, created_by)
        VALUES (p_tenant_id, p_return_location_id, v_ti.product_id, 'CUSTOMER_RETURN', v_return_id, v_qty, v_balance, v_ti.cost_price_snapshot, 'Retur pembeli: ' || pg_catalog.btrim(p_reason), p_user_id);
    END IF;
    v_refund := v_refund + pg_catalog.round(v_ti.selling_price * v_qty, 2);
    v_count := v_count + 1;
  END LOOP;
  IF v_count = 0 THEN RAISE EXCEPTION 'Pilih minimal satu item retur.'; END IF;
  IF v_damaged_units > 0 AND v_team_activities_enabled THEN
    INSERT INTO public.team_activities (tenant_id, entity_type, entity_id, title, notes, priority, created_by)
    VALUES (p_tenant_id, 'RETURN', v_return_id, 'Tindak lanjuti retur barang rusak',
      'Terdapat ' || v_damaged_units::TEXT || ' unit barang rusak dari retur nota ' || v_tx.invoice_number || '. Periksa dan tindak lanjuti di luar stok siap jual.', 'HIGH', p_user_id);
  END IF;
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
