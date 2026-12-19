-- JalurStok Gelombang 3: reconciliation, bulk opname and team activities.
-- Additive only. The existing public.process_stock_opname(UUID,UUID,UUID,INTEGER,TEXT,UUID) is unchanged.

CREATE TABLE public.team_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  entity_type VARCHAR(32) CHECK (entity_type IN ('PRODUCT','PURCHASE','SALES_DEPOSIT','RETURN','RECONCILIATION','OPNAME','GENERAL')),
  entity_id UUID,
  title VARCHAR(160) NOT NULL CHECK (pg_catalog.length(pg_catalog.btrim(title)) BETWEEN 1 AND 160),
  notes TEXT CHECK (notes IS NULL OR pg_catalog.length(notes) <= 4000),
  priority VARCHAR(16) NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('LOW','NORMAL','HIGH')),
  due_date DATE,
  assigned_to UUID REFERENCES public.users(id),
  status VARCHAR(16) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','DONE','CANCELLED')),
  created_by UUID REFERENCES public.users(id),
  completed_by UUID REFERENCES public.users(id),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX team_activities_tenant_status_due_idx ON public.team_activities (tenant_id,status,due_date);
CREATE INDEX team_activities_tenant_assignee_status_idx ON public.team_activities (tenant_id,assigned_to,status);
ALTER TABLE public.team_activities ENABLE ROW LEVEL SECURITY;
CREATE POLICY team_activities_tenant_isolation ON public.team_activities
  USING (tenant_id=(SELECT public.current_user_tenant_id()))
  WITH CHECK (tenant_id=(SELECT public.current_user_tenant_id()));
REVOKE ALL ON TABLE public.team_activities FROM PUBLIC,anon,authenticated;
GRANT ALL ON TABLE public.team_activities TO service_role;

CREATE TABLE public.cash_reconciliations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  location_id UUID NOT NULL REFERENCES public.locations(id),
  reconciliation_date DATE NOT NULL,
  opening_cash NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (opening_cash>=0),
  cash_sales NUMERIC(14,2) NOT NULL DEFAULT 0,
  cash_refunds NUMERIC(14,2) NOT NULL DEFAULT 0,
  expected_cash NUMERIC(14,2) NOT NULL DEFAULT 0,
  actual_cash NUMERIC(14,2) NOT NULL CHECK (actual_cash>=0),
  cash_difference NUMERIC(14,2) NOT NULL DEFAULT 0,
  non_cash_sales NUMERIC(14,2) NOT NULL DEFAULT 0,
  non_cash_refunds NUMERIC(14,2) NOT NULL DEFAULT 0,
  expected_non_cash NUMERIC(14,2) NOT NULL DEFAULT 0,
  actual_non_cash NUMERIC(14,2) NOT NULL CHECK (actual_non_cash>=0),
  non_cash_difference NUMERIC(14,2) NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'BALANCED' CHECK (status IN ('BALANCED','DISCREPANCY','REVIEWED')),
  notes TEXT,
  created_by UUID REFERENCES public.users(id),
  reviewed_by UUID REFERENCES public.users(id),
  reviewed_at TIMESTAMPTZ,
  review_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  UNIQUE (tenant_id,location_id,reconciliation_date)
);
CREATE INDEX cash_reconciliations_tenant_date_idx ON public.cash_reconciliations (tenant_id,reconciliation_date DESC);
ALTER TABLE public.cash_reconciliations ENABLE ROW LEVEL SECURITY;
CREATE POLICY cash_reconciliations_tenant_isolation ON public.cash_reconciliations
  USING (tenant_id=(SELECT public.current_user_tenant_id()))
  WITH CHECK (tenant_id=(SELECT public.current_user_tenant_id()));
REVOKE ALL ON TABLE public.cash_reconciliations FROM PUBLIC,anon,authenticated;
GRANT ALL ON TABLE public.cash_reconciliations TO service_role;

