-- Keep the owner dashboard payment breakdown and best-seller ranking net of returns.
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
  SELECT
    COALESCE(SUM(items.refund_revenue), 0)::NUMERIC(14,2) AS revenue,
    COALESCE(SUM(items.refund_cogs), 0)::NUMERIC(14,2) AS cogs,
    COALESCE(SUM(items.refund_revenue) FILTER (WHERE cr.settlement_type = 'CASH_REFUND'), 0)::NUMERIC(14,2) AS payment_cash_refund,
    COALESCE(SUM(items.refund_revenue) FILTER (WHERE cr.settlement_type = 'NON_CASH_REFUND'), 0)::NUMERIC(14,2) AS payment_non_cash_refund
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
    GREATEST(0, COALESCE(SUM(tx.total_amount) FILTER (WHERE tx.payment_method = 'CASH'), 0)::NUMERIC(14,2)
      - (SELECT payment_cash_refund FROM returns_current)) AS payment_cash,
    GREATEST(0, COALESCE(SUM(tx.total_amount) FILTER (WHERE tx.payment_method IN ('TRANSFER', 'QRIS')), 0)::NUMERIC(14,2)
      - (SELECT payment_non_cash_refund FROM returns_current)) AS payment_non_cash,
    COALESCE(SUM(tx.total_amount) FILTER (WHERE tx.payment_method = 'CREDIT'), 0)::NUMERIC(14,2) AS payment_credit,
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
  SELECT series.day_value::DATE AS day
  FROM pg_catalog.generate_series(
    ((p_today_start AT TIME ZONE 'Asia/Jakarta')::DATE - 6)::TIMESTAMP,
    ((p_today_start AT TIME ZONE 'Asia/Jakarta')::DATE)::TIMESTAMP,
    INTERVAL '1 day'
  ) AS series(day_value)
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
      SUM(GREATEST(0, ti.qty - COALESCE(returned.qty_returned, 0)))::BIGINT AS qty_sold,
      SUM(GREATEST(0, ti.subtotal - COALESCE(returned.refund_subtotal, 0)))::NUMERIC(14,2) AS total_sales
    FROM public.transaction_items AS ti
    JOIN public.transactions AS tx ON tx.id = ti.transaction_id
    LEFT JOIN public.products AS p ON p.id = ti.product_id AND p.tenant_id = p_tenant_id
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(cri.qty), 0) AS qty_returned,
        COALESCE(SUM(cri.refund_subtotal), 0) AS refund_subtotal
      FROM public.customer_return_items AS cri
      JOIN public.customer_returns AS cr ON cr.id = cri.return_id
      WHERE cri.transaction_item_id = ti.id AND cr.tenant_id = p_tenant_id
        AND cr.created_at >= p_start AND cr.created_at <= p_end
    ) AS returned ON TRUE
    WHERE tx.tenant_id = p_tenant_id AND tx.voided_at IS NULL
      AND tx.created_at >= p_start AND tx.created_at <= p_end
    GROUP BY ti.product_id, p.name
    HAVING SUM(GREATEST(0, ti.qty - COALESCE(returned.qty_returned, 0))) > 0
    ORDER BY SUM(GREATEST(0, ti.qty - COALESCE(returned.qty_returned, 0))) DESC,
      SUM(GREATEST(0, ti.subtotal - COALESCE(returned.refund_subtotal, 0))) DESC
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
  'payment_credit', current_metrics.payment_credit,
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


-- Additive eligible-note search. Keep v1 intact for backward compatibility.
CREATE OR REPLACE FUNCTION public.list_eligible_receivable_transactions_v2(
  p_tenant_id uuid,
  p_search text DEFAULT NULL,
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (id uuid, invoice_number text, total_amount numeric, created_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT t.id, t.invoice_number, t.total_amount, t.created_at
  FROM public.transactions AS t
  WHERE t.tenant_id = p_tenant_id
    AND t.voided_at IS NULL
    AND t.payment_method = 'CREDIT'
    AND NOT EXISTS (
      SELECT 1 FROM public.customer_receivables AS r
      WHERE r.tenant_id = p_tenant_id
        AND r.transaction_id = t.id
        AND r.status <> 'VOID'
    )
    AND (NULLIF(pg_catalog.btrim(p_search), '') IS NULL
      OR t.invoice_number ILIKE '%' || pg_catalog.btrim(p_search) || '%')
  ORDER BY t.created_at DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200)
  OFFSET GREATEST(COALESCE(p_offset, 0), 0);
$function$;
REVOKE ALL ON FUNCTION public.list_eligible_receivable_transactions_v2(uuid,text,integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_eligible_receivable_transactions_v2(uuid,text,integer,integer) TO service_role;

-- Operational cash flow is a simplified cash movement view, not double-entry accounting.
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
        WHERE cr.tenant_id = p_tenant_id
          AND cr.created_at >= p_start AND cr.created_at <= p_end
          AND cr.settlement_type IN ('CASH_REFUND','NON_CASH_REFUND')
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
