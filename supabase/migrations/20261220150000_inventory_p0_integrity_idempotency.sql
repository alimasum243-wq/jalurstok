-- JalurStok Gelombang 5: inventory integrity, deterministic locks, and idempotency.
-- Additive migration. Existing public RPC signatures are preserved.

CREATE TABLE IF NOT EXISTS public.inventory_idempotency_keys (
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  operation VARCHAR(64) NOT NULL,
  idempotency_key VARCHAR(128) NOT NULL
    CHECK (pg_catalog.length(pg_catalog.btrim(idempotency_key)) BETWEEN 8 AND 128),
  request_hash VARCHAR(64) NOT NULL,
  response_status INTEGER,
  response_body JSONB,
  status VARCHAR(16) NOT NULL DEFAULT 'IN_PROGRESS'
    CHECK (status IN ('IN_PROGRESS','COMPLETED')),
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  PRIMARY KEY (tenant_id, operation, idempotency_key),
  CHECK ((status='IN_PROGRESS' AND response_status IS NULL AND response_body IS NULL)
      OR (status='COMPLETED' AND response_status BETWEEN 100 AND 599 AND response_body IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS inventory_idempotency_keys_created_at_idx
  ON public.inventory_idempotency_keys (created_at);
ALTER TABLE public.inventory_idempotency_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.inventory_idempotency_keys FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.inventory_idempotency_keys TO service_role;

CREATE OR REPLACE FUNCTION public.claim_inventory_idempotency(
  p_tenant_id UUID,p_operation TEXT,p_key TEXT,p_request_hash TEXT,p_user_id UUID
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE v_row public.inventory_idempotency_keys%ROWTYPE; v_inserted INTEGER;
BEGIN
  IF p_tenant_id IS NULL OR p_operation IS NULL OR pg_catalog.length(p_operation) NOT BETWEEN 1 AND 64
    OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9_-]{8,128}$'
    OR p_request_hash IS NULL OR p_request_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'IDEMPOTENCY_INPUT_INVALID';
  END IF;
  INSERT INTO public.inventory_idempotency_keys(tenant_id,operation,idempotency_key,request_hash,created_by)
  VALUES(p_tenant_id,p_operation,p_key,p_request_hash,p_user_id)
  ON CONFLICT(tenant_id,operation,idempotency_key) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  IF v_inserted=1 THEN
    RETURN pg_catalog.jsonb_build_object('state','CLAIMED');
  END IF;
  SELECT * INTO v_row FROM public.inventory_idempotency_keys
    WHERE tenant_id=p_tenant_id AND operation=p_operation AND idempotency_key=p_key FOR UPDATE;
  IF v_row.request_hash<>p_request_hash THEN
    RETURN pg_catalog.jsonb_build_object('state','CONFLICT','reason','KEY_REUSED');
  END IF;
  IF v_row.status='COMPLETED' THEN
    RETURN pg_catalog.jsonb_build_object('state','REPLAY','response_status',v_row.response_status,'response_body',v_row.response_body);
  END IF;
  RETURN pg_catalog.jsonb_build_object('state','CONFLICT','reason','IN_PROGRESS');
END;
$function$;

CREATE OR REPLACE FUNCTION public.complete_inventory_idempotency(
  p_tenant_id UUID,p_operation TEXT,p_key TEXT,p_response_status INTEGER,p_response_body JSONB
) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE v_count INTEGER;
BEGIN
  UPDATE public.inventory_idempotency_keys
  SET status='COMPLETED',response_status=p_response_status,response_body=p_response_body
  WHERE tenant_id=p_tenant_id AND operation=p_operation AND idempotency_key=p_key AND status='IN_PROGRESS';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count=1;
END;
$function$;

CREATE OR REPLACE FUNCTION public.release_inventory_idempotency(
  p_tenant_id UUID,p_operation TEXT,p_key TEXT
) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE v_count INTEGER;
BEGIN
  DELETE FROM public.inventory_idempotency_keys
  WHERE tenant_id=p_tenant_id AND operation=p_operation AND idempotency_key=p_key AND status='IN_PROGRESS';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count=1;
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_inventory_idempotency(UUID,TEXT,TEXT,TEXT,UUID) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.complete_inventory_idempotency(UUID,TEXT,TEXT,INTEGER,JSONB) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.release_inventory_idempotency(UUID,TEXT,TEXT) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_inventory_idempotency(UUID,TEXT,TEXT,TEXT,UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_inventory_idempotency(UUID,TEXT,TEXT,INTEGER,JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_inventory_idempotency(UUID,TEXT,TEXT) TO service_role;

-- Rewrite existing RPC definitions in-place; signatures/overloads are retained.
DO $migration$
DECLARE v_def TEXT; v_norm TEXT;
BEGIN
  -- Lock product rows exclusively in the same deterministic order as stock rows.
  SELECT pg_catalog.pg_get_functiondef(p.oid) INTO v_def
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname='process_sale_transaction'
    AND pg_catalog.pg_get_function_identity_arguments(p.oid)='p_tenant_id uuid, p_location_id uuid, p_user_id uuid, p_invoice_number text, p_customer_name text, p_customer_phone text, p_payment_method text, p_offline_sync_id text, p_items jsonb, p_is_offline_sync boolean';
  IF v_def IS NOT NULL THEN
    -- Match only the products lookup; whitespace/indentation and LF/CRLF are immaterial.
    -- Keep v_def byte-for-byte intact except for the intended products lock rewrite.
    IF pg_catalog.strpos(
      pg_catalog.regexp_replace(v_def, '[[:space:]]+', ' ', 'g'),
      'AND p.is_active = TRUE FOR SHARE;'
    ) > 0 THEN
      v_def:=pg_catalog.regexp_replace(
        v_def,
        '(FROM public[.]products AS p[[:space:]]+WHERE p[.]id = v_item[.]product_id[[:space:]]+AND p[.]tenant_id = p_tenant_id[[:space:]]+AND p[.]is_active = TRUE[[:space:]]+)FOR SHARE;',
        E'\\1FOR UPDATE;',
        'g'
      );
    END IF;
    v_norm:=pg_catalog.regexp_replace(v_def, '[[:space:]]+', ' ', 'g');
    IF pg_catalog.strpos(v_norm, 'FROM public.products AS p WHERE p.id = v_item.product_id AND p.tenant_id = p_tenant_id AND p.is_active = TRUE FOR UPDATE;') = 0
      OR pg_catalog.strpos(v_norm, 'FROM public.tenants AS t WHERE t.id = p_tenant_id FOR SHARE;') = 0
      OR pg_catalog.strpos(v_norm, 'FROM public.users AS u WHERE u.id = p_user_id AND u.tenant_id = p_tenant_id AND u.is_active = TRUE FOR SHARE;') = 0
      OR pg_catalog.strpos(v_norm, 'FROM public.locations AS l WHERE l.id = p_location_id AND l.tenant_id = p_tenant_id FOR SHARE;') = 0 THEN
      RAISE EXCEPTION 'process_sale_transaction: rewritten lock contract invalid.';
    END IF;
    EXECUTE v_def;
  END IF;

  -- Bulk opname: compare expected quantity after all product locks, and standardize ledger type.
  SELECT pg_catalog.pg_get_functiondef(p.oid) INTO v_def
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname='process_bulk_stock_opname'
    AND pg_catalog.pg_get_function_identity_arguments(p.oid)='p_tenant_id uuid, p_location_id uuid, p_items jsonb, p_notes text, p_user_id uuid';
  IF v_def IS NOT NULL THEN
    -- A fully rewritten definition is accepted on reruns; otherwise validate all original fragments first.
    IF pg_catalog.strpos(v_def, 'AS x(product_id UUID,counted_qty BIGINT)')>0 THEN
      IF pg_catalog.strpos(v_def, '    SELECT x.product_id,x.counted_qty::INTEGER AS counted_qty')=0
        OR pg_catalog.strpos(v_def, '    IF v_old_qty IS NULL THEN RAISE EXCEPTION ''Data stok tidak konsisten dengan tenant.''; END IF;')=0
        OR pg_catalog.strpos(v_def, '''OPNAME''')=0
        OR pg_catalog.strpos(v_def, 'INSERT INTO public.team_activities (tenant_id,entity_type,title,notes,priority,created_by)
    VALUES (p_tenant_id,''OPNAME'',')=0 THEN
        RAISE EXCEPTION 'Bulk opname rewrite target missing.';
      END IF;

      -- Apply each original-fragment rewrite exactly once.
      v_def:=pg_catalog.replace(v_def,
        'AS x(product_id UUID,counted_qty BIGINT)',
        'AS x(product_id UUID,counted_qty BIGINT,expected_qty BIGINT)');
      v_def:=pg_catalog.replace(v_def,
        '    SELECT x.product_id,x.counted_qty::INTEGER AS counted_qty',
        '    SELECT x.product_id,x.counted_qty::INTEGER AS counted_qty,x.expected_qty');
      v_def:=pg_catalog.replace(v_def,
        '    IF v_old_qty IS NULL THEN RAISE EXCEPTION ''Data stok tidak konsisten dengan tenant.''; END IF;',
        '    IF v_old_qty IS NULL THEN RAISE EXCEPTION ''Data stok tidak konsisten dengan tenant.''; END IF;
    IF v_item.expected_qty IS NOT NULL AND (v_item.expected_qty<0 OR v_item.expected_qty>2147483647) THEN
      RAISE EXCEPTION ''expected_qty harus bilangan bulat 0 sampai 2147483647.'';
    END IF;
    IF v_item.expected_qty IS NOT NULL AND v_old_qty<>v_item.expected_qty THEN
      RAISE EXCEPTION ''Stok berubah saat opname berlangsung. Muat ulang stok lalu hitung kembali.'';
    END IF;');
      v_def:=pg_catalog.replace(v_def,'''OPNAME''','''STOCK_OPNAME''');
      v_def:=pg_catalog.replace(v_def,
        'INSERT INTO public.team_activities (tenant_id,entity_type,title,notes,priority,created_by)
    VALUES (p_tenant_id,''STOCK_OPNAME'',',
        'INSERT INTO public.team_activities (tenant_id,entity_type,title,notes,priority,created_by)
    VALUES (p_tenant_id,''OPNAME'',');
    ELSIF pg_catalog.strpos(v_def, 'AS x(product_id UUID,counted_qty BIGINT,expected_qty BIGINT)')=0
      OR pg_catalog.strpos(v_def, 'x.counted_qty::INTEGER AS counted_qty,x.expected_qty')=0
      OR pg_catalog.strpos(v_def, 'v_item.expected_qty')=0
      OR pg_catalog.strpos(v_def, '''STOCK_OPNAME''')=0
      OR pg_catalog.strpos(v_def, 'VALUES (p_tenant_id,''OPNAME'',')=0 THEN
      RAISE EXCEPTION 'Bulk opname definition is neither original nor fully rewritten.';
    END IF;

    -- Verify the rewritten function before installing it.
    IF pg_catalog.strpos(v_def, 'AS x(product_id UUID,counted_qty BIGINT)')>0
      OR pg_catalog.strpos(v_def, 'AS x(product_id UUID,counted_qty BIGINT,expected_qty BIGINT)')=0
      OR pg_catalog.strpos(v_def, 'x.counted_qty::INTEGER AS counted_qty,x.expected_qty')=0
      OR pg_catalog.strpos(v_def, 'v_item.expected_qty')=0
      OR pg_catalog.strpos(v_def, '''STOCK_OPNAME''')=0
      OR pg_catalog.strpos(v_def, 'VALUES (p_tenant_id,''OPNAME'',')=0 THEN
      RAISE EXCEPTION 'Bulk opname rewrite result invalid.';
    END IF;
    EXECUTE v_def;
  END IF;

  -- Two location locks are acquired in one globally ordered query.
  SELECT pg_catalog.pg_get_functiondef(p.oid) INTO v_def
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname='process_sales_stock_return__pre_subscription_gate';
  IF v_def IS NOT NULL THEN
    IF pg_catalog.strpos(v_def, '  SELECT l.type,l.is_locked INTO v_sales_type,v_sales_locked FROM public.locations l
    WHERE l.id=p_sales_location_id AND l.tenant_id=p_tenant_id FOR UPDATE;
  SELECT l.type,l.is_locked INTO v_warehouse_type,v_warehouse_locked FROM public.locations l
    WHERE l.id=p_warehouse_location_id AND l.tenant_id=p_tenant_id FOR UPDATE;')=0
      AND pg_catalog.strpos(v_def, 'ORDER BY l.id FOR UPDATE')=0 THEN
      RAISE EXCEPTION 'ORDER BY l.id FOR UPDATE rewrite target missing.';
    END IF;
    v_def:=pg_catalog.replace(v_def,
      '  SELECT l.type,l.is_locked INTO v_sales_type,v_sales_locked FROM public.locations l
    WHERE l.id=p_sales_location_id AND l.tenant_id=p_tenant_id FOR UPDATE;
  SELECT l.type,l.is_locked INTO v_warehouse_type,v_warehouse_locked FROM public.locations l
    WHERE l.id=p_warehouse_location_id AND l.tenant_id=p_tenant_id FOR UPDATE;',
      '  FOR v_location IN SELECT l.id,l.type,l.is_locked FROM public.locations l
    WHERE l.tenant_id=p_tenant_id AND l.id IN (p_sales_location_id,p_warehouse_location_id)
    ORDER BY l.id FOR UPDATE
  LOOP
    IF v_location.id=p_sales_location_id THEN v_sales_type:=v_location.type;v_sales_locked:=v_location.is_locked;
    ELSIF v_location.id=p_warehouse_location_id THEN v_warehouse_type:=v_location.type;v_warehouse_locked:=v_location.is_locked;
    END IF;
  END LOOP;');
    IF pg_catalog.strpos(v_def, 'ORDER BY l.id FOR UPDATE')=0 THEN
      RAISE EXCEPTION 'ORDER BY l.id FOR UPDATE rewrite result invalid.';
    END IF;
    IF pg_catalog.strpos(v_def, 'v_location RECORD')=0 THEN
      IF pg_catalog.strpos(v_def, 'v_role TEXT; v_suspended BOOLEAN; v_sales_type TEXT; v_warehouse_type TEXT;')=0 THEN
        RAISE EXCEPTION 'Sales return v_location declaration target missing.';
      END IF;
      v_def:=pg_catalog.replace(v_def,'v_role TEXT; v_suspended BOOLEAN; v_sales_type TEXT; v_warehouse_type TEXT;',
        'v_role TEXT; v_suspended BOOLEAN; v_sales_type TEXT; v_warehouse_type TEXT; v_location RECORD;');
    END IF;
    v_def:=pg_catalog.replace(v_def,
      '    INSERT INTO public.stock_ledgers (tenant_id,location_id,product_id,reference_type,reference_id,qty_change,balance_after,notes,created_by)
      VALUES (p_tenant_id,p_sales_location_id,v_item.product_id,''SALES_RETURN_OUT'',v_return_id,-(v_item.qty_returned+v_item.qty_damaged),v_sales_balance,
        ''Setoran sisa Sales ke gudang'',p_user_id);',
      '    IF v_item.qty_returned>0 THEN
      INSERT INTO public.stock_ledgers (tenant_id,location_id,product_id,reference_type,reference_id,qty_change,balance_after,notes,created_by)
      VALUES (p_tenant_id,p_sales_location_id,v_item.product_id,''SALES_RETURN_OUT'',v_return_id,-v_item.qty_returned,v_sales_balance+v_item.qty_damaged,
        ''Setoran sisa Sales ke gudang'',p_user_id);
    END IF;');
    IF pg_catalog.strpos(v_def, '''SALES_DAMAGED'',v_return_id,0,v_sales_balance,')=0
      AND pg_catalog.strpos(v_def, '''SALES_DAMAGED'',v_return_id,-v_item.qty_damaged,v_sales_balance,')=0 THEN
      RAISE EXCEPTION 'SALES_DAMAGED rewrite target missing.';
    END IF;
    v_def:=pg_catalog.replace(v_def,
      '''SALES_DAMAGED'',v_return_id,0,v_sales_balance,',
      '''SALES_DAMAGED'',v_return_id,-v_item.qty_damaged,v_sales_balance,');
    IF pg_catalog.strpos(v_def, '''SALES_DAMAGED'',v_return_id,-v_item.qty_damaged,v_sales_balance,')=0 THEN
      RAISE EXCEPTION 'SALES_DAMAGED rewrite result invalid.';
    END IF;
    v_def:=pg_catalog.replace(v_def,'SUM(','pg_catalog.sum(');
    IF pg_catalog.strpos(v_def,'ORDER BY l.id FOR UPDATE')=0 OR pg_catalog.strpos(v_def,'SALES_DAMAGED')=0 THEN RAISE EXCEPTION 'Sales return rewrite incomplete.'; END IF;
    EXECUTE v_def;
  END IF;

  -- Sale void: subscription, location lock, product locks, tenant-safe upsert, and AVCO.
  SELECT pg_catalog.pg_get_functiondef(p.oid) INTO v_def
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname='void_sale_transaction'
    AND pg_catalog.pg_get_function_identity_arguments(p.oid)='p_tenant_id uuid, p_transaction_id uuid, p_user_id uuid, p_reason text';
  IF v_def IS NOT NULL THEN
    IF pg_catalog.strpos(v_def, 'assert_active_subscription(p_tenant_id,FALSE)')=0 THEN
      IF pg_catalog.strpos(v_def, 'BEGIN
  IF p_tenant_id IS NULL')=0 THEN
        RAISE EXCEPTION 'assert_active_subscription rewrite target missing.';
      END IF;
      v_def:=pg_catalog.replace(v_def,'BEGIN
  IF p_tenant_id IS NULL',
        'BEGIN
  PERFORM public.assert_active_subscription(p_tenant_id,FALSE);
  IF p_tenant_id IS NULL');
    END IF;
    IF pg_catalog.strpos(v_def, 'assert_active_subscription(p_tenant_id,FALSE)')=0 THEN
      RAISE EXCEPTION 'assert_active_subscription rewrite result invalid.';
    END IF;
    v_def:=pg_catalog.replace(v_def,'  v_balance NUMERIC(14,2);','  v_balance INTEGER;
  v_locked BOOLEAN;
  v_old_stock BIGINT;
  v_old_cost NUMERIC(14,2);');
    IF pg_catalog.strpos(v_def, 'SELECT l.is_locked INTO v_locked FROM public.locations l')=0 THEN
      IF pg_catalog.strpos(v_def, '  INSERT INTO public.transaction_returns (tenant_id, transaction_id, location_id, reason, created_by)')=0 THEN
        RAISE EXCEPTION 'is_locked rewrite target missing.';
      END IF;
      v_def:=pg_catalog.replace(v_def,
        '  INSERT INTO public.transaction_returns (tenant_id, transaction_id, location_id, reason, created_by)',
        '  SELECT l.is_locked INTO v_locked FROM public.locations l
    WHERE l.id=v_tx.location_id AND l.tenant_id=p_tenant_id FOR UPDATE;
  IF v_locked IS NULL THEN RAISE EXCEPTION ''Lokasi transaksi tidak valid untuk usaha ini.''; END IF;
  IF v_locked THEN RAISE EXCEPTION ''Lokasi transaksi sedang dikunci.''; END IF;
  PERFORM p.id FROM public.products p
    JOIN public.transaction_items ti ON ti.product_id=p.id
    WHERE ti.transaction_id=p_transaction_id AND p.tenant_id=p_tenant_id
    ORDER BY p.id FOR UPDATE OF p;
  INSERT INTO public.transaction_returns (tenant_id, transaction_id, location_id, reason, created_by)');
    END IF;
    v_def:=pg_catalog.replace(v_def,
      '    ON CONFLICT (location_id, product_id)
    DO UPDATE SET quantity = public.location_stocks.quantity + EXCLUDED.quantity, updated_at = now()
    RETURNING quantity INTO v_balance;',
      '    ON CONFLICT (location_id, product_id)
    DO UPDATE SET quantity = public.location_stocks.quantity + EXCLUDED.quantity, updated_at = pg_catalog.now()
    WHERE public.location_stocks.tenant_id = EXCLUDED.tenant_id
    RETURNING quantity INTO v_balance;
    IF v_balance IS NULL THEN RAISE EXCEPTION ''Data stok tidak konsisten dengan tenant.''; END IF;');
    IF pg_catalog.strpos(v_def, 'UPDATE public.products SET cost_price=public.recalculate_weighted_avco')=0 THEN
      IF pg_catalog.strpos(v_def, '    INSERT INTO public.location_stocks (tenant_id, location_id, product_id, quantity)')=0 THEN
        RAISE EXCEPTION 'recalculate_weighted_avco stock target missing.';
      END IF;
      IF pg_catalog.strpos(v_def, '    INSERT INTO public.transaction_return_items')=0 THEN
        RAISE EXCEPTION 'recalculate_weighted_avco return-item target missing.';
      END IF;
      v_def:=pg_catalog.replace(v_def,
        '    INSERT INTO public.location_stocks (tenant_id, location_id, product_id, quantity)',
        '    SELECT COALESCE(pg_catalog.sum(ls.quantity),0)::BIGINT INTO v_old_stock
      FROM public.location_stocks ls WHERE ls.tenant_id=p_tenant_id AND ls.product_id=v_item.product_id;
    SELECT p.cost_price INTO v_old_cost FROM public.products p WHERE p.id=v_item.product_id AND p.tenant_id=p_tenant_id;
    INSERT INTO public.location_stocks (tenant_id, location_id, product_id, quantity)');
      v_def:=pg_catalog.replace(v_def,
        '    INSERT INTO public.transaction_return_items',
        '    UPDATE public.products SET cost_price=public.recalculate_weighted_avco(v_old_stock,v_old_cost,v_item.qty,v_item.cost_price_snapshot)
      WHERE id=v_item.product_id AND tenant_id=p_tenant_id;
    INSERT INTO public.transaction_return_items');
    END IF;
    IF pg_catalog.strpos(v_def, 'recalculate_weighted_avco')=0
      OR pg_catalog.strpos(v_def, 'UPDATE public.products SET cost_price=public.recalculate_weighted_avco')=0
      OR pg_catalog.strpos(v_def, 'SELECT l.is_locked INTO v_locked')=0 THEN
      RAISE EXCEPTION 'void_sale_transaction rewrite result invalid.';
    END IF;
    v_def:=pg_catalog.replace(v_def,'length(','pg_catalog.length(');
    v_def:=pg_catalog.replace(v_def,'btrim(','pg_catalog.btrim(');
    v_def:=pg_catalog.replace(v_def,'now()','pg_catalog.now()');
    v_def:=pg_catalog.replace(v_def,'jsonb_build_object(','pg_catalog.jsonb_build_object(');
    v_def:=pg_catalog.replace(v_def,'pg_catalog.pg_catalog.','pg_catalog.');
    IF pg_catalog.strpos(v_def,'assert_active_subscription')=0 OR pg_catalog.strpos(v_def,'is_locked')=0 OR pg_catalog.strpos(v_def,'recalculate_weighted_avco')=0 THEN RAISE EXCEPTION 'Void sale rewrite incomplete.'; END IF;
    EXECUTE v_def;
  END IF;

  -- Existing wrappers already enforce active subscriptions for transfer/opname.
  -- Keep their signatures and current plan-aware transfer gate unchanged.
END;
$migration$;

CREATE OR REPLACE FUNCTION public.inventory_integrity_audit_v1(p_tenant_id UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_negative_stock BIGINT;
  v_negative_cost BIGINT;
  v_drift_count BIGINT;
  v_drift_sample JSONB;
  v_barcode_count BIGINT;
  v_barcode_sample JSONB;
  v_open_po BIGINT;
  v_zero_damaged BIGINT;
BEGIN
  IF p_tenant_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.tenants t WHERE t.id=p_tenant_id) THEN
    RAISE EXCEPTION 'Tenant tidak ditemukan.';
  END IF;
  SELECT pg_catalog.count(*) INTO v_negative_stock FROM public.location_stocks s
    WHERE s.tenant_id=p_tenant_id AND s.quantity<0;
  SELECT pg_catalog.count(*) INTO v_negative_cost FROM public.products p
    WHERE p.tenant_id=p_tenant_id AND p.cost_price<0;
  WITH pairs AS (
    SELECT s.product_id,s.location_id FROM public.location_stocks s WHERE s.tenant_id=p_tenant_id
    UNION
    SELECT l.product_id,l.location_id FROM public.stock_ledgers l WHERE l.tenant_id=p_tenant_id
  )
  SELECT pg_catalog.count(*) INTO v_drift_count FROM (
    SELECT k.product_id,k.location_id
    FROM pairs k
    LEFT JOIN public.location_stocks s ON s.tenant_id=p_tenant_id AND s.product_id=k.product_id AND s.location_id=k.location_id
    LEFT JOIN public.stock_ledgers l ON l.tenant_id=p_tenant_id AND l.product_id=k.product_id AND l.location_id=k.location_id
    GROUP BY k.product_id,k.location_id,s.quantity
    HAVING COALESCE(s.quantity,0)<>COALESCE(pg_catalog.sum(l.qty_change),0)
  ) d;
  WITH pairs AS (
    SELECT s.product_id,s.location_id FROM public.location_stocks s WHERE s.tenant_id=p_tenant_id
    UNION
    SELECT l.product_id,l.location_id FROM public.stock_ledgers l WHERE l.tenant_id=p_tenant_id
  )
  SELECT COALESCE(pg_catalog.jsonb_agg(x.row_data),'[]'::JSONB) INTO v_drift_sample FROM (
    SELECT pg_catalog.jsonb_build_object('product_id',d.product_id,'location_id',d.location_id,
      'stock_qty',d.stock_qty,'ledger_qty',d.ledger_qty) AS row_data
    FROM (
      SELECT k.product_id,k.location_id,COALESCE(s.quantity,0) AS stock_qty,
        COALESCE(pg_catalog.sum(l.qty_change),0) AS ledger_qty
      FROM pairs k
      LEFT JOIN public.location_stocks s ON s.tenant_id=p_tenant_id AND s.product_id=k.product_id AND s.location_id=k.location_id
      LEFT JOIN public.stock_ledgers l ON l.tenant_id=p_tenant_id AND l.product_id=k.product_id AND l.location_id=k.location_id
      GROUP BY k.product_id,k.location_id,s.quantity
      HAVING COALESCE(s.quantity,0)<>COALESCE(pg_catalog.sum(l.qty_change),0)
      ORDER BY k.product_id,k.location_id LIMIT 20
    ) d
  ) x;
  SELECT pg_catalog.count(*) INTO v_barcode_count FROM (
    SELECT p.barcode FROM public.products p WHERE p.tenant_id=p_tenant_id AND p.is_active
      AND p.barcode IS NOT NULL AND pg_catalog.btrim(p.barcode)<>''
    GROUP BY p.barcode HAVING pg_catalog.count(*)>1
  ) d;
  SELECT COALESCE(pg_catalog.jsonb_agg(x.row_data),'[]'::JSONB) INTO v_barcode_sample FROM (
    SELECT pg_catalog.jsonb_build_object('barcode',d.barcode,'product_count',d.product_count) AS row_data
    FROM (SELECT p.barcode,pg_catalog.count(*) AS product_count FROM public.products p
      WHERE p.tenant_id=p_tenant_id AND p.is_active AND p.barcode IS NOT NULL AND pg_catalog.btrim(p.barcode)<>''
      GROUP BY p.barcode HAVING pg_catalog.count(*)>1 ORDER BY p.barcode LIMIT 20) d
  ) x;
  SELECT pg_catalog.count(*) INTO v_open_po FROM public.stock_purchases sp
    WHERE sp.tenant_id=p_tenant_id AND sp.status IN ('ORDERED','PARTIAL')
      AND sp.created_at<pg_catalog.now()-INTERVAL '7 days';
  SELECT pg_catalog.count(*) INTO v_zero_damaged FROM public.stock_ledgers l
    WHERE l.tenant_id=p_tenant_id AND l.reference_type='SALES_DAMAGED' AND l.qty_change=0;
  RETURN pg_catalog.jsonb_build_object(
    'checked_at',pg_catalog.now(),
    'negative_stock_count',v_negative_stock,
    'negative_cost_count',v_negative_cost,
    'ledger_drift_count',v_drift_count,
    'ledger_drift_sample',v_drift_sample,
    'duplicate_active_barcodes_count',v_barcode_count,
    'duplicate_active_barcodes_sample',v_barcode_sample,
    'open_pos_over_7_days_count',v_open_po,
    'legacy_zero_qty_damaged_ledger_count',v_zero_damaged
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.inventory_integrity_audit_v1(UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_integrity_audit_v1(UUID) TO service_role;