CREATE OR REPLACE FUNCTION public.submit_cash_reconciliation_v1(
  p_tenant_id UUID,p_user_id UUID,p_location_id UUID,
  p_opening_cash NUMERIC,p_actual_cash NUMERIC,p_actual_non_cash NUMERIC,p_notes TEXT
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_role TEXT;
  v_assigned_location UUID;
  v_suspended BOOLEAN;
  v_date DATE := (pg_catalog.now() AT TIME ZONE 'Asia/Jakarta')::DATE;
  v_start TIMESTAMPTZ;
  v_end TIMESTAMPTZ;
  v_cash_sales NUMERIC(14,2);
  v_non_cash_sales NUMERIC(14,2);
  v_cash_refunds NUMERIC(14,2);
  v_non_cash_refunds NUMERIC(14,2);
  v_expected_cash NUMERIC(14,2);
  v_expected_non_cash NUMERIC(14,2);
  v_cash_diff NUMERIC(14,2);
  v_non_cash_diff NUMERIC(14,2);
  v_status TEXT;
  v_id UUID;
  v_existing_status TEXT;
  v_activity_title TEXT;
BEGIN
  IF p_tenant_id IS NULL OR p_user_id IS NULL OR p_location_id IS NULL
    OR p_opening_cash IS NULL OR p_actual_cash IS NULL OR p_actual_non_cash IS NULL
    OR p_opening_cash<0 OR p_actual_cash<0 OR p_actual_non_cash<0
    OR p_opening_cash>999999999999.99 OR p_actual_cash>999999999999.99
    OR p_actual_non_cash>999999999999.99
    OR pg_catalog.round(p_opening_cash,2)<>p_opening_cash
    OR pg_catalog.round(p_actual_cash,2)<>p_actual_cash
    OR pg_catalog.round(p_actual_non_cash,2)<>p_actual_non_cash
    OR (p_notes IS NOT NULL AND pg_catalog.length(p_notes)>2000) THEN
    RAISE EXCEPTION 'Input rekonsiliasi tidak valid.';
  END IF;
  SELECT t.is_suspended INTO v_suspended FROM public.tenants t WHERE t.id=p_tenant_id FOR SHARE;
  IF v_suspended IS DISTINCT FROM FALSE THEN RAISE EXCEPTION 'Usaha tidak ditemukan atau sedang ditangguhkan.'; END IF;
  PERFORM public.assert_active_subscription(p_tenant_id,FALSE);
  SELECT u.role,u.assigned_location_id INTO v_role,v_assigned_location
    FROM public.users u WHERE u.id=p_user_id AND u.tenant_id=p_tenant_id AND u.is_active=TRUE FOR SHARE;
  IF v_role IS NULL OR v_role NOT IN ('OWNER','CASHIER') THEN RAISE EXCEPTION 'Pengguna tidak berhak melakukan tutup kasir.'; END IF;
  IF v_role='CASHIER' AND v_assigned_location IS DISTINCT FROM p_location_id THEN
    RAISE EXCEPTION 'Lokasi tutup kasir tidak sesuai penugasan.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.locations l WHERE l.id=p_location_id AND l.tenant_id=p_tenant_id  ) THEN
    RAISE EXCEPTION 'Lokasi tidak ditemukan.';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_tenant_id::TEXT||':'||p_location_id::TEXT||':'||v_date::TEXT,0));
  SELECT r.status INTO v_existing_status FROM public.cash_reconciliations r
    WHERE r.tenant_id=p_tenant_id AND r.location_id=p_location_id AND r.reconciliation_date=v_date FOR UPDATE;
  IF v_existing_status IS NOT NULL AND v_existing_status<>'REVIEWED' THEN
    RAISE EXCEPTION 'Rekonsiliasi hari ini sudah dibuat dan belum diperiksa.';
  END IF;
  v_start:=v_date::TIMESTAMP AT TIME ZONE 'Asia/Jakarta';
  v_end:=(v_date+1)::TIMESTAMP AT TIME ZONE 'Asia/Jakarta';
  SELECT
    COALESCE(pg_catalog.sum(tx.total_amount) FILTER (WHERE tx.payment_method='CASH'),0)::NUMERIC(14,2),
    COALESCE(pg_catalog.sum(tx.total_amount) FILTER (WHERE tx.payment_method<>'CASH'),0)::NUMERIC(14,2)
  INTO v_cash_sales,v_non_cash_sales
  FROM public.transactions tx
  WHERE tx.tenant_id=p_tenant_id AND tx.location_id=p_location_id
    AND tx.voided_at IS NULL AND tx.created_at>=v_start AND tx.created_at<v_end;
  SELECT
    COALESCE(pg_catalog.sum(cr.total_refund) FILTER (WHERE cr.settlement_type='CASH_REFUND'),0)::NUMERIC(14,2),
    COALESCE(pg_catalog.sum(cr.total_refund) FILTER (WHERE cr.settlement_type='NON_CASH_REFUND'),0)::NUMERIC(14,2)
  INTO v_cash_refunds,v_non_cash_refunds
  FROM public.customer_returns cr
  JOIN public.transactions tx ON tx.id=cr.transaction_id AND tx.tenant_id=cr.tenant_id
  WHERE cr.tenant_id=p_tenant_id AND tx.location_id=p_location_id
    AND cr.created_at>=v_start AND cr.created_at<v_end;
  v_expected_cash:=p_opening_cash+GREATEST(0,v_cash_sales-v_cash_refunds);
  v_expected_non_cash:=GREATEST(0,v_non_cash_sales-v_non_cash_refunds);
  v_cash_diff:=p_actual_cash-v_expected_cash;
  v_non_cash_diff:=p_actual_non_cash-v_expected_non_cash;
  v_status:=CASE WHEN v_cash_diff<>0 OR v_non_cash_diff<>0 THEN 'DISCREPANCY' ELSE 'BALANCED' END;
  IF v_existing_status='REVIEWED' THEN
    UPDATE public.cash_reconciliations SET
      opening_cash=p_opening_cash,cash_sales=v_cash_sales,cash_refunds=v_cash_refunds,expected_cash=v_expected_cash,
      actual_cash=p_actual_cash,cash_difference=v_cash_diff,non_cash_sales=v_non_cash_sales,
      non_cash_refunds=v_non_cash_refunds,expected_non_cash=v_expected_non_cash,actual_non_cash=p_actual_non_cash,
      non_cash_difference=v_non_cash_diff,status=v_status,notes=NULLIF(pg_catalog.btrim(p_notes),''),
      created_by=p_user_id,reviewed_by=NULL,reviewed_at=NULL,review_note=NULL,updated_at=pg_catalog.now()
    WHERE tenant_id=p_tenant_id AND location_id=p_location_id AND reconciliation_date=v_date RETURNING id INTO v_id;
  ELSE
    INSERT INTO public.cash_reconciliations (
      tenant_id,location_id,reconciliation_date,opening_cash,cash_sales,cash_refunds,expected_cash,
      actual_cash,cash_difference,non_cash_sales,non_cash_refunds,expected_non_cash,actual_non_cash,
      non_cash_difference,status,notes,created_by
    ) VALUES (
      p_tenant_id,p_location_id,v_date,p_opening_cash,v_cash_sales,v_cash_refunds,v_expected_cash,
      p_actual_cash,v_cash_diff,v_non_cash_sales,v_non_cash_refunds,v_expected_non_cash,p_actual_non_cash,
      v_non_cash_diff,v_status,NULLIF(pg_catalog.btrim(p_notes),''),p_user_id
    ) RETURNING id INTO v_id;
  END IF;
  IF v_status='DISCREPANCY' THEN
    v_activity_title:='Selisih tutup kasir: kas Rp'||pg_catalog.to_char(v_cash_diff,'FM999,999,999,990.00')
      ||' · non-tunai Rp'||pg_catalog.to_char(v_non_cash_diff,'FM999,999,999,990.00');
    INSERT INTO public.team_activities (tenant_id,entity_type,entity_id,title,notes,priority,due_date,created_by)
    VALUES (p_tenant_id,'RECONCILIATION',v_id,pg_catalog.left(v_activity_title,160),
      'Periksa rekonsiliasi lokasi '||p_location_id::TEXT||' tanggal '||v_date::TEXT,'HIGH',v_date,p_user_id);
  END IF;
  INSERT INTO public.tenant_audit_logs (tenant_id,actor_user_id,action,entity_type,entity_id,summary,metadata)
  VALUES (p_tenant_id,p_user_id,'CASH_RECONCILIATION_SUBMITTED','cash_reconciliation',v_id,
    'Tutup kasir dan rekonsiliasi non-tunai dicatat.',
    pg_catalog.jsonb_build_object('location_id',p_location_id,'date',v_date,'status',v_status,
      'cash_difference',v_cash_diff,'non_cash_difference',v_non_cash_diff));
  RETURN pg_catalog.jsonb_build_object('id',v_id,'reconciliation_date',v_date,'status',v_status,
    'cash_sales',v_cash_sales,'cash_refunds',v_cash_refunds,'expected_cash',v_expected_cash,
    'actual_cash',p_actual_cash,'cash_difference',v_cash_diff,'non_cash_sales',v_non_cash_sales,
    'non_cash_refunds',v_non_cash_refunds,'expected_non_cash',v_expected_non_cash,
    'actual_non_cash',p_actual_non_cash,'non_cash_difference',v_non_cash_diff);
