-- Atomic checkout and tenant-scoped owner dashboard aggregation.
-- This migration is additive; it does not replace the legacy process_sale_transaction signature.

CREATE OR REPLACE FUNCTION public.process_sale_checkout_v2(
  p_tenant_id UUID,
  p_location_id UUID,
  p_user_id UUID,
  p_customer_name TEXT,
  p_customer_phone TEXT,
  p_payment_method TEXT,
  p_offline_sync_id TEXT,
  p_items JSONB,
  p_is_offline_sync BOOLEAN,
  p_cash_received NUMERIC(14,2) DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_invoice_number TEXT;
  v_result JSONB;
  v_transaction_id UUID;
  v_total NUMERIC(14,2);
  v_verification_token UUID;
  v_cash_received NUMERIC(14,2);
  v_change_amount NUMERIC(14,2);
BEGIN
  IF p_tenant_id IS NULL OR p_location_id IS NULL OR p_user_id IS NULL
     OR p_payment_method NOT IN ('CASH', 'TRANSFER', 'QRIS')
     OR (p_cash_received IS NOT NULL AND (p_cash_received < 0 OR p_cash_received > 999999999999.99))
     OR (p_payment_method <> 'CASH' AND p_cash_received IS NOT NULL) THEN
    RAISE EXCEPTION 'Data checkout tidak valid.';
  END IF;

  -- Match the legacy idempotency lock before allocating a new invoice number.
  IF p_offline_sync_id IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(p_tenant_id::TEXT || ':' || p_offline_sync_id, 0)
    );
    SELECT t.id, t.invoice_number, t.total_amount, t.cash_received, t.change_amount, t.verification_token
      INTO v_transaction_id, v_invoice_number, v_total, v_cash_received, v_change_amount, v_verification_token
    FROM public.transactions AS t
    WHERE t.tenant_id = p_tenant_id AND t.offline_sync_id = p_offline_sync_id;
    IF FOUND THEN
      RETURN pg_catalog.jsonb_build_object(
        'transaction_id', v_transaction_id,
        'invoice_number', v_invoice_number,
        'total_amount', v_total,
        'cash_received', v_cash_received,
        'change_amount', v_change_amount,
        'verification_token', v_verification_token,
        'duplicate', TRUE
      );
    END IF;
  END IF;

  v_invoice_number := public.next_tenant_invoice_number(p_tenant_id);
  v_result := public.process_sale_transaction(
    p_tenant_id, p_location_id, p_user_id, v_invoice_number,
    p_customer_name, p_customer_phone, p_payment_method,
    p_offline_sync_id, p_items, COALESCE(p_is_offline_sync, FALSE)
  );
  v_transaction_id := NULLIF(v_result->>'transaction_id', '')::UUID;
  v_total := NULLIF(v_result->>'total_amount', '')::NUMERIC(14,2);
  IF v_transaction_id IS NULL OR v_total IS NULL THEN
    RAISE EXCEPTION 'Checkout tidak menghasilkan transaksi yang valid.';
  END IF;
  IF p_payment_method = 'CASH' AND p_cash_received IS NOT NULL AND p_cash_received < v_total THEN
    RAISE EXCEPTION 'Uang diterima tidak boleh kurang dari total transaksi.';
  END IF;

  UPDATE public.transactions AS t
  SET cash_received = CASE WHEN p_payment_method = 'CASH' THEN p_cash_received ELSE NULL END,
      change_amount = CASE
        WHEN p_payment_method = 'CASH' AND p_cash_received IS NOT NULL
          THEN pg_catalog.greatest(0, p_cash_received - v_total)
        ELSE NULL
      END
  WHERE t.id = v_transaction_id AND t.tenant_id = p_tenant_id
  RETURNING t.verification_token, t.cash_received, t.change_amount
    INTO v_verification_token, v_cash_received, v_change_amount;

  IF NOT FOUND OR v_verification_token IS NULL THEN
    RAISE EXCEPTION 'Token verifikasi nota gagal dibuat.';
  END IF;

  RETURN v_result || pg_catalog.jsonb_build_object(
    'invoice_number', v_invoice_number,
    'cash_received', v_cash_received,
    'change_amount', v_change_amount,
    'verification_token', v_verification_token
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.process_sale_checkout_v2(UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, JSONB, BOOLEAN, NUMERIC)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_sale_checkout_v2(UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, JSONB, BOOLEAN, NUMERIC)
  TO service_role;

-- Composite/partial indexes used by the aggregate RPC and its seven-day trend.
CREATE INDEX IF NOT EXISTS transactions_tenant_active_created_idx
  ON public.transactions (tenant_id, created_at DESC) WHERE voided_at IS NULL;
CREATE INDEX IF NOT EXISTS customer_returns_tenant_created_rollup_idx
  ON public.customer_returns (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS operating_expenses_tenant_expense_date_rollup_idx
  ON public.operating_expenses (tenant_id, expense_date DESC);
CREATE INDEX IF NOT EXISTS transaction_items_transaction_product_rollup_idx
  ON public.transaction_items (transaction_id, product_id);
CREATE INDEX IF NOT EXISTS customer_return_items_return_rollup_idx
  ON public.customer_return_items (return_id);

CREATE OR REPLACE FUNCTION public.owner_dashboard_summary_v1(
  p_tenant_id UUID,
  p_start TIMESTAMPTZ,
  p_end TIMESTAMPTZ,
  p_previous_start TIMESTAMPTZ,
  p_previous_end TIMESTAMPTZ,
  p_today_start TIMESTAMPTZ,
  p_today_end TIMESTAMPTZ,
  p_compare_period BOOLEAN DEFAULT FALSE
) RETURNS JSONB
LANGUAGE SQL
SECURITY DEFINER
SET search_path = ''
AS $function$
WITH
tx_current AS (
  SELECT tx.id, tx.total_amount, tx.payment_method, tx.created_at,
    COALESCE(items.cogs, 0)::NUMERIC(14,2) AS cogs
  FROM public.transactions AS tx
  LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(ti.cost_price_snapshot * ti.qty), 0) AS cogs
    FROM public.transaction_items AS ti WHERE ti.transaction_id = tx.id
  ) AS items ON TRUE
  WHERE tx.tenant_id = p_tenant_id AND tx.voided_at IS NULL
    AND tx.created_at >= p_start AND tx.created_at <= p_end
),
returns_current AS (
  SELECT COALESCE(SUM(items.refund_revenue), 0)::NUMERIC(14,2) AS revenue,
    COALESCE(SUM(items.refund_cogs), 0)::NUMERIC(14,2) AS cogs
  FROM public.customer_returns AS cr
  LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(cri.refund_subtotal), 0) AS refund_revenue,
      COALESCE(SUM(cri.cost_price_snapshot * cri.qty), 0) AS refund_cogs
    FROM public.customer_return_items AS cri WHERE cri.return_id = cr.id
  ) AS items ON TRUE
  WHERE cr.tenant_id = p_tenant_id AND cr.created_at >= p_start AND cr.created_at <= p_end
),
expense_current AS (
  SELECT COALESCE(SUM(oe.amount), 0)::NUMERIC(14,2) AS amount,
    COUNT(*)::BIGINT AS row_count
  FROM public.operating_expenses AS oe
  WHERE oe.tenant_id = p_tenant_id
    AND oe.expense_date >= (p_start AT TIME ZONE 'Asia/Jakarta')::DATE
    AND oe.expense_date <= (p_end AT TIME ZONE 'Asia/Jakarta')::DATE
),
tx_previous AS (
  SELECT tx.id, tx.total_amount,
    COALESCE(items.cogs, 0)::NUMERIC(14,2) AS cogs
  FROM public.transactions AS tx
  LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(ti.cost_price_snapshot * ti.qty), 0) AS cogs
    FROM public.transaction_items AS ti WHERE ti.transaction_id = tx.id
  ) AS items ON TRUE
  WHERE p_compare_period AND tx.tenant_id = p_tenant_id AND tx.voided_at IS NULL
    AND tx.created_at >= p_previous_start AND tx.created_at <= p_previous_end
),
returns_previous AS (
  SELECT COALESCE(SUM(items.refund_revenue), 0)::NUMERIC(14,2) AS revenue,
    COALESCE(SUM(items.refund_cogs), 0)::NUMERIC(14,2) AS cogs
  FROM public.customer_returns AS cr
  LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(cri.refund_subtotal), 0) AS refund_revenue,
      COALESCE(SUM(cri.cost_price_snapshot * cri.qty), 0) AS refund_cogs
    FROM public.customer_return_items AS cri WHERE cri.return_id = cr.id
  ) AS items ON TRUE
  WHERE p_compare_period AND cr.tenant_id = p_tenant_id
    AND cr.created_at >= p_previous_start AND cr.created_at <= p_previous_end
),
expense_previous AS (
  SELECT COALESCE(SUM(oe.amount), 0)::NUMERIC(14,2) AS amount
  FROM public.operating_expenses AS oe
  WHERE p_compare_period AND oe.tenant_id = p_tenant_id
    AND oe.expense_date >= (p_previous_start AT TIME ZONE 'Asia/Jakarta')::DATE
    AND oe.expense_date <= (p_previous_end AT TIME ZONE 'Asia/Jakarta')::DATE
),
current_metrics AS (
  SELECT
    COALESCE(SUM(tx.total_amount), 0)::NUMERIC(14,2) - (SELECT revenue FROM returns_current) AS revenue,
    COALESCE(SUM(tx.cogs), 0)::NUMERIC(14,2) - (SELECT cogs FROM returns_current) AS cogs,
    COALESCE(SUM(tx.total_amount) FILTER (WHERE tx.payment_method = 'CASH'), 0)::NUMERIC(14,2) AS payment_cash,
    COALESCE(SUM(tx.total_amount) FILTER (WHERE tx.payment_method IN ('TRANSFER', 'QRIS')), 0)::NUMERIC(14,2) AS payment_non_cash,
    COUNT(tx.id)::BIGINT AS transaction_count
  FROM tx_current AS tx
),
previous_metrics AS (
  SELECT
    COALESCE(SUM(tx.total_amount), 0)::NUMERIC(14,2) - (SELECT revenue FROM returns_previous) AS revenue,
    COALESCE(SUM(tx.cogs), 0)::NUMERIC(14,2) - (SELECT cogs FROM returns_previous) AS cogs
  FROM tx_previous AS tx
),
trend_days AS (
  SELECT day_value::DATE AS day
  FROM pg_catalog.generate_series(
    ((p_today_start AT TIME ZONE 'Asia/Jakarta')::DATE - 6)::TIMESTAMP,
    ((p_today_start AT TIME ZONE 'Asia/Jakarta')::DATE)::TIMESTAMP,
    INTERVAL '1 day'
  ) AS day_value
),
trend_transactions AS (
  SELECT (tx.created_at AT TIME ZONE 'Asia/Jakarta')::DATE AS day,
    COALESCE(SUM(tx.total_amount), 0)::NUMERIC(14,2) AS revenue,
    COALESCE(SUM(items.cogs), 0)::NUMERIC(14,2) AS cogs
  FROM public.transactions AS tx
  LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(ti.cost_price_snapshot * ti.qty), 0) AS cogs
    FROM public.transaction_items AS ti WHERE ti.transaction_id = tx.id
  ) AS items ON TRUE
  WHERE tx.tenant_id = p_tenant_id AND tx.voided_at IS NULL
    AND tx.created_at >= (p_today_start - INTERVAL '6 days') AND tx.created_at < p_today_end
  GROUP BY (tx.created_at AT TIME ZONE 'Asia/Jakarta')::DATE
),
trend_returns AS (
  SELECT (cr.created_at AT TIME ZONE 'Asia/Jakarta')::DATE AS day,
    COALESCE(SUM(items.refund_revenue), 0)::NUMERIC(14,2) AS revenue,
    COALESCE(SUM(items.refund_cogs), 0)::NUMERIC(14,2) AS cogs
  FROM public.customer_returns AS cr
  LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(cri.refund_subtotal), 0) AS refund_revenue,
      COALESCE(SUM(cri.cost_price_snapshot * cri.qty), 0) AS refund_cogs
    FROM public.customer_return_items AS cri WHERE cri.return_id = cr.id
  ) AS items ON TRUE
  WHERE cr.tenant_id = p_tenant_id
    AND cr.created_at >= (p_today_start - INTERVAL '6 days') AND cr.created_at < p_today_end
  GROUP BY (cr.created_at AT TIME ZONE 'Asia/Jakarta')::DATE
),
daily_trend AS (
  SELECT COALESCE(
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'date', to_char(days.day, 'YYYY-MM-DD'),
      'revenue', COALESCE(tx.revenue, 0) - COALESCE(ret.revenue, 0),
      'gross_profit', (COALESCE(tx.revenue, 0) - COALESCE(ret.revenue, 0))
        - (COALESCE(tx.cogs, 0) - COALESCE(ret.cogs, 0))
    ) ORDER BY days.day), '[]'::JSONB
  ) AS value
  FROM trend_days AS days
  LEFT JOIN trend_transactions AS tx ON tx.day = days.day
  LEFT JOIN trend_returns AS ret ON ret.day = days.day
),
top_products AS (
  SELECT COALESCE(
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'product_id', ranked.product_id, 'name', ranked.name,
      'qty_sold', ranked.qty_sold, 'total_sales', ranked.total_sales
    ) ORDER BY ranked.qty_sold DESC, ranked.total_sales DESC), '[]'::JSONB
  ) AS value
  FROM (
    SELECT ti.product_id, COALESCE(p.name, 'Produk') AS name,
      SUM(ti.qty)::BIGINT AS qty_sold, SUM(ti.subtotal)::NUMERIC(14,2) AS total_sales
    FROM public.transaction_items AS ti
    JOIN public.transactions AS tx ON tx.id = ti.transaction_id
    LEFT JOIN public.products AS p ON p.id = ti.product_id AND p.tenant_id = p_tenant_id
    WHERE tx.tenant_id = p_tenant_id AND tx.voided_at IS NULL
      AND tx.created_at >= p_start AND tx.created_at <= p_end
    GROUP BY ti.product_id, p.name
    ORDER BY SUM(ti.qty) DESC, SUM(ti.subtotal) DESC
    LIMIT 3
  ) AS ranked
),
today_counts AS (
  SELECT
    (SELECT COUNT(*) FROM public.transactions AS tx WHERE tx.tenant_id = p_tenant_id
      AND tx.voided_at >= p_today_start AND tx.voided_at < p_today_end)::BIGINT AS voided_count,
    (SELECT COUNT(*) FROM public.tenant_audit_logs AS al WHERE al.tenant_id = p_tenant_id
      AND al.action = 'PRODUCT_UPDATED' AND al.created_at >= p_today_start AND al.created_at < p_today_end)::BIGINT AS price_changes_count
)
SELECT pg_catalog.jsonb_build_object(
  'revenue', current_metrics.revenue,
  'cogs', current_metrics.cogs,
  'gross_profit', current_metrics.revenue - current_metrics.cogs,
  'operating_expenses', expense_current.amount,
  'operating_profit', current_metrics.revenue - current_metrics.cogs - expense_current.amount,
  'operating_expense_count', expense_current.row_count,
  'transaction_count', current_metrics.transaction_count,
  'has_any_transactions', EXISTS (SELECT 1 FROM public.transactions AS tx WHERE tx.tenant_id = p_tenant_id),
  'has_any_products', EXISTS (SELECT 1 FROM public.products AS p WHERE p.tenant_id = p_tenant_id),
  'voided_today_count', today_counts.voided_count,
  'price_changes_today_count', today_counts.price_changes_count,
  'payment_cash', current_metrics.payment_cash,
  'payment_non_cash', current_metrics.payment_non_cash,
  'daily_trend', daily_trend.value,
  'top_products', top_products.value,
  'previous_revenue', CASE WHEN p_compare_period THEN previous_metrics.revenue ELSE NULL END,
  'previous_operating_profit', CASE WHEN p_compare_period
    THEN previous_metrics.revenue - previous_metrics.cogs - expense_previous.amount ELSE NULL END,
  'net_profit', NULL,
  'net_profit_available', FALSE,
  'period_start', p_start,
  'period_end', p_end
)
FROM current_metrics, expense_current, previous_metrics, expense_previous, daily_trend, top_products, today_counts;
$function$;

REVOKE ALL ON FUNCTION public.owner_dashboard_summary_v1(UUID, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_dashboard_summary_v1(UUID, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN)
  TO service_role;
