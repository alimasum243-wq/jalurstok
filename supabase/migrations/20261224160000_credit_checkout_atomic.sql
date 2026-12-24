-- Atomic credit checkout, with legacy stock/AVCO transaction RPC preserved.
DO $constraint$
DECLARE v_constraint RECORD;
BEGIN
  FOR v_constraint IN
    SELECT conname
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.transactions'::regclass
      AND contype = 'c'
      AND pg_catalog.pg_get_constraintdef(oid) ILIKE '%payment_method%'
  LOOP
    EXECUTE pg_catalog.format('ALTER TABLE public.transactions DROP CONSTRAINT %I', v_constraint.conname);
  END LOOP;
END;
$constraint$;

ALTER TABLE public.transactions
  ADD CONSTRAINT transactions_payment_method_check
  CHECK (payment_method IN ('CASH', 'TRANSFER', 'QRIS', 'CREDIT'));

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
    COALESCE(pg_catalog.sum(t.total_amount) FILTER (WHERE t.payment_method IN ('TRANSFER', 'QRIS')), 0)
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
    COALESCE(pg_catalog.sum(tx.total_amount) FILTER (WHERE tx.payment_method IN ('TRANSFER', 'QRIS')),0)::NUMERIC(14,2)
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
    AND tx.voided_at IS NULL AND cr.created_at>=v_start AND cr.created_at<v_end;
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

CREATE OR REPLACE FUNCTION public.process_sale_checkout_credit_v1(
  p_tenant_id UUID,
  p_location_id UUID,
  p_user_id UUID,
  p_customer_id UUID,
  p_due_date DATE,
  p_offline_sync_id TEXT,
  p_items JSONB,
  p_is_offline_sync BOOLEAN
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_plan_id TEXT;
  v_allow_stock_transfer BOOLEAN;
  v_customer_name TEXT;
  v_customer_phone TEXT;
  v_tx_id UUID;
  v_receivable_id UUID;
  v_invoice_number TEXT;
  v_total_amount NUMERIC(14,2);
  v_verification_token UUID;
  v_existing_due_date DATE;
  v_existing_payment_method TEXT;
  v_existing_payment_method TEXT;
BEGIN
  IF p_tenant_id IS NULL OR p_location_id IS NULL OR p_user_id IS NULL
    OR p_customer_id IS NULL OR p_items IS NULL
    OR pg_catalog.jsonb_typeof(p_items) <> 'array'
    OR pg_catalog.jsonb_array_length(p_items) < 1
    OR pg_catalog.jsonb_array_length(p_items) > 200
    OR p_offline_sync_id IS NOT NULL AND pg_catalog.length(p_offline_sync_id) > 64
    OR COALESCE(p_is_offline_sync, FALSE)
  THEN
    RAISE EXCEPTION 'Data transaksi kredit tidak valid.';
  END IF;

  PERFORM public.assert_active_subscription(p_tenant_id, TRUE);

  SELECT s.plan_id, p.allow_stock_transfer
    INTO v_plan_id, v_allow_stock_transfer
  FROM public.tenant_subscriptions AS s
  JOIN public.subscription_plans AS p ON p.id = s.plan_id
  WHERE s.tenant_id = p_tenant_id
  ORDER BY s.created_at DESC
  LIMIT 1
  FOR SHARE OF s, p;

  IF v_plan_id IS NULL OR v_plan_id NOT IN ('SALES_PRO', 'WHOLESALE')
    OR v_allow_stock_transfer IS DISTINCT FROM TRUE
  THEN
    RAISE EXCEPTION 'Transaksi kredit tersedia pada paket Bisnis & Sales Kanvas atau Grosir.';
  END IF;

  SELECT c.name, c.phone
    INTO v_customer_name, v_customer_phone
  FROM public.customers AS c
  WHERE c.id = p_customer_id
    AND c.tenant_id = p_tenant_id
    AND c.is_active = TRUE
  FOR SHARE;

  IF v_customer_name IS NULL THEN
    RAISE EXCEPTION 'Pelanggan tidak ditemukan atau tidak aktif.';
  END IF;

  IF p_offline_sync_id IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(p_tenant_id::TEXT || ':' || p_offline_sync_id, 0)
    );

    SELECT t.id, t.invoice_number, t.total_amount, t.verification_token, t.payment_method, r.id, r.due_date
      INTO v_tx_id, v_invoice_number, v_total_amount, v_verification_token, v_existing_payment_method, v_receivable_id, v_existing_due_date
    FROM public.transactions AS t
    LEFT JOIN public.customer_receivables AS r
      ON r.transaction_id = t.id
      AND r.tenant_id = p_tenant_id
      AND r.status <> 'VOID'
    WHERE t.tenant_id = p_tenant_id
      AND t.offline_sync_id = p_offline_sync_id
    LIMIT 1;

    IF v_tx_id IS NOT NULL THEN
      IF v_existing_payment_method <> 'CREDIT' OR v_receivable_id IS NULL THEN
        RAISE EXCEPTION 'ID sinkronisasi sudah digunakan oleh transaksi lain.';
      END IF;
      RETURN pg_catalog.jsonb_build_object(
        'payment_method', 'CREDIT',
        'receivable_id', v_receivable_id,
        'transaction_id', v_tx_id,
        'invoice_number', v_invoice_number,
        'total_amount', v_total_amount,
        'due_date', v_existing_due_date,
        'verification_token', v_verification_token,
        'duplicate', TRUE
      );
    END IF;
  END IF;

  v_invoice_number := public.next_tenant_invoice_number(p_tenant_id);

  -- TRANSFER is only an internal compatibility value; process_sale_transaction is intentionally unchanged.
  SELECT (public.process_sale_transaction(
    p_tenant_id, p_location_id, p_user_id, v_invoice_number,
    v_customer_name, v_customer_phone, 'TRANSFER',
    p_offline_sync_id, p_items, FALSE
  )->>'transaction_id')::UUID INTO v_tx_id;

  UPDATE public.transactions
  SET payment_method = 'CREDIT',
      cash_received = NULL,
      change_amount = 0
  WHERE id = v_tx_id
    AND tenant_id = p_tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaksi kredit gagal diperbarui.';
  END IF;

  SELECT t.total_amount, t.verification_token
    INTO v_total_amount, v_verification_token
  FROM public.transactions AS t
  WHERE t.id = v_tx_id
    AND t.tenant_id = p_tenant_id;

  INSERT INTO public.customer_receivables (
    tenant_id, customer_id, transaction_id, reference_label,
    total_amount, due_date, created_by
  ) VALUES (
    p_tenant_id, p_customer_id, v_tx_id, v_invoice_number,
    v_total_amount, p_due_date, p_user_id
  )
  RETURNING id INTO v_receivable_id;

  RETURN pg_catalog.jsonb_build_object(
    'payment_method', 'CREDIT',
    'receivable_id', v_receivable_id,
    'transaction_id', v_tx_id,
    'invoice_number', v_invoice_number,
    'total_amount', v_total_amount,
    'due_date', p_due_date,
    'verification_token', v_verification_token,
    'duplicate', FALSE
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.process_sale_checkout_credit_v1(UUID,UUID,UUID,UUID,DATE,TEXT,JSONB,BOOLEAN)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_sale_checkout_credit_v1(UUID,UUID,UUID,UUID,DATE,TEXT,JSONB,BOOLEAN)
  TO service_role;
