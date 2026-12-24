-- P1: synchronize CREDIT voids and returns with receivables and cash flow.
-- Additive function replacements only. Existing migrations remain untouched.

CREATE OR REPLACE FUNCTION public.void_sale_transaction(
  p_tenant_id UUID, p_transaction_id UUID, p_user_id UUID, p_reason TEXT
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_tx public.transactions%ROWTYPE;
  v_item RECORD;
  v_return_id UUID;
  v_receivable public.customer_receivables%ROWTYPE;
  v_balance NUMERIC(14,2);
  v_count INTEGER := 0;
BEGIN
  IF p_tenant_id IS NULL OR p_transaction_id IS NULL OR p_user_id IS NULL
     OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Alasan pembatalan wajib diisi (maksimal 500 karakter).';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user_id
    AND u.tenant_id = p_tenant_id AND u.role = 'OWNER' AND u.is_active = true) THEN
    RAISE EXCEPTION 'Hanya Owner aktif dari usaha yang sama yang dapat membatalkan transaksi.';
  END IF;
  SELECT tx.* INTO v_tx FROM public.transactions tx
   WHERE tx.id = p_transaction_id AND tx.tenant_id = p_tenant_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transaksi tidak ditemukan pada usaha ini.'; END IF;
  IF v_tx.voided_at IS NOT NULL OR EXISTS (
    SELECT 1 FROM public.transaction_returns tr
    WHERE tr.transaction_id = p_transaction_id AND tr.tenant_id = p_tenant_id
  ) OR EXISTS (
    SELECT 1 FROM public.customer_returns cr
    WHERE cr.transaction_id = p_transaction_id AND cr.tenant_id = p_tenant_id
  ) THEN
    RAISE EXCEPTION 'Transaksi sudah pernah dibatalkan atau memiliki retur barang.';
  END IF;

  IF v_tx.payment_method = 'CREDIT' THEN
    SELECT cr.* INTO v_receivable
    FROM public.customer_receivables AS cr
    WHERE cr.tenant_id = p_tenant_id
      AND cr.transaction_id = p_transaction_id
      AND cr.status <> 'VOID'
    FOR UPDATE;

    IF FOUND THEN
      IF v_receivable.paid_amount > 0
         OR v_receivable.status IN ('PARTIAL', 'PAID') THEN
        RAISE EXCEPTION 'CREDIT_RECEIVABLE_HAS_PAYMENT';
      END IF;

      IF v_receivable.status = 'UNPAID' AND v_receivable.paid_amount = 0 THEN
        UPDATE public.customer_receivables
        SET status = 'VOID', updated_at = now()
        WHERE id = v_receivable.id AND tenant_id = p_tenant_id;
      END IF;
    END IF;
  END IF;

  INSERT INTO public.transaction_returns (tenant_id, transaction_id, location_id, reason, created_by)
  VALUES (p_tenant_id, p_transaction_id, v_tx.location_id, btrim(p_reason), p_user_id)
  RETURNING id INTO v_return_id;

  FOR v_item IN
    SELECT ti.product_id, ti.qty, ti.cost_price_snapshot, ti.selling_price
    FROM public.transaction_items ti
    WHERE ti.transaction_id = p_transaction_id ORDER BY ti.product_id
  LOOP
    INSERT INTO public.location_stocks (tenant_id, location_id, product_id, quantity)
    VALUES (p_tenant_id, v_tx.location_id, v_item.product_id, v_item.qty)
    ON CONFLICT (location_id, product_id)
    DO UPDATE SET quantity = public.location_stocks.quantity + EXCLUDED.quantity, updated_at = now()
    RETURNING quantity INTO v_balance;
    INSERT INTO public.transaction_return_items
      (return_id, product_id, qty, cost_price_snapshot, selling_price_snapshot)
    VALUES (v_return_id, v_item.product_id, v_item.qty, v_item.cost_price_snapshot, v_item.selling_price);
    INSERT INTO public.stock_ledgers
      (tenant_id, location_id, product_id, reference_type, reference_id, qty_change, balance_after, notes, created_by)
    VALUES (p_tenant_id, v_tx.location_id, v_item.product_id, 'SALE_VOID', p_transaction_id,
      v_item.qty, v_balance, 'Pembatalan penjualan ' || v_tx.invoice_number || ': ' || btrim(p_reason), p_user_id);
    v_count := v_count + 1;
  END LOOP;
  IF v_count = 0 THEN RAISE EXCEPTION 'Transaksi tidak memiliki item yang dapat dikembalikan.'; END IF;
  UPDATE public.transactions SET voided_at = now(), voided_by = p_user_id, void_reason = btrim(p_reason)
   WHERE id = p_transaction_id AND tenant_id = p_tenant_id;
  INSERT INTO public.tenant_audit_logs
    (tenant_id, actor_user_id, action, entity_type, entity_id, summary, metadata)
  VALUES (p_tenant_id, p_user_id, 'TRANSACTION_VOIDED', 'transaction', p_transaction_id,
    'Transaksi ' || v_tx.invoice_number || ' dibatalkan dan stok dikembalikan.',
    jsonb_build_object('invoice_number', v_tx.invoice_number, 'reason', btrim(p_reason),
      'total_amount', v_tx.total_amount, 'items_returned', v_count, 'return_id', v_return_id));
  RETURN jsonb_build_object('transaction_id', p_transaction_id, 'return_id', v_return_id,
    'invoice_number', v_tx.invoice_number, 'items_returned', v_count, 'voided_at', now());
