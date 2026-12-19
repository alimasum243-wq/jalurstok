-- Phase 2: short tenant-scoped invoices, cash tender snapshots, and partial customer returns.
-- This migration is intentionally additive. It does not change process_sale_transaction's signature.

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS cash_received NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS change_amount NUMERIC(14,2);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transactions_cash_received_nonnegative') THEN
    ALTER TABLE public.transactions ADD CONSTRAINT transactions_cash_received_nonnegative
      CHECK (cash_received IS NULL OR cash_received >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transactions_change_amount_nonnegative') THEN
    ALTER TABLE public.transactions ADD CONSTRAINT transactions_change_amount_nonnegative
      CHECK (change_amount IS NULL OR change_amount >= 0);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.tenant_invoice_counters (
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  invoice_date DATE NOT NULL,
  last_seq INTEGER NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  PRIMARY KEY (tenant_id, invoice_date)
);
ALTER TABLE public.tenant_invoice_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.tenant_invoice_counters FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tenant_invoice_counters TO service_role;

CREATE OR REPLACE FUNCTION public.next_tenant_invoice_number(p_tenant_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_date DATE := (now() AT TIME ZONE 'Asia/Jakarta')::DATE;
  v_seq INTEGER;
BEGIN
  IF p_tenant_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = p_tenant_id) THEN
    RAISE EXCEPTION 'Usaha tidak ditemukan.';
  END IF;
  INSERT INTO public.tenant_invoice_counters (tenant_id, invoice_date, last_seq)
  VALUES (p_tenant_id, v_date, 1)
  ON CONFLICT (tenant_id, invoice_date)
  DO UPDATE SET last_seq = public.tenant_invoice_counters.last_seq + 1
  RETURNING last_seq INTO v_seq;
  RETURN 'INV-' || to_char(v_date, 'YYMMDD') || '-' || CASE WHEN v_seq < 1000 THEN lpad(v_seq::TEXT, 3, '0') ELSE v_seq::TEXT END;
END;
$function$;
REVOKE ALL ON FUNCTION public.next_tenant_invoice_number(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_tenant_invoice_number(UUID) TO service_role;

CREATE TABLE IF NOT EXISTS public.customer_returns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  transaction_id UUID NOT NULL REFERENCES public.transactions(id) ON DELETE RESTRICT,
  return_location_id UUID NOT NULL REFERENCES public.locations(id) ON DELETE RESTRICT,
  reason VARCHAR(500) NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  settlement_type VARCHAR(24) NOT NULL CHECK (settlement_type IN ('CASH_REFUND', 'NON_CASH_REFUND', 'EXCHANGE')),
  refund_payment_method VARCHAR(16),
  total_refund NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (total_refund >= 0),
  created_by UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT customer_returns_settlement_consistency CHECK (
    (settlement_type = 'CASH_REFUND' AND refund_payment_method = 'CASH') OR
    (settlement_type = 'NON_CASH_REFUND' AND refund_payment_method = 'NON_CASH') OR
    (settlement_type = 'EXCHANGE' AND refund_payment_method IS NULL)
  )
);

CREATE TABLE IF NOT EXISTS public.customer_return_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  return_id UUID NOT NULL REFERENCES public.customer_returns(id) ON DELETE CASCADE,
  transaction_item_id UUID NOT NULL REFERENCES public.transaction_items(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  qty INTEGER NOT NULL CHECK (qty > 0),
  selling_price_snapshot NUMERIC(14,2) NOT NULL CHECK (selling_price_snapshot >= 0),
  cost_price_snapshot NUMERIC(14,2) NOT NULL CHECK (cost_price_snapshot >= 0),
  refund_subtotal NUMERIC(14,2) NOT NULL CHECK (refund_subtotal >= 0),
  UNIQUE (return_id, transaction_item_id)
);

CREATE INDEX IF NOT EXISTS customer_returns_tenant_created_idx
  ON public.customer_returns (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS customer_returns_transaction_created_idx
  ON public.customer_returns (tenant_id, transaction_id, created_at DESC);
CREATE INDEX IF NOT EXISTS customer_return_items_return_idx
  ON public.customer_return_items (return_id);
CREATE INDEX IF NOT EXISTS customer_return_items_transaction_item_idx
  ON public.customer_return_items (transaction_item_id);

ALTER TABLE public.customer_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_return_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.customer_returns FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.customer_return_items FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.customer_returns TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.customer_return_items TO service_role;

CREATE OR REPLACE FUNCTION public.process_customer_return(
  p_tenant_id UUID,
  p_user_id UUID,
  p_transaction_id UUID,
  p_return_location_id UUID,
  p_reason TEXT,
  p_items JSONB,
  p_settlement_type TEXT,
  p_refund_payment_method TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_tx public.transactions%ROWTYPE;
  v_user public.users%ROWTYPE;
  v_return_id UUID;
  v_item JSONB;
  v_ti public.transaction_items%ROWTYPE;
  v_qty INTEGER;
  v_already_returned INTEGER;
  v_balance NUMERIC(14,2);
  v_refund NUMERIC(14,2) := 0;
  v_count INTEGER := 0;
BEGIN
  IF p_tenant_id IS NULL OR p_user_id IS NULL OR p_transaction_id IS NULL OR p_return_location_id IS NULL
     OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500
     OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Data retur tidak valid.';
  END IF;

  SELECT * INTO v_user FROM public.users
   WHERE id = p_user_id AND tenant_id = p_tenant_id AND is_active = true;
  IF NOT FOUND OR v_user.role NOT IN ('OWNER', 'WAREHOUSE_ADMIN', 'CASHIER') THEN
    RAISE EXCEPTION 'Pengguna tidak berwenang membuat retur.';
  END IF;

  IF v_user.role <> 'OWNER' AND v_user.assigned_location_id IS DISTINCT FROM p_return_location_id THEN
    RAISE EXCEPTION 'Lokasi retur tidak sesuai penugasan pengguna.';
  END IF;

  SELECT * INTO v_tx FROM public.transactions
   WHERE id = p_transaction_id AND tenant_id = p_tenant_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transaksi tidak ditemukan pada usaha ini.'; END IF;
  IF v_tx.voided_at IS NOT NULL THEN RAISE EXCEPTION 'Transaksi yang dibatalkan tidak dapat diretur.'; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.locations l
    WHERE l.id = p_return_location_id AND l.tenant_id = p_tenant_id AND l.is_locked = false) THEN
    RAISE EXCEPTION 'Lokasi retur tidak valid atau sedang dikunci.';
  END IF;

  IF p_settlement_type NOT IN ('CASH_REFUND', 'NON_CASH_REFUND', 'EXCHANGE')
     OR NOT (
       (p_settlement_type = 'CASH_REFUND' AND p_refund_payment_method = 'CASH') OR
       (p_settlement_type = 'NON_CASH_REFUND' AND p_refund_payment_method = 'NON_CASH') OR
       (p_settlement_type = 'EXCHANGE' AND p_refund_payment_method IS NULL)
     ) THEN
    RAISE EXCEPTION 'Jenis penyelesaian retur dan metode pengembalian dana tidak konsisten.';
  END IF;

  INSERT INTO public.customer_returns
    (tenant_id, transaction_id, return_location_id, reason, settlement_type, refund_payment_method, created_by)
  VALUES
    (p_tenant_id, p_transaction_id, p_return_location_id, btrim(p_reason),
     p_settlement_type, p_refund_payment_method, p_user_id)
  RETURNING id INTO v_return_id;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    IF jsonb_typeof(v_item) <> 'object'
       OR COALESCE(v_item->>'transaction_item_id', '') = ''
       OR COALESCE(v_item->>'qty', '') !~ '^[0-9]+$' THEN
      RAISE EXCEPTION 'Item retur tidak valid.';
    END IF;
    v_qty := (v_item->>'qty')::INTEGER;
    IF v_qty <= 0 THEN RAISE EXCEPTION 'Jumlah retur harus lebih dari nol.'; END IF;

    SELECT ti.* INTO v_ti
      FROM public.transaction_items ti
      WHERE ti.id = (v_item->>'transaction_item_id')::UUID
        AND ti.transaction_id = p_transaction_id
      FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Item tidak termasuk dalam transaksi asal.'; END IF;

    SELECT COALESCE(SUM(cri.qty), 0)::INTEGER INTO v_already_returned
      FROM public.customer_return_items cri
      JOIN public.customer_returns cr ON cr.id = cri.return_id
      WHERE cr.tenant_id = p_tenant_id AND cr.transaction_id = p_transaction_id
        AND cri.transaction_item_id = v_ti.id;
    IF v_qty > (v_ti.qty - v_already_returned) THEN
      RAISE EXCEPTION 'Jumlah retur melebihi sisa barang yang belum diretur.';
    END IF;

    INSERT INTO public.customer_return_items
      (return_id, transaction_item_id, product_id, qty, selling_price_snapshot, cost_price_snapshot, refund_subtotal)
    VALUES
      (v_return_id, v_ti.id, v_ti.product_id, v_qty, v_ti.selling_price,
       v_ti.cost_price_snapshot, round(v_ti.selling_price * v_qty, 2));

    INSERT INTO public.location_stocks (tenant_id, location_id, product_id, quantity)
    VALUES (p_tenant_id, p_return_location_id, v_ti.product_id, v_qty)
    ON CONFLICT (location_id, product_id)
    DO UPDATE SET quantity = public.location_stocks.quantity + EXCLUDED.quantity, updated_at = now()
    RETURNING quantity INTO v_balance;

    INSERT INTO public.stock_ledgers
      (tenant_id, location_id, product_id, reference_type, reference_id, qty_change, balance_after, notes, created_by)
    VALUES
      (p_tenant_id, p_return_location_id, v_ti.product_id, 'CUSTOMER_RETURN', v_return_id,
       v_qty, v_balance, 'Retur pembeli: ' || btrim(p_reason), p_user_id);

    v_refund := v_refund + round(v_ti.selling_price * v_qty, 2);
    v_count := v_count + 1;
  END LOOP;

  IF v_count = 0 THEN RAISE EXCEPTION 'Pilih minimal satu item retur.'; END IF;

  UPDATE public.customer_returns SET total_refund = v_refund WHERE id = v_return_id;

  INSERT INTO public.tenant_audit_logs
    (tenant_id, actor_user_id, action, entity_type, entity_id, summary, metadata)
  VALUES
    (p_tenant_id, p_user_id, 'CUSTOMER_RETURN_CREATED', 'customer_return', v_return_id,
     'Retur pembeli untuk nota ' || v_tx.invoice_number || ' berhasil dicatat.',
     jsonb_build_object('transaction_id', p_transaction_id, 'invoice_number', v_tx.invoice_number,
       'return_location_id', p_return_location_id, 'reason', btrim(p_reason),
       'settlement_type', p_settlement_type, 'refund_payment_method', p_refund_payment_method,
       'total_refund', v_refund, 'item_count', v_count));

  RETURN jsonb_build_object('return_id', v_return_id, 'transaction_id', p_transaction_id,
    'invoice_number', v_tx.invoice_number, 'total_refund', v_refund, 'item_count', v_count,
    'settlement_type', p_settlement_type, 'refund_payment_method', p_refund_payment_method);
END;
$function$;
REVOKE ALL ON FUNCTION public.process_customer_return(UUID, UUID, UUID, UUID, TEXT, JSONB, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_customer_return(UUID, UUID, UUID, UUID, TEXT, JSONB, TEXT, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.void_sale_transaction(
  p_tenant_id UUID, p_transaction_id UUID, p_user_id UUID, p_reason TEXT
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_tx public.transactions%ROWTYPE;
  v_item RECORD;
  v_return_id UUID;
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

CREATE OR REPLACE FUNCTION public.platform_admin_sales_analytics(
  p_from TIMESTAMPTZ DEFAULT NULL,
  p_to TIMESTAMPTZ DEFAULT NULL
) RETURNS JSONB
LANGUAGE SQL
SECURITY DEFINER
SET search_path = ''
AS $function$
  WITH tenant_sales AS (
    SELECT t.id AS tenant_id, t.business_name,
      COALESCE(tx.omzet, 0)::NUMERIC(14,2) AS gross_omzet,
      COALESCE(tx.cogs, 0)::NUMERIC(14,2) AS gross_cogs,
      COALESCE(exp.operating_expenses, 0)::NUMERIC(14,2) AS operating_expenses,
      COALESCE(tx.transaction_count, 0)::BIGINT AS transaction_count
    FROM public.tenants AS t
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(active_tx.total_amount), 0) AS omzet,
        COALESCE(SUM(items.cogs), 0) AS cogs,
        COUNT(active_tx.id)::BIGINT AS transaction_count
      FROM public.transactions AS active_tx
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(ti.cost_price_snapshot * ti.qty), 0) AS cogs
        FROM public.transaction_items AS ti
        WHERE ti.transaction_id = active_tx.id
      ) AS items ON TRUE
      WHERE active_tx.tenant_id = t.id
        AND active_tx.voided_at IS NULL
        AND (p_from IS NULL OR active_tx.created_at >= p_from)
        AND (p_to IS NULL OR active_tx.created_at <= p_to)
    ) AS tx ON TRUE
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(oe.amount), 0) AS operating_expenses
      FROM public.operating_expenses AS oe
      WHERE oe.tenant_id = t.id
        AND (p_from IS NULL OR oe.expense_date >= (p_from AT TIME ZONE 'Asia/Jakarta')::date)
        AND (p_to IS NULL OR oe.expense_date <= (p_to AT TIME ZONE 'Asia/Jakarta')::date)
    ) AS exp ON TRUE
  ),
  tenant_returns AS (
    SELECT cr.tenant_id,
      COALESCE(SUM(cri.refund_subtotal), 0)::NUMERIC(14,2) AS returned_omzet,
      COALESCE(SUM(cri.cost_price_snapshot * cri.qty), 0)::NUMERIC(14,2) AS returned_cogs
    FROM public.customer_returns AS cr
    JOIN public.customer_return_items AS cri ON cri.return_id = cr.id
    WHERE (p_from IS NULL OR cr.created_at >= p_from)
      AND (p_to IS NULL OR cr.created_at <= p_to)
    GROUP BY cr.tenant_id
  ),
  net_sales AS (
    SELECT ts.tenant_id, ts.business_name,
      (ts.gross_omzet - COALESCE(tr.returned_omzet, 0))::NUMERIC(14,2) AS omzet,
      (ts.gross_cogs - COALESCE(tr.returned_cogs, 0))::NUMERIC(14,2) AS cogs,
      ts.operating_expenses,
      ts.transaction_count
    FROM tenant_sales AS ts
    LEFT JOIN tenant_returns AS tr ON tr.tenant_id = ts.tenant_id
  ),
  profit AS (
    SELECT tenant_id, business_name, omzet, cogs,
      (omzet - cogs)::NUMERIC(14,2) AS gross_profit,
      operating_expenses,
      ((omzet - cogs) - operating_expenses)::NUMERIC(14,2) AS operating_profit,
      transaction_count
    FROM net_sales
  )
  SELECT pg_catalog.jsonb_build_object(
    'total_omzet', COALESCE(SUM(omzet), 0),
    'total_cogs', COALESCE(SUM(cogs), 0),
    'total_gross_profit', COALESCE(SUM(gross_profit), 0),
    'total_expenses', COALESCE(SUM(operating_expenses), 0),
    'total_operating_profit', COALESCE(SUM(operating_profit), 0),
    'transaction_count', COALESCE(SUM(transaction_count), 0),
    'active_selling_tenants', COUNT(*) FILTER (WHERE transaction_count > 0),
    'tenant_count', COUNT(*),
    'by_tenant', COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'tenant_id', tenant_id, 'business_name', business_name,
      'omzet', omzet, 'cogs', cogs, 'gross_profit', gross_profit,
      'operating_expenses', operating_expenses, 'operating_profit', operating_profit,
      'transaction_count', transaction_count
    ) ORDER BY operating_profit DESC), '[]'::jsonb)
  )
  FROM profit;
$function$;
REVOKE ALL ON FUNCTION public.platform_admin_sales_analytics(TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_admin_sales_analytics(TIMESTAMPTZ, TIMESTAMPTZ) TO service_role;
