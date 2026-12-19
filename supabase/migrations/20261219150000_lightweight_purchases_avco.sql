-- Blok 3: lightweight supplier purchases and weighted-average cost.
-- Additive only. Do not apply to production until reviewed and explicitly approved.

CREATE TABLE public.suppliers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL CHECK (pg_catalog.length(pg_catalog.btrim(name)) BETWEEN 2 AND 120),
  phone VARCHAR(30),
  notes TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  UNIQUE (tenant_id, id)
);

CREATE TABLE public.stock_purchases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  location_id UUID NOT NULL REFERENCES public.locations(id),
  supplier_id UUID,
  supplier_invoice VARCHAR(80),
  notes TEXT,
  total_cost NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT stock_purchases_supplier_tenant_fk
    FOREIGN KEY (tenant_id, supplier_id) REFERENCES public.suppliers(tenant_id, id)
);

CREATE TABLE public.stock_purchase_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id UUID NOT NULL REFERENCES public.stock_purchases(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id),
  qty_input INTEGER NOT NULL CHECK (qty_input > 0),
  use_purchase_unit BOOLEAN NOT NULL DEFAULT FALSE,
  qty_base INTEGER NOT NULL CHECK (qty_base > 0),
  unit_cost_base NUMERIC(18,6) CHECK (unit_cost_base IS NULL OR unit_cost_base > 0),
  subtotal NUMERIC(14,2) CHECK (subtotal IS NULL OR subtotal >= 0)
);

CREATE INDEX suppliers_tenant_active_name_idx ON public.suppliers (tenant_id, is_active, name);
CREATE INDEX stock_purchases_tenant_created_idx ON public.stock_purchases (tenant_id, created_at DESC);
CREATE INDEX stock_purchase_items_purchase_idx ON public.stock_purchase_items (purchase_id);
CREATE INDEX stock_purchase_items_product_idx ON public.stock_purchase_items (product_id);

ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_purchase_items ENABLE ROW LEVEL SECURITY;

-- RLS remains enabled as defense in depth; browser roles receive no direct table access.
DROP POLICY IF EXISTS suppliers_tenant_isolation ON public.suppliers;
CREATE POLICY suppliers_tenant_isolation ON public.suppliers
  FOR ALL TO authenticated
  USING (tenant_id = (SELECT public.current_user_tenant_id()))
  WITH CHECK (tenant_id = (SELECT public.current_user_tenant_id()));

DROP POLICY IF EXISTS stock_purchases_tenant_isolation ON public.stock_purchases;
CREATE POLICY stock_purchases_tenant_isolation ON public.stock_purchases
  FOR ALL TO authenticated
  USING (tenant_id = (SELECT public.current_user_tenant_id()))
  WITH CHECK (tenant_id = (SELECT public.current_user_tenant_id()));

DROP POLICY IF EXISTS stock_purchase_items_tenant_isolation ON public.stock_purchase_items;
CREATE POLICY stock_purchase_items_tenant_isolation ON public.stock_purchase_items
  FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.stock_purchases p
    WHERE p.id = purchase_id AND p.tenant_id = (SELECT public.current_user_tenant_id())
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.stock_purchases p
    WHERE p.id = purchase_id AND p.tenant_id = (SELECT public.current_user_tenant_id())
  ));

REVOKE ALL ON TABLE public.suppliers, public.stock_purchases, public.stock_purchase_items
  FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON TABLE public.suppliers, public.stock_purchases, public.stock_purchase_items
  TO service_role;