END;
$function$;
REVOKE ALL ON FUNCTION public.submit_cash_reconciliation_v1(UUID,UUID,UUID,NUMERIC,NUMERIC,NUMERIC,TEXT) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.submit_cash_reconciliation_v1(UUID,UUID,UUID,NUMERIC,NUMERIC,NUMERIC,TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.process_bulk_stock_opname(
  p_tenant_id UUID,p_location_id UUID,p_items JSONB,p_notes TEXT,p_user_id UUID
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_role TEXT;
  v_suspended BOOLEAN;
  v_locked BOOLEAN;
  v_item RECORD;
  v_old_qty INTEGER;
  v_diff INTEGER;
  v_balance INTEGER;
  v_opname_id UUID;
  v_item_count INTEGER:=0;
  v_discrepancy_count INTEGER:=0;
  v_total_value NUMERIC(30,2):=0;
  v_details JSONB:='[]'::JSONB;
  v_cost NUMERIC(14,2);
BEGIN
  IF p_tenant_id IS NULL OR p_location_id IS NULL OR p_user_id IS NULL
    OR p_items IS NULL OR (p_notes IS NOT NULL AND pg_catalog.length(p_notes)>2000) THEN
    RAISE EXCEPTION 'Data opname massal tidak valid.';
  END IF;
  IF pg_catalog.jsonb_typeof(p_items)<>'array' THEN
    RAISE EXCEPTION 'Data opname massal harus berupa daftar item.';
  END IF;
  IF pg_catalog.jsonb_array_length(p_items)<1 OR pg_catalog.jsonb_array_length(p_items)>200 THEN
    RAISE EXCEPTION 'Opname massal harus berisi 1 sampai 200 produk.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.jsonb_array_elements(p_items) AS e(value)
    WHERE pg_catalog.jsonb_typeof(e.value)<>'object'
      OR pg_catalog.jsonb_typeof(e.value->'product_id')<>'string'
      OR COALESCE(e.value->>'product_id','') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      OR pg_catalog.jsonb_typeof(e.value->'counted_qty')<>'number'
      OR COALESCE(e.value->>'counted_qty','') !~ '^[0-9]+$'
      OR CASE WHEN COALESCE(e.value->>'counted_qty','') ~ '^[0-9]+$'
        THEN (e.value->>'counted_qty')::NUMERIC>2147483647 ELSE TRUE END
  ) THEN RAISE EXCEPTION 'Jumlah fisik harus bilangan bulat 0 sampai 2147483647 dan ID produk valid.'; END IF;
  IF EXISTS (
    SELECT e.value->>'product_id' FROM pg_catalog.jsonb_array_elements(p_items) AS e(value)
    GROUP BY e.value->>'product_id' HAVING pg_catalog.count(*)>1
  ) THEN RAISE EXCEPTION 'Produk opname tidak boleh duplikat.'; END IF;
  SELECT t.is_suspended INTO v_suspended FROM public.tenants t WHERE t.id=p_tenant_id FOR SHARE;
  IF v_suspended IS DISTINCT FROM FALSE THEN RAISE EXCEPTION 'Usaha tidak ditemukan atau sedang ditangguhkan.'; END IF;
  PERFORM public.assert_active_subscription(p_tenant_id,FALSE);
  SELECT u.role INTO v_role FROM public.users u
    WHERE u.id=p_user_id AND u.tenant_id=p_tenant_id AND u.is_active=TRUE FOR SHARE;
  IF v_role IS NULL OR v_role NOT IN ('OWNER','WAREHOUSE_ADMIN') THEN
    RAISE EXCEPTION 'Pengguna tidak berhak melakukan opname massal.';
  END IF;
  SELECT l.is_locked INTO v_locked FROM public.locations l
    WHERE l.id=p_location_id AND l.tenant_id=p_tenant_id FOR UPDATE;
  IF v_locked IS NULL THEN RAISE EXCEPTION 'Lokasi stok tidak ditemukan.'; END IF;
  IF v_locked THEN RAISE EXCEPTION 'Lokasi stok sedang dikunci.'; END IF;
  PERFORM p.id FROM public.products p
    JOIN pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID,counted_qty BIGINT) ON x.product_id=p.id
    WHERE p.tenant_id=p_tenant_id AND p.is_active=TRUE ORDER BY p.id FOR UPDATE OF p;
  IF (SELECT pg_catalog.count(*) FROM pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID,counted_qty BIGINT)
      JOIN public.products p ON p.id=x.product_id AND p.tenant_id=p_tenant_id AND p.is_active=TRUE)
      <>pg_catalog.jsonb_array_length(p_items) THEN
    RAISE EXCEPTION 'Produk opname tidak ditemukan atau tidak aktif.';
  END IF;
  FOR v_item IN
    SELECT x.product_id,x.counted_qty::INTEGER AS counted_qty
    FROM pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID,counted_qty BIGINT)
    ORDER BY x.product_id
  LOOP
    INSERT INTO public.location_stocks (tenant_id,location_id,product_id,quantity)
    VALUES (p_tenant_id,p_location_id,v_item.product_id,0)
    ON CONFLICT (location_id,product_id) DO NOTHING;
    SELECT s.quantity INTO v_old_qty FROM public.location_stocks s
      WHERE s.tenant_id=p_tenant_id AND s.location_id=p_location_id AND s.product_id=v_item.product_id FOR UPDATE;
    SELECT p.cost_price INTO v_cost FROM public.products p WHERE p.id=v_item.product_id AND p.tenant_id=p_tenant_id;
    v_diff:=v_item.counted_qty-v_old_qty;
    INSERT INTO public.stock_opnames (tenant_id,location_id,product_id,system_qty,counted_qty,difference_qty,notes,created_by)
    VALUES (p_tenant_id,p_location_id,v_item.product_id,v_old_qty,v_item.counted_qty,v_diff,
      NULLIF(pg_catalog.btrim(p_notes),''),p_user_id) RETURNING id INTO v_opname_id;
    UPDATE public.location_stocks SET quantity=v_item.counted_qty,updated_at=pg_catalog.now()
      WHERE tenant_id=p_tenant_id AND location_id=p_location_id AND product_id=v_item.product_id
      RETURNING quantity INTO v_balance;
    IF v_diff<>0 THEN
      INSERT INTO public.stock_ledgers (tenant_id,location_id,product_id,reference_type,reference_id,qty_change,balance_after,notes,created_by)
      VALUES (p_tenant_id,p_location_id,v_item.product_id,'OPNAME',v_opname_id,v_diff,v_balance,
        COALESCE(NULLIF(pg_catalog.btrim(p_notes),''),'Penyesuaian opname massal'),p_user_id);
      v_discrepancy_count:=v_discrepancy_count+1;
      v_total_value:=v_total_value+pg_catalog.round(v_diff::NUMERIC*COALESCE(v_cost,0),2);
    END IF;
    v_item_count:=v_item_count+1;
    v_details:=v_details||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'product_id',v_item.product_id,'system_qty',v_old_qty,'counted_qty',v_item.counted_qty,
      'difference_qty',v_diff,'balance_after',v_balance,
      'value_difference',pg_catalog.round(v_diff::NUMERIC*COALESCE(v_cost,0),2)));
  END LOOP;
  IF v_discrepancy_count>0 THEN
    INSERT INTO public.team_activities (tenant_id,entity_type,title,notes,priority,created_by)
    VALUES (p_tenant_id,'OPNAME','Tindak lanjut opname massal: '||v_discrepancy_count||' produk berselisih',
      COALESCE(NULLIF(pg_catalog.btrim(p_notes),''),'Tinjau rincian opname massal pada riwayat stok.'),
      'HIGH',p_user_id);
  END IF;
  INSERT INTO public.tenant_audit_logs (tenant_id,actor_user_id,action,entity_type,entity_id,summary,metadata)
  VALUES (p_tenant_id,p_user_id,'BULK_STOCK_OPNAME','stock_opname',NULL,
    'Opname massal disimpan dalam satu transaksi.',
    pg_catalog.jsonb_build_object('location_id',p_location_id,'item_count',v_item_count,
      'discrepancy_count',v_discrepancy_count,'total_value_diff',v_total_value));
  RETURN pg_catalog.jsonb_build_object('item_count',v_item_count,'discrepancy_count',v_discrepancy_count,
    'total_value_diff',v_total_value,'items',v_details);
