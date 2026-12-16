-- Warehouse operations: audited stock counts and Sales stock returns.
CREATE TABLE IF NOT EXISTS public.stock_opnames (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  location_id UUID NOT NULL REFERENCES public.locations(id),
  product_id UUID NOT NULL REFERENCES public.products(id),
  system_qty INTEGER NOT NULL,
  counted_qty INTEGER NOT NULL CHECK (counted_qty >= 0),
  difference_qty INTEGER NOT NULL,
  notes TEXT,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.sales_stock_returns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  sales_location_id UUID NOT NULL REFERENCES public.locations(id),
  warehouse_location_id UUID NOT NULL REFERENCES public.locations(id),
  notes TEXT,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.sales_stock_return_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  return_id UUID NOT NULL REFERENCES public.sales_stock_returns(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id),
  qty_returned INTEGER NOT NULL CHECK (qty_returned >= 0),
  qty_damaged INTEGER NOT NULL CHECK (qty_damaged >= 0),
  CHECK (qty_returned + qty_damaged > 0)
);
ALTER TABLE public.stock_opnames ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_stock_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_stock_return_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.stock_opnames, public.sales_stock_returns, public.sales_stock_return_items FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.process_stock_opname(
  p_tenant_id UUID, p_location_id UUID, p_product_id UUID,
  p_counted_qty INTEGER, p_notes TEXT, p_user_id UUID
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_role TEXT; v_suspended BOOLEAN; v_locked BOOLEAN; v_system_qty INTEGER;
  v_difference INTEGER; v_opname_id UUID; v_balance INTEGER;
BEGIN
  IF p_counted_qty IS NULL OR p_counted_qty < 0 OR p_counted_qty > 2147483647 THEN
    RAISE EXCEPTION 'Jumlah hasil opname tidak valid.';
  END IF;
  SELECT t.is_suspended INTO v_suspended FROM public.tenants t WHERE t.id=p_tenant_id FOR SHARE;
  IF v_suspended IS DISTINCT FROM FALSE THEN RAISE EXCEPTION 'Usaha tidak ditemukan atau sedang ditangguhkan.'; END IF;
  SELECT u.role INTO v_role FROM public.users u WHERE u.id=p_user_id AND u.tenant_id=p_tenant_id AND u.is_active FOR SHARE;
  IF v_role IS NULL OR v_role NOT IN ('OWNER','WAREHOUSE_ADMIN') THEN RAISE EXCEPTION 'Pengguna tidak berhak melakukan stock opname.'; END IF;
  SELECT l.is_locked INTO v_locked FROM public.locations l WHERE l.id=p_location_id AND l.tenant_id=p_tenant_id FOR UPDATE;
  IF v_locked IS NULL THEN RAISE EXCEPTION 'Lokasi stok tidak ditemukan.'; END IF;
  IF v_locked THEN RAISE EXCEPTION 'Lokasi stok sedang dikunci.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id=p_product_id AND p.tenant_id=p_tenant_id AND p.is_active) THEN
    RAISE EXCEPTION 'Produk tidak ditemukan atau tidak aktif.';
  END IF;
  INSERT INTO public.location_stocks (tenant_id,location_id,product_id,quantity)
  VALUES (p_tenant_id,p_location_id,p_product_id,0)
  ON CONFLICT (location_id,product_id) DO NOTHING;
  SELECT s.quantity INTO v_system_qty FROM public.location_stocks s
  WHERE s.tenant_id=p_tenant_id AND s.location_id=p_location_id AND s.product_id=p_product_id FOR UPDATE;
  v_difference := p_counted_qty-v_system_qty;
  INSERT INTO public.stock_opnames (tenant_id,location_id,product_id,system_qty,counted_qty,difference_qty,notes,created_by)
  VALUES (p_tenant_id,p_location_id,p_product_id,v_system_qty,p_counted_qty,v_difference,NULLIF(pg_catalog.btrim(p_notes),''),p_user_id)
  RETURNING id INTO v_opname_id;
  UPDATE public.location_stocks SET quantity=p_counted_qty,updated_at=pg_catalog.now()
  WHERE tenant_id=p_tenant_id AND location_id=p_location_id AND product_id=p_product_id
  RETURNING quantity INTO v_balance;
  IF v_difference <> 0 THEN
    INSERT INTO public.stock_ledgers (tenant_id,location_id,product_id,reference_type,reference_id,qty_change,balance_after,notes,created_by)
    VALUES (p_tenant_id,p_location_id,p_product_id,'STOCK_OPNAME',v_opname_id,v_difference,v_balance,
      COALESCE(NULLIF(pg_catalog.btrim(p_notes),''),'Penyesuaian hasil stock opname'),p_user_id);
  END IF;
  RETURN pg_catalog.jsonb_build_object('opname_id',v_opname_id,'system_qty',v_system_qty,'counted_qty',p_counted_qty,'difference_qty',v_difference,'balance_after',v_balance);
END;
$$;

CREATE OR REPLACE FUNCTION public.process_sales_stock_return(
  p_tenant_id UUID, p_sales_location_id UUID, p_warehouse_location_id UUID,
  p_items JSONB, p_notes TEXT, p_user_id UUID
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_role TEXT; v_suspended BOOLEAN; v_sales_type TEXT; v_warehouse_type TEXT;
  v_sales_locked BOOLEAN; v_warehouse_locked BOOLEAN; v_item RECORD;
  v_available INTEGER; v_sales_balance INTEGER; v_warehouse_balance INTEGER; v_return_id UUID;
BEGIN
  IF p_sales_location_id IS NULL OR p_warehouse_location_id IS NULL OR p_sales_location_id=p_warehouse_location_id
    OR p_items IS NULL OR pg_catalog.jsonb_typeof(p_items)<>'array'
    OR pg_catalog.jsonb_array_length(p_items)<1 OR pg_catalog.jsonb_array_length(p_items)>200 THEN
    RAISE EXCEPTION 'Data penerimaan sisa Sales tidak valid.';
  END IF;
  SELECT t.is_suspended INTO v_suspended FROM public.tenants t WHERE t.id=p_tenant_id FOR SHARE;
  IF v_suspended IS DISTINCT FROM FALSE THEN RAISE EXCEPTION 'Usaha tidak ditemukan atau sedang ditangguhkan.'; END IF;
  SELECT u.role INTO v_role FROM public.users u WHERE u.id=p_user_id AND u.tenant_id=p_tenant_id AND u.is_active FOR SHARE;
  IF v_role IS NULL OR v_role NOT IN ('OWNER','WAREHOUSE_ADMIN') THEN RAISE EXCEPTION 'Pengguna tidak berhak menerima sisa stok Sales.'; END IF;
  SELECT l.type,l.is_locked INTO v_sales_type,v_sales_locked FROM public.locations l
    WHERE l.id=p_sales_location_id AND l.tenant_id=p_tenant_id FOR UPDATE;
  SELECT l.type,l.is_locked INTO v_warehouse_type,v_warehouse_locked FROM public.locations l
    WHERE l.id=p_warehouse_location_id AND l.tenant_id=p_tenant_id FOR UPDATE;
  IF v_sales_type IS DISTINCT FROM 'SALES_AGENT' OR v_warehouse_type IS DISTINCT FROM 'WAREHOUSE' THEN
    RAISE EXCEPTION 'Lokasi asal harus Stok Sales dan tujuan harus Gudang.';
  END IF;
  IF v_sales_locked OR v_warehouse_locked THEN RAISE EXCEPTION 'Lokasi asal atau tujuan sedang dikunci.'; END IF;
  FOR v_item IN SELECT x.product_id, SUM(x.qty_returned)::INTEGER qty_returned, SUM(x.qty_damaged)::INTEGER qty_damaged
    FROM pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID,qty_returned INTEGER,qty_damaged INTEGER)
    GROUP BY x.product_id ORDER BY x.product_id
  LOOP
    IF v_item.product_id IS NULL OR COALESCE(v_item.qty_returned,0)<0 OR COALESCE(v_item.qty_damaged,0)<0
      OR v_item.qty_returned+v_item.qty_damaged<1 OR v_item.qty_returned+v_item.qty_damaged>1000000 THEN
      RAISE EXCEPTION 'Rincian jumlah sisa Sales tidak valid.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id=v_item.product_id AND p.tenant_id=p_tenant_id AND p.is_active) THEN
      RAISE EXCEPTION 'Produk tidak ditemukan atau tidak aktif.';
    END IF;
    SELECT s.quantity INTO v_available FROM public.location_stocks s
      WHERE s.tenant_id=p_tenant_id AND s.location_id=p_sales_location_id AND s.product_id=v_item.product_id FOR UPDATE;
    IF COALESCE(v_available,0)<v_item.qty_returned+v_item.qty_damaged THEN
      RAISE EXCEPTION 'Stok Sales tidak mencukupi untuk pengembalian produk %.',v_item.product_id;
    END IF;
  END LOOP;
  INSERT INTO public.sales_stock_returns (tenant_id,sales_location_id,warehouse_location_id,notes,created_by)
  VALUES (p_tenant_id,p_sales_location_id,p_warehouse_location_id,NULLIF(pg_catalog.btrim(p_notes),''),p_user_id)
  RETURNING id INTO v_return_id;
  FOR v_item IN SELECT x.product_id, SUM(x.qty_returned)::INTEGER qty_returned, SUM(x.qty_damaged)::INTEGER qty_damaged
    FROM pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID,qty_returned INTEGER,qty_damaged INTEGER)
    GROUP BY x.product_id ORDER BY x.product_id
  LOOP
    UPDATE public.location_stocks SET quantity=quantity-v_item.qty_returned-v_item.qty_damaged,updated_at=pg_catalog.now()
      WHERE tenant_id=p_tenant_id AND location_id=p_sales_location_id AND product_id=v_item.product_id RETURNING quantity INTO v_sales_balance;
    IF v_item.qty_returned>0 THEN
      INSERT INTO public.location_stocks (tenant_id,location_id,product_id,quantity)
      VALUES (p_tenant_id,p_warehouse_location_id,v_item.product_id,v_item.qty_returned)
      ON CONFLICT (location_id,product_id) DO UPDATE SET quantity=public.location_stocks.quantity+EXCLUDED.quantity,updated_at=pg_catalog.now()
      RETURNING quantity INTO v_warehouse_balance;
    ELSE
      SELECT s.quantity INTO v_warehouse_balance FROM public.location_stocks s
        WHERE s.tenant_id=p_tenant_id AND s.location_id=p_warehouse_location_id AND s.product_id=v_item.product_id;
    END IF;
    INSERT INTO public.sales_stock_return_items (return_id,product_id,qty_returned,qty_damaged)
      VALUES (v_return_id,v_item.product_id,v_item.qty_returned,v_item.qty_damaged);
    INSERT INTO public.stock_ledgers (tenant_id,location_id,product_id,reference_type,reference_id,qty_change,balance_after,notes,created_by)
      VALUES (p_tenant_id,p_sales_location_id,v_item.product_id,'SALES_RETURN_OUT',v_return_id,-(v_item.qty_returned+v_item.qty_damaged),v_sales_balance,
        'Setoran sisa Sales ke gudang',p_user_id);
    IF v_item.qty_returned>0 THEN
      INSERT INTO public.stock_ledgers (tenant_id,location_id,product_id,reference_type,reference_id,qty_change,balance_after,notes,created_by)
        VALUES (p_tenant_id,p_warehouse_location_id,v_item.product_id,'SALES_RETURN_IN',v_return_id,v_item.qty_returned,v_warehouse_balance,
          'Sisa stok Sales diterima gudang',p_user_id);
    END IF;
    IF v_item.qty_damaged>0 THEN
      INSERT INTO public.stock_ledgers (tenant_id,location_id,product_id,reference_type,reference_id,qty_change,balance_after,notes,created_by)
        VALUES (p_tenant_id,p_sales_location_id,v_item.product_id,'SALES_DAMAGED',v_return_id,0,v_sales_balance,
          'Barang rusak saat setoran Sales: '||v_item.qty_damaged,p_user_id);
    END IF;
  END LOOP;
  RETURN pg_catalog.jsonb_build_object('return_id',v_return_id,'status','COMPLETED');
END;
$$;
REVOKE ALL ON FUNCTION public.process_stock_opname(UUID,UUID,UUID,INTEGER,TEXT,UUID) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.process_sales_stock_return(UUID,UUID,UUID,JSONB,TEXT,UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.process_stock_opname(UUID,UUID,UUID,INTEGER,TEXT,UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.process_sales_stock_return(UUID,UUID,UUID,JSONB,TEXT,UUID) TO service_role;