END;
$function$;
REVOKE ALL ON FUNCTION public.void_sale_transaction(UUID, UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.void_sale_transaction(UUID, UUID, UUID, TEXT) TO service_role;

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

CREATE OR REPLACE FUNCTION public.owner_cash_flow_summary_v1(
  p_tenant_id uuid,
  p_start timestamptz,
  p_end timestamptz
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
WITH sales AS (
  SELECT
    GREATEST(0,
      COALESCE(SUM(tx.total_amount) FILTER (WHERE tx.payment_method IN ('CASH','TRANSFER','QRIS')), 0)
      - COALESCE((
        SELECT SUM(cr.total_refund)
        FROM public.customer_returns AS cr
        JOIN public.transactions AS tx
          ON tx.id = cr.transaction_id
         AND tx.tenant_id = cr.tenant_id
        WHERE cr.tenant_id = p_tenant_id
          AND cr.created_at >= p_start AND cr.created_at <= p_end
          AND cr.settlement_type IN ('CASH_REFUND','NON_CASH_REFUND')
          AND tx.voided_at IS NULL
          AND tx.payment_method IN ('CASH', 'TRANSFER', 'QRIS')
      ), 0)
    )::numeric(14,2) AS sales_cash_in
  FROM public.transactions AS tx
  WHERE tx.tenant_id = p_tenant_id
    AND tx.voided_at IS NULL
    AND tx.created_at >= p_start AND tx.created_at <= p_end
),
receivables AS (
  SELECT COALESCE(SUM(p.amount),0)::numeric(14,2) AS receivable_payments_in
  FROM public.customer_receivable_payments AS p
  WHERE p.tenant_id = p_tenant_id AND p.paid_at >= p_start AND p.paid_at <= p_end
),
expenses AS (
  SELECT COALESCE(SUM(e.amount),0)::numeric(14,2) AS operating_expenses_out
  FROM public.operating_expenses AS e
  WHERE e.tenant_id = p_tenant_id
    AND e.expense_date >= (p_start AT TIME ZONE 'Asia/Jakarta')::date
    AND e.expense_date <= (p_end AT TIME ZONE 'Asia/Jakarta')::date
),
payables AS (
  SELECT COALESCE(SUM(p.amount),0)::numeric(14,2) AS payable_payments_out
  FROM public.supplier_payable_payments AS p
  WHERE p.tenant_id = p_tenant_id AND p.paid_at >= p_start AND p.paid_at <= p_end
)
SELECT pg_catalog.jsonb_build_object(
  'sales_cash_in', sales.sales_cash_in,
  'receivable_payments_in', receivables.receivable_payments_in,
  'operating_expenses_out', expenses.operating_expenses_out,
  'payable_payments_out', payables.payable_payments_out,
  'net_cash_flow', (sales.sales_cash_in + receivables.receivable_payments_in)
    - (expenses.operating_expenses_out + payables.payable_payments_out)
)
FROM sales, receivables, expenses, payables;
$function$;
REVOKE ALL ON FUNCTION public.owner_cash_flow_summary_v1(uuid,timestamptz,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_cash_flow_summary_v1(uuid,timestamptz,timestamptz) TO service_role;
