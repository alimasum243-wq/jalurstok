-- Batch P1-B customer return condition.
ALTER TABLE public.customer_return_items ADD COLUMN IF NOT EXISTS item_condition VARCHAR(16) NOT NULL DEFAULT 'SELLABLE' CHECK (item_condition IN ('SELLABLE','DAMAGED'));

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
  v_condition TEXT; v_damaged_units BIGINT := 0;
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
  -- Match purchase receiving lock order: lock every affected product by product_id first.
  PERFORM p.id
  FROM public.products AS p
  JOIN public.transaction_items AS ti
    ON ti.product_id = p.id
   AND ti.transaction_id = p_transaction_id
  JOIN pg_catalog.jsonb_array_elements(p_items) AS requested(value)
    ON requested.value->>'transaction_item_id' = ti.id::TEXT
  WHERE p.tenant_id = p_tenant_id
  ORDER BY ti.product_id
  FOR UPDATE OF p;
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
  IF v_damaged_units > 0 THEN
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

-- Atomic tenant cleanup: all restrictive children are removed in one database transaction.
CREATE OR REPLACE FUNCTION public.delete_tenant_data_atomic(p_tenant_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_deleted_user_ids UUID[];
  v_deleted_tenant_id UUID;
BEGIN
  IF p_tenant_id IS NULL THEN
    RAISE EXCEPTION 'ID usaha wajib diisi.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.tenants AS t WHERE t.id = p_tenant_id
  ) THEN
    RAISE EXCEPTION 'Usaha tidak ditemukan.';
  END IF;

  SELECT COALESCE(pg_catalog.array_agg(u.id ORDER BY u.id), ARRAY[]::UUID[])
    INTO v_deleted_user_ids
  FROM public.users AS u
  WHERE u.tenant_id = p_tenant_id;

  IF EXISTS (
    SELECT 1
    FROM public.platform_admins AS pa
    WHERE pa.user_id = ANY(v_deleted_user_ids)
  ) THEN
    RAISE EXCEPTION 'Usaha terhubung dengan akun Superadmin. Penghapusan ditolak.';
  END IF;

  DELETE FROM public.cash_reconciliations WHERE tenant_id = p_tenant_id;
  DELETE FROM public.team_activities WHERE tenant_id = p_tenant_id;
  DELETE FROM public.inventory_cost_adjustments WHERE tenant_id = p_tenant_id;
  DELETE FROM public.transaction_returns WHERE tenant_id = p_tenant_id;
  DELETE FROM public.customer_returns WHERE tenant_id = p_tenant_id;
  DELETE FROM public.transactions WHERE tenant_id = p_tenant_id;
  DELETE FROM public.operating_expenses WHERE tenant_id = p_tenant_id;
  DELETE FROM public.sales_deposits WHERE tenant_id = p_tenant_id;
  DELETE FROM public.product_import_batches WHERE tenant_id = p_tenant_id;

  DELETE FROM public.tenants
  WHERE id = p_tenant_id
  RETURNING id INTO v_deleted_tenant_id;

  IF v_deleted_tenant_id IS NULL THEN
    RAISE EXCEPTION 'Usaha gagal dihapus.';
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'deleted_tenant_id', v_deleted_tenant_id,
    'deleted_user_ids', v_deleted_user_ids
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.delete_tenant_data_atomic(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_tenant_data_atomic(UUID) TO service_role;

-- Revoke direct invocation of the trigger function from application roles.
REVOKE ALL ON FUNCTION public.sync_purchase_item_received_quantity() FROM PUBLIC, anon, authenticated;

-- One RPC returns the same minimal auth context previously loaded through several HTTP requests.
CREATE OR REPLACE FUNCTION public.get_auth_context_v1(p_user_id UUID)
RETURNS JSONB
LANGUAGE SQL
SECURITY DEFINER
STABLE
SET search_path = ''
AS $function$
  SELECT pg_catalog.jsonb_build_object(
    'user', (
      SELECT pg_catalog.jsonb_build_object(
        'id', u.id,
        'tenant_id', u.tenant_id,
        'name', u.name,
        'email', u.email,
        'role', u.role,
        'assigned_location_id', u.assigned_location_id,
        'is_active', u.is_active
      )
      FROM public.users AS u
      WHERE u.id = p_user_id
    ),
    'tenant', (
      SELECT pg_catalog.jsonb_build_object(
        'id', t.id,
        'business_name', t.business_name,
        'logo_url', t.logo_url,
        'phone', t.phone,
        'address', t.address,
        'is_suspended', t.is_suspended
      )
      FROM public.users AS u
      JOIN public.tenants AS t ON t.id = u.tenant_id
      WHERE u.id = p_user_id
    ),
    'subscription', (
      SELECT pg_catalog.jsonb_build_object(
        'status', s.status,
        'created_at', s.created_at,
        'current_period_end', s.current_period_end,
        'plan_id', s.plan_id,
        'plan', CASE WHEN p.id IS NULL THEN NULL ELSE pg_catalog.jsonb_build_object(
          'id', p.id,
          'name', p.name,
          'allow_stock_transfer', p.allow_stock_transfer
        ) END
      )
      FROM public.users AS u
      JOIN LATERAL (
        SELECT ts.status, ts.created_at, ts.current_period_end, ts.plan_id
        FROM public.tenant_subscriptions AS ts
        WHERE ts.tenant_id = u.tenant_id
        ORDER BY ts.created_at DESC
        LIMIT 1
      ) AS s ON TRUE
      LEFT JOIN public.subscription_plans AS p ON p.id = s.plan_id
      WHERE u.id = p_user_id
    ),
    'location', (
      SELECT pg_catalog.jsonb_build_object(
        'id', l.id,
        'name', l.name,
        'type', l.type,
        'is_locked', l.is_locked
      )
      FROM public.users AS u
      JOIN public.locations AS l
        ON l.id = u.assigned_location_id
       AND l.tenant_id = u.tenant_id
      WHERE u.id = p_user_id
        AND u.assigned_location_id IS NOT NULL
    )
  );
$function$;
REVOKE ALL ON FUNCTION public.get_auth_context_v1(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_auth_context_v1(UUID) TO service_role;

-- Aggregate today's non-voided sales and customer refunds inside PostgreSQL.
CREATE OR REPLACE FUNCTION public.transactions_daily_summary_v1(
  p_tenant_id UUID,
  p_start TIMESTAMPTZ,
  p_location_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE SQL
SECURITY DEFINER
STABLE
SET search_path = ''
AS $function$
  SELECT pg_catalog.jsonb_build_object(
    'total',
      COALESCE((
        SELECT pg_catalog.sum(tx.total_amount)
        FROM public.transactions AS tx
        WHERE tx.tenant_id = p_tenant_id
          AND tx.voided_at IS NULL
          AND tx.created_at >= p_start
          AND (p_location_id IS NULL OR tx.location_id = p_location_id)
      ), 0)
      -
      COALESCE((
        SELECT pg_catalog.sum(cri.refund_subtotal)
        FROM public.customer_returns AS cr
        JOIN public.customer_return_items AS cri ON cri.return_id = cr.id
        JOIN public.transactions AS tx
          ON tx.id = cr.transaction_id
         AND tx.tenant_id = cr.tenant_id
        WHERE cr.tenant_id = p_tenant_id
          AND cr.created_at >= p_start
          AND tx.voided_at IS NULL
          AND (p_location_id IS NULL OR tx.location_id = p_location_id)
      ), 0),
    'count', COALESCE((
      SELECT pg_catalog.count(*)::BIGINT
      FROM public.transactions AS tx
      WHERE tx.tenant_id = p_tenant_id
        AND tx.voided_at IS NULL
        AND tx.created_at >= p_start
        AND (p_location_id IS NULL OR tx.location_id = p_location_id)
    ), 0)
  );
$function$;
REVOKE ALL ON FUNCTION public.transactions_daily_summary_v1(UUID, TIMESTAMPTZ, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transactions_daily_summary_v1(UUID, TIMESTAMPTZ, UUID) TO service_role;

-- Retain operational idempotency and error records for a bounded period.
CREATE OR REPLACE FUNCTION public.cleanup_old_operational_logs_v1(p_days INTEGER DEFAULT 30)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_days INTEGER := GREATEST(7, COALESCE(p_days, 30));
  v_deleted_idempotency_keys BIGINT := 0;
  v_deleted_error_events BIGINT := 0;
BEGIN
  DELETE FROM public.inventory_idempotency_keys
  WHERE status = 'COMPLETED'
    AND created_at < pg_catalog.now() - (v_days * INTERVAL '1 day');
  GET DIAGNOSTICS v_deleted_idempotency_keys = ROW_COUNT;

  DELETE FROM public.system_error_events
  WHERE created_at < pg_catalog.now() - (v_days * INTERVAL '1 day');
  GET DIAGNOSTICS v_deleted_error_events = ROW_COUNT;

  RETURN pg_catalog.jsonb_build_object(
    'deleted_idempotency_keys', v_deleted_idempotency_keys,
    'deleted_error_events', v_deleted_error_events
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.cleanup_old_operational_logs_v1(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_old_operational_logs_v1(INTEGER) TO service_role;