END;
$function$;
REVOKE ALL ON FUNCTION public.process_bulk_stock_opname(UUID,UUID,JSONB,TEXT,UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.process_bulk_stock_opname(UUID,UUID,JSONB,TEXT,UUID) TO service_role;

      OR pg_catalog.jsonb_typeof(e.value->'counted_qty')<>'number'
      OR COALESCE(e.value->>'counted_qty','') !~ '^[0-9]+$'
      OR CASE WHEN COALESCE(e.value->>'counted_qty','') ~ '^[0-9]+$'
        THEN (e.value->>'counted_qty')::NUMERIC>2147483647 ELSE TRUE END
  ) THEN RAISE EXCEPTION 'Jumlah fisik harus bilangan bulat 0 sampai 2147483647 dan ID produk valid.'; END IF;
  IF EXISTS (
    SELECT e.value->>'product_id' FROM pg_catalog.jsonb_array_elements(p_items) AS e(value)
    GROUP BY e.value->>'product_id' HAVING pg_catalog.count(*)>1
  ) THEN RAISE EXCEPTION 'Produk opname tidak boleh duplikat.'; END IF;
  SELECT t.is_suspended INTO v_suspended FROM public.tenants t WHERE t.id=p_tenant_id FOR SHARE;
  IF v_suspended IS DISTINCT FROM FALSE THEN RAISE EXCEPTION 'Usaha tidak ditemukan atau sedang ditangguhkan.'; END IF;
  PERFORM public.assert_active_subscription(p_tenant_id,FALSE);
  SELECT u.role INTO v_role FROM public.users u
    WHERE u.id=p_user_id AND u.tenant_id=p_tenant_id AND u.is_active=TRUE FOR SHARE;
  IF v_role IS NULL OR v_role NOT IN ('OWNER','WAREHOUSE_ADMIN') THEN
    RAISE EXCEPTION 'Pengguna tidak berhak melakukan opname massal.';
  END IF;
  SELECT l.is_locked INTO v_locked FROM public.locations l
    WHERE l.id=p_location_id AND l.tenant_id=p_tenant_id FOR UPDATE;
  IF v_locked IS NULL THEN RAISE EXCEPTION 'Lokasi stok tidak ditemukan.'; END IF;
  IF v_locked THEN RAISE EXCEPTION 'Lokasi stok sedang dikunci.'; END IF;
  PERFORM p.id FROM public.products p
    JOIN pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID,counted_qty BIGINT) ON x.product_id=p.id
    WHERE p.tenant_id=p_tenant_id AND p.is_active=TRUE ORDER BY p.id FOR UPDATE OF p;
  IF (SELECT pg_catalog.count(*) FROM pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID,counted_qty BIGINT)
      JOIN public.products p ON p.id=x.product_id AND p.tenant_id=p_tenant_id AND p.is_active=TRUE)
      <>pg_catalog.jsonb_array_length(p_items) THEN
    RAISE EXCEPTION 'Produk opname tidak ditemukan atau tidak aktif.';
  END IF;
  FOR v_item IN
    SELECT x.product_id,x.counted_qty::INTEGER AS counted_qty
    FROM pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID,counted_qty BIGINT)
    ORDER BY x.product_id
  LOOP
    INSERT INTO public.location_stocks (tenant_id,location_id,product_id,quantity)
    VALUES (p_tenant_id,p_location_id,v_item.product_id,0)
    ON CONFLICT (location_id,product_id) DO NOTHING;
    SELECT s.quantity INTO v_old_qty FROM public.location_stocks s
      WHERE s.tenant_id=p_tenant_id AND s.location_id=p_location_id AND s.product_id=v_item.product_id FOR UPDATE;
    SELECT p.cost_price INTO v_cost FROM public.products p WHERE p.id=v_item.product_id AND p.tenant_id=p_tenant_id;
    v_diff:=v_item.counted_qty-v_old_qty;
    INSERT INTO public.stock_opnames (tenant_id,location_id,product_id,system_qty,counted_qty,difference_qty,notes,created_by)
    VALUES (p_tenant_id,p_location_id,v_item.product_id,v_old_qty,v_item.counted_qty,v_diff,
      NULLIF(pg_catalog.btrim(p_notes),''),p_user_id) RETURNING id INTO v_opname_id;
    UPDATE public.location_stocks SET quantity=v_item.counted_qty,updated_at=pg_catalog.now()
      WHERE tenant_id=p_tenant_id AND location_id=p_location_id AND product_id=v_item.product_id
      RETURNING quantity INTO v_balance;
    IF v_diff<>0 THEN
      INSERT INTO public.stock_ledgers (tenant_id,location_id,product_id,reference_type,reference_id,qty_change,balance_after,notes,created_by)
      VALUES (p_tenant_id,p_location_id,v_item.product_id,'OPNAME',v_opname_id,v_diff,v_balance,
        COALESCE(NULLIF(pg_catalog.btrim(p_notes),''),'Penyesuaian opname massal'),p_user_id);
      v_discrepancy_count:=v_discrepancy_count+1;
      v_total_value:=v_total_value+pg_catalog.round(v_diff::NUMERIC*COALESCE(v_cost,0),2);
    END IF;
    v_item_count:=v_item_count+1;
    v_details:=v_details||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'product_id',v_item.product_id,'system_qty',v_old_qty,'counted_qty',v_item.counted_qty,
      'difference_qty',v_diff,'balance_after',v_balance,
      'value_difference',pg_catalog.round(v_diff::NUMERIC*COALESCE(v_cost,0),2)));
  END LOOP;
  IF v_discrepancy_count>0 THEN
    INSERT INTO public.team_activities (tenant_id,entity_type,title,notes,priority,created_by)
    VALUES (p_tenant_id,'OPNAME','Tindak lanjut opname massal: '||v_discrepancy_count||' produk berselisih',
      COALESCE(NULLIF(pg_catalog.btrim(p_notes),''),'Tinjau rincian opname massal pada riwayat stok.'),
      'HIGH',p_user_id);
  END IF;
  INSERT INTO public.tenant_audit_logs (tenant_id,actor_user_id,action,entity_type,entity_id,summary,metadata)
  VALUES (p_tenant_id,p_user_id,'BULK_STOCK_OPNAME','stock_opname',NULL,
    'Opname massal disimpan dalam satu transaksi.',
    pg_catalog.jsonb_build_object('location_id',p_location_id,'item_count',v_item_count,
      'discrepancy_count',v_discrepancy_count,'total_value_diff',v_total_value));
  RETURN pg_catalog.jsonb_build_object('item_count',v_item_count,'discrepancy_count',v_discrepancy_count,
    'total_value_diff',v_total_value,'items',v_details);
