CREATE OR REPLACE FUNCTION public.platform_admin_sales_analytics(
  p_from TIMESTAMPTZ DEFAULT NULL,
  p_to TIMESTAMPTZ DEFAULT NULL
) RETURNS JSONB
LANGUAGE SQL
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH tenant_sales AS (
    SELECT t.id AS tenant_id, t.business_name,
      COALESCE(tx.omzet, 0)::NUMERIC(14,2) AS omzet,
      COALESCE(tx.cogs, 0)::NUMERIC(14,2) AS cogs,
      COALESCE(tx.gross_profit, 0)::NUMERIC(14,2) AS gross_profit,
      COALESCE(exp.operating_expenses, 0)::NUMERIC(14,2) AS operating_expenses,
      (COALESCE(tx.gross_profit, 0) - COALESCE(exp.operating_expenses, 0))::NUMERIC(14,2) AS operating_profit,
      COALESCE(tx.transaction_count, 0)::BIGINT AS transaction_count
    FROM public.tenants AS t
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(active_tx.total_amount), 0) AS omzet,
        COALESCE(SUM(items.cogs), 0) AS cogs,
        COALESCE(SUM(active_tx.total_amount), 0) - COALESCE(SUM(items.cogs), 0) AS gross_profit,
        COUNT(active_tx.id)::BIGINT AS transaction_count
      FROM public.transactions AS active_tx
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(ti.cost_price_snapshot * ti.qty), 0) AS cogs
        FROM public.transaction_items AS ti
        WHERE ti.transaction_id = active_tx.id AND ti.tenant_id = active_tx.tenant_id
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
  FROM tenant_sales;
$$;

REVOKE ALL ON FUNCTION public.platform_admin_sales_analytics(TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_admin_sales_analytics(TIMESTAMPTZ, TIMESTAMPTZ) TO service_role;