CREATE OR REPLACE FUNCTION public.process_stock_purchase(
  p_tenant_id UUID,
  p_location_id UUID,
  p_supplier_id UUID,
  p_supplier_invoice TEXT,
  p_notes TEXT,
  p_items JSONB,
  p_user_id UUID
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_role TEXT;
  v_suspended BOOLEAN;
  v_location_locked BOOLEAN;
  v_purchase_id UUID;
  v_item RECORD;
  v_conversion INTEGER;
  v_purchase_unit TEXT;
  v_product_active BOOLEAN;
  v_old_cost NUMERIC(14,2);
  v_old_stock BIGINT;
  v_new_balance INTEGER;
  v_qty_base BIGINT;
  v_unit_cost_input NUMERIC(14,2);
  v_unit_cost_base NUMERIC(18,6);
  v_subtotal NUMERIC(14,2);
  v_total_cost NUMERIC(14,2) := 0;
  v_item_count INTEGER := 0;
BEGIN
  IF p_tenant_id IS NULL OR p_location_id IS NULL OR p_user_id IS NULL
    OR p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array'
    OR pg_catalog.jsonb_array_length(p_items) < 1 OR pg_catalog.jsonb_array_length(p_items) > 200
    OR (p_supplier_invoice IS NOT NULL AND pg_catalog.length(p_supplier_invoice) > 80)
    OR (p_notes IS NOT NULL AND pg_catalog.length(p_notes) > 2000)
  THEN
    RAISE EXCEPTION 'Data pembelian tidak valid.';
  END IF;

  SELECT t.is_suspended INTO v_suspended
  FROM public.tenants AS t WHERE t.id = p_tenant_id FOR SHARE;
  IF v_suspended IS DISTINCT FROM FALSE THEN
    RAISE EXCEPTION 'Usaha tidak ditemukan atau sedang ditangguhkan.';
  END IF;

  PERFORM public.assert_active_subscription(p_tenant_id, FALSE);

  SELECT u.role INTO v_role
  FROM public.users AS u
  WHERE u.id = p_user_id AND u.tenant_id = p_tenant_id AND u.is_active = TRUE
  FOR SHARE;
  IF v_role IS NULL OR v_role NOT IN ('OWNER', 'WAREHOUSE_ADMIN') THEN
    RAISE EXCEPTION 'Pengguna tidak berhak mencatat pembelian.';
  END IF;

  SELECT l.is_locked INTO v_location_locked
  FROM public.locations AS l
  WHERE l.id = p_location_id AND l.tenant_id = p_tenant_id
  FOR UPDATE;
  IF v_location_locked IS NULL THEN
    RAISE EXCEPTION 'Lokasi penerima tidak ditemukan dalam tenant.';
  END IF;
  IF v_location_locked THEN
    RAISE EXCEPTION 'Lokasi penerima sedang dikunci.';
  END IF;

  IF p_supplier_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.suppliers s
    WHERE s.id = p_supplier_id AND s.tenant_id = p_tenant_id AND s.is_active = TRUE
  ) THEN
    RAISE EXCEPTION 'Pemasok tidak ditemukan atau tidak aktif.';
  END IF;

  INSERT INTO public.stock_purchases (
    tenant_id, location_id, supplier_id, supplier_invoice, notes, created_by
  ) VALUES (
    p_tenant_id, p_location_id, p_supplier_id,
    NULLIF(pg_catalog.btrim(p_supplier_invoice), ''),
    NULLIF(pg_catalog.btrim(p_notes), ''), p_user_id
  ) RETURNING id INTO v_purchase_id;

  FOR v_item IN
    SELECT item.product_id, item.qty_input, COALESCE(item.use_purchase_unit, FALSE) AS use_purchase_unit,
      item.unit_cost
    FROM pg_catalog.jsonb_to_recordset(p_items)
      AS item(product_id UUID, qty_input INTEGER, use_purchase_unit BOOLEAN, unit_cost NUMERIC)
    ORDER BY item.product_id
  LOOP
    v_item_count := v_item_count + 1;
    IF v_item.product_id IS NULL OR v_item.qty_input IS NULL
      OR v_item.qty_input < 1 OR v_item.qty_input > 1000000
      OR (v_item.unit_cost IS NOT NULL AND (v_item.unit_cost <= 0 OR v_item.unit_cost > 999999999999.99))
    THEN
      RAISE EXCEPTION 'Detail barang pembelian tidak valid.';
    END IF;

    SELECT p.conversion_rate, p.purchase_unit, p.is_active, p.cost_price
      INTO v_conversion, v_purchase_unit, v_product_active, v_old_cost
    FROM public.products AS p
    WHERE p.id = v_item.product_id AND p.tenant_id = p_tenant_id
    FOR UPDATE;
    IF v_conversion IS NULL OR v_product_active IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'Produk pembelian tidak ditemukan atau tidak aktif.';
    END IF;
    IF v_item.use_purchase_unit AND NULLIF(pg_catalog.btrim(v_purchase_unit), '') IS NULL THEN
      RAISE EXCEPTION 'Produk ini tidak memiliki satuan pembelian.';
    END IF;

    v_qty_base := v_item.qty_input::BIGINT *
      CASE WHEN v_item.use_purchase_unit THEN v_conversion::BIGINT ELSE 1::BIGINT END;
    IF v_qty_base < 1 OR v_qty_base > 2147483647 THEN
      RAISE EXCEPTION 'Jumlah hasil konversi melebihi batas penyimpanan.';
    END IF;

    v_unit_cost_input := v_item.unit_cost;
    v_unit_cost_base := CASE
      WHEN v_unit_cost_input IS NULL THEN NULL
      WHEN v_item.use_purchase_unit THEN v_unit_cost_input / v_conversion
      ELSE v_unit_cost_input
    END;
    v_subtotal := CASE WHEN v_unit_cost_base IS NULL THEN NULL
      ELSE (v_qty_base * v_unit_cost_base)::NUMERIC(14,2) END;

    INSERT INTO public.location_stocks (tenant_id, location_id, product_id, quantity, updated_at)
    VALUES (p_tenant_id, p_location_id, v_item.product_id, 0, pg_catalog.now())
    ON CONFLICT (location_id, product_id) DO NOTHING;

    SELECT s.quantity INTO v_new_balance
    FROM public.location_stocks AS s
    WHERE s.tenant_id = p_tenant_id AND s.location_id = p_location_id
      AND s.product_id = v_item.product_id
    FOR UPDATE;

    IF v_new_balance IS NULL OR v_new_balance::BIGINT + v_qty_base > 2147483647 THEN
      RAISE EXCEPTION 'Saldo stok melebihi batas penyimpanan.';
    END IF;

    UPDATE public.location_stocks AS s
    SET quantity = s.quantity + v_qty_base::INTEGER, updated_at = pg_catalog.now()
    WHERE s.tenant_id = p_tenant_id AND s.location_id = p_location_id
      AND s.product_id = v_item.product_id
    RETURNING s.quantity INTO v_new_balance;

    INSERT INTO public.stock_purchase_items (
      purchase_id, product_id, qty_input, use_purchase_unit, qty_base, unit_cost_base, subtotal
    ) VALUES (
      v_purchase_id, v_item.product_id, v_item.qty_input, v_item.use_purchase_unit,
      v_qty_base::INTEGER, v_unit_cost_base, v_subtotal
    );

    INSERT INTO public.stock_ledgers (
      tenant_id, location_id, product_id, reference_type, reference_id,
      qty_change, balance_after, notes, created_by
    ) VALUES (
      p_tenant_id, p_location_id, v_item.product_id, 'PURCHASE_IN', v_purchase_id,
      v_qty_base::INTEGER, v_new_balance, 'Pembelian stok', p_user_id
    );

    IF v_unit_cost_base IS NOT NULL AND v_unit_cost_base > 0 THEN
      SELECT COALESCE(pg_catalog.sum(s.quantity), 0)::BIGINT INTO v_old_stock
      FROM public.location_stocks AS s
      WHERE s.tenant_id = p_tenant_id AND s.product_id = v_item.product_id;
      v_old_stock := GREATEST(0, v_old_stock - v_qty_base);
      UPDATE public.products AS p
      SET cost_price = CASE
        WHEN v_old_stock <= 0 THEN v_unit_cost_base
        ELSE (((v_old_stock::NUMERIC * v_old_cost) + (v_qty_base * v_unit_cost_base))
          / (v_old_stock + v_qty_base))::NUMERIC(14,2)
      END
      WHERE p.id = v_item.product_id AND p.tenant_id = p_tenant_id;
    END IF;

    IF v_subtotal IS NOT NULL THEN v_total_cost := v_total_cost + v_subtotal; END IF;
  END LOOP;

  IF v_item_count < 1 THEN RAISE EXCEPTION 'Pembelian harus memiliki minimal satu barang.'; END IF;

  UPDATE public.stock_purchases AS p
  SET total_cost = v_total_cost
  WHERE p.id = v_purchase_id AND p.tenant_id = p_tenant_id;

  RETURN pg_catalog.jsonb_build_object(
    'purchase_id', v_purchase_id, 'item_count', v_item_count, 'total_cost', v_total_cost
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.process_stock_purchase(UUID, UUID, UUID, TEXT, TEXT, JSONB, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_stock_purchase(UUID, UUID, UUID, TEXT, TEXT, JSONB, UUID)
  TO service_role;