END;
$function$;
REVOKE ALL ON FUNCTION public.process_bulk_stock_opname(UUID,UUID,JSONB,TEXT,UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.process_bulk_stock_opname(UUID,UUID,JSONB,TEXT,UUID) TO service_role;

      OR pg_catalog.jsonb_typeof(e.value->'counted_qty')<>'number'
      OR COALESCE(e.value->>'counted_qty','') !~ '^[0-9]+$'
      OR CASE WHEN COALESCE(e.value->>'counted_qty','') ~ '^[0-9]+$'
        THEN (e.value->>'counted_qty')::NUMERIC>2147483647 ELSE TRUE END
  ) THEN RAISE EXCEPTION 'Jumlah fisik harus bilangan bulat 0 sampai 2147483647 dan ID produk valid.'; END IF;
  IF EXISTS (
    SELECT e.value->>'product_id' FROM pg_catalog.jsonb_array_elements(p_items) AS e(value)
    GROUP BY e.value->>'product_id' HAVING pg_catalog.count(*)>1
  ) THEN RAISE EXCEPTION 'Produk opname tidak boleh duplikat.'; END IF;
  SELECT t.is_suspended INTO v_suspended FROM public.tenants t WHERE t.id=p_tenant_id FOR SHARE;
  IF v_suspended IS DISTINCT FROM FALSE THEN RAISE EXCEPTION 'Usaha tidak ditemukan atau sedang ditangguhkan.'; END IF;
  PERFORM public.assert_active_subscription(p_tenant_id,FALSE);
  SELECT u.role INTO v_role FROM public.users u
    WHERE u.id=p_user_id AND u.tenant_id=p_tenant_id AND u.is_active=TRUE FOR SHARE;
  IF v_role IS NULL OR v_role NOT IN ('OWNER','WAREHOUSE_ADMIN') THEN
    RAISE EXCEPTION 'Pengguna tidak berhak melakukan opname massal.';
  END IF;
  SELECT l.is_locked INTO v_locked FROM public.locations l
    WHERE l.id=p_location_id AND l.tenant_id=p_tenant_id FOR UPDATE;
  IF v_locked IS NULL THEN RAISE EXCEPTION 'Lokasi stok tidak ditemukan.'; END IF;
  IF v_locked THEN RAISE EXCEPTION 'Lokasi stok sedang dikunci.'; END IF;
  PERFORM p.id FROM public.products p
    JOIN pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID,counted_qty BIGINT) ON x.product_id=p.id
    WHERE p.tenant_id=p_tenant_id AND p.is_active=TRUE ORDER BY p.id FOR UPDATE OF p;
  IF (SELECT pg_catalog.count(*) FROM pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID,counted_qty BIGINT)
      JOIN public.products p ON p.id=x.product_id AND p.tenant_id=p_tenant_id AND p.is_active=TRUE)
      <>pg_catalog.jsonb_array_length(p_items) THEN
    RAISE EXCEPTION 'Produk opname tidak ditemukan atau tidak aktif.';
  END IF;
  FOR v_item IN
    SELECT x.product_id,x.counted_qty::INTEGER AS counted_qty
    FROM pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID,counted_qty BIGINT)
    ORDER BY x.product_id
  LOOP
    INSERT INTO public.location_stocks (tenant_id,location_id,product_id,quantity)
    VALUES (p_tenant_id,p_location_id,v_item.product_id,0)
    ON CONFLICT (location_id,product_id) DO NOTHING;
    SELECT s.quantity INTO v_old_qty FROM public.location_stocks s
      WHERE s.tenant_id=p_tenant_id AND s.location_id=p_location_id AND s.product_id=v_item.product_id FOR UPDATE;
    SELECT p.cost_price INTO v_cost FROM public.products p WHERE p.id=v_item.product_id AND p.tenant_id=p_tenant_id;
    v_diff:=v_item.counted_qty-v_old_qty;
    INSERT INTO public.stock_opnames (tenant_id,location_id,product_id,system_qty,counted_qty,difference_qty,notes,created_by)
    VALUES (p_tenant_id,p_location_id,v_item.product_id,v_old_qty,v_item.counted_qty,v_diff,
      NULLIF(pg_catalog.btrim(p_notes),''),p_user_id) RETURNING id INTO v_opname_id;
    UPDATE public.location_stocks SET quantity=v_item.counted_qty,updated_at=pg_catalog.now()
      WHERE tenant_id=p_tenant_id AND location_id=p_location_id AND product_id=v_item.product_id
      RETURNING quantity INTO v_balance;
    IF v_diff<>0 THEN
      INSERT INTO public.stock_ledgers (tenant_id,location_id,product_id,reference_type,reference_id,qty_change,balance_after,notes,created_by)
      VALUES (p_tenant_id,p_location_id,v_item.product_id,'OPNAME',v_opname_id,v_diff,v_balance,
        COALESCE(NULLIF(pg_catalog.btrim(p_notes),''),'Penyesuaian opname massal'),p_user_id);
      v_discrepancy_count:=v_discrepancy_count+1;
      v_total_value:=v_total_value+pg_catalog.round(v_diff::NUMERIC*COALESCE(v_cost,0),2);
    END IF;
    v_item_count:=v_item_count+1;
    v_details:=v_details||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'product_id',v_item.product_id,'system_qty',v_old_qty,'counted_qty',v_item.counted_qty,
      'difference_qty',v_diff,'balance_after',v_balance,
      'value_difference',pg_catalog.round(v_diff::NUMERIC*COALESCE(v_cost,0),2)));
  END LOOP;
  IF v_discrepancy_count>0 THEN
    INSERT INTO public.team_activities (tenant_id,entity_type,title,notes,priority,created_by)
    VALUES (p_tenant_id,'OPNAME','Tindak lanjut opname massal: '||v_discrepancy_count||' produk berselisih',
      COALESCE(NULLIF(pg_catalog.btrim(p_notes),''),'Tinjau rincian opname massal pada riwayat stok.'),
      'HIGH',p_user_id);
  END IF;
  INSERT INTO public.tenant_audit_logs (tenant_id,actor_user_id,action,entity_type,entity_id,summary,metadata)
  VALUES (p_tenant_id,p_user_id,'BULK_STOCK_OPNAME','stock_opname',NULL,
    'Opname massal disimpan dalam satu transaksi.',
    pg_catalog.jsonb_build_object('location_id',p_location_id,'item_count',v_item_count,
      'discrepancy_count',v_discrepancy_count,'total_value_diff',v_total_value));
  RETURN pg_catalog.jsonb_build_object('item_count',v_item_count,'discrepancy_count',v_discrepancy_count,
    'total_value_diff',v_total_value,'items',v_details);
END;
$function$;
REVOKE ALL ON FUNCTION public.process_bulk_stock_opname(UUID,UUID,JSONB,TEXT,UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.process_bulk_stock_opname(UUID,UUID,JSONB,TEXT,UUID) TO service_role;

      OR pg_catalog.jsonb_typeof(e.value->'counted_qty')<>'number'
      OR COALESCE(e.value->>'counted_qty','') !~ '^[0-9]+$'
      OR CASE WHEN COALESCE(e.value->>'counted_qty','') ~ '^[0-9]+$'
        THEN (e.value->>'counted_qty')::NUMERIC>2147483647 ELSE TRUE END
  ) THEN RAISE EXCEPTION 'Jumlah fisik harus bilangan bulat 0 sampai 2147483647 dan ID produk valid.'; END IF;
  IF EXISTS (
    SELECT e.value->>'product_id' FROM pg_catalog.jsonb_array_elements(p_items) AS e(value)
    GROUP BY e.value->>'product_id' HAVING pg_catalog.count(*)>1
  ) THEN RAISE EXCEPTION 'Produk opname tidak boleh duplikat.'; END IF;
  SELECT t.is_suspended INTO v_suspended FROM public.tenants t WHERE t.id=p_tenant_id FOR SHARE;
  IF v_suspended IS DISTINCT FROM FALSE THEN RAISE EXCEPTION 'Usaha tidak ditemukan atau sedang ditangguhkan.'; END IF;
  PERFORM public.assert_active_subscription(p_tenant_id,FALSE);
  SELECT u.role INTO v_role FROM public.users u
    WHERE u.id=p_user_id AND u.tenant_id=p_tenant_id AND u.is_active=TRUE FOR SHARE;
  IF v_role IS NULL OR v_role NOT IN ('OWNER','WAREHOUSE_ADMIN') THEN
    RAISE EXCEPTION 'Pengguna tidak berhak melakukan opname massal.';
  END IF;
  SELECT l.is_locked INTO v_locked FROM public.locations l
    WHERE l.id=p_location_id AND l.tenant_id=p_tenant_id FOR UPDATE;
  IF v_locked IS NULL THEN RAISE EXCEPTION 'Lokasi stok tidak ditemukan.'; END IF;
  IF v_locked THEN RAISE EXCEPTION 'Lokasi stok sedang dikunci.'; END IF;
  PERFORM p.id FROM public.products p
    JOIN pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID,counted_qty BIGINT) ON x.product_id=p.id
    WHERE p.tenant_id=p_tenant_id AND p.is_active=TRUE ORDER BY p.id FOR UPDATE OF p;
  IF (SELECT pg_catalog.count(*) FROM pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID,counted_qty BIGINT)
      JOIN public.products p ON p.id=x.product_id AND p.tenant_id=p_tenant_id AND p.is_active=TRUE)
      <>pg_catalog.jsonb_array_length(p_items) THEN
    RAISE EXCEPTION 'Produk opname tidak ditemukan atau tidak aktif.';
  END IF;
  FOR v_item IN
    SELECT x.product_id,x.counted_qty::INTEGER AS counted_qty
    FROM pg_catalog.jsonb_to_recordset(p_items) AS x(product_id UUID,counted_qty BIGINT)
    ORDER BY x.product_id
  LOOP
    INSERT INTO public.location_stocks (tenant_id,location_id,product_id,quantity)
    VALUES (p_tenant_id,p_location_id,v_item.product_id,0)
    ON CONFLICT (location_id,product_id) DO NOTHING;
    SELECT s.quantity INTO v_old_qty FROM public.location_stocks s
      WHERE s.tenant_id=p_tenant_id AND s.location_id=p_location_id AND s.product_id=v_item.product_id FOR UPDATE;
    SELECT p.cost_price INTO v_cost FROM public.products p WHERE p.id=v_item.product_id AND p.tenant_id=p_tenant_id;
    v_diff:=v_item.counted_qty-v_old_qty;
    INSERT INTO public.stock_opnames (tenant_id,location_id,product_id,system_qty,counted_qty,difference_qty,notes,created_by)
    VALUES (p_tenant_id,p_location_id,v_item.product_id,v_old_qty,v_item.counted_qty,v_diff,
      NULLIF(pg_catalog.btrim(p_notes),''),p_user_id) RETURNING id INTO v_opname_id;
    UPDATE public.location_stocks SET quantity=v_item.counted_qty,updated_at=pg_catalog.now()
      WHERE tenant_id=p_tenant_id AND location_id=p_location_id AND product_id=v_item.product_id
      RETURNING quantity INTO v_balance;
    IF v_diff<>0 THEN
      INSERT INTO public.stock_ledgers (tenant_id,location_id,product_id,reference_type,reference_id,qty_change,balance_after,notes,created_by)
      VALUES (p_tenant_id,p_location_id,v_item.product_id,'OPNAME',v_opname_id,v_diff,v_balance,
        COALESCE(NULLIF(pg_catalog.btrim(p_notes),''),'Penyesuaian opname massal'),p_user_id);
      v_discrepancy_count:=v_discrepancy_count+1;
      v_total_value:=v_total_value+pg_catalog.round(v_diff::NUMERIC*COALESCE(v_cost,0),2);
    END IF;
    v_item_count:=v_item_count+1;
    v_details:=v_details||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'product_id',v_item.product_id,'system_qty',v_old_qty,'counted_qty',v_item.counted_qty,
      'difference_qty',v_diff,'balance_after',v_balance,
      'value_difference',pg_catalog.round(v_diff::NUMERIC*COALESCE(v_cost,0),2)));
  END LOOP;
  IF v_discrepancy_count>0 THEN
    INSERT INTO public.team_activities (tenant_id,entity_type,title,notes,priority,created_by)
    VALUES (p_tenant_id,'OPNAME','Tindak lanjut opname massal: '||v_discrepancy_count||' produk berselisih',
      COALESCE(NULLIF(pg_catalog.btrim(p_notes),''),'Tinjau rincian opname massal pada riwayat stok.'),
      'HIGH',p_user_id);
  END IF;
  INSERT INTO public.tenant_audit_logs (tenant_id,actor_user_id,action,entity_type,entity_id,summary,metadata)
  VALUES (p_tenant_id,p_user_id,'BULK_STOCK_OPNAME','stock_opname',NULL,
    'Opname massal disimpan dalam satu transaksi.',
    pg_catalog.jsonb_build_object('location_id',p_location_id,'item_count',v_item_count,
      'discrepancy_count',v_discrepancy_count,'total_value_diff',v_total_value));
  RETURN pg_catalog.jsonb_build_object('item_count',v_item_count,'discrepancy_count',v_discrepancy_count,
    'total_value_diff',v_total_value,'items',v_details);
END;
$function$;
REVOKE ALL ON FUNCTION public.process_bulk_stock_opname(UUID,UUID,JSONB,TEXT,UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.process_bulk_stock_opname(UUID,UUID,JSONB,TEXT,UUID) TO service_role;
