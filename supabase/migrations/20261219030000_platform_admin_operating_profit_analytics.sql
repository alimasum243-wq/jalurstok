-- Platform analytics: operating profit, aligned with the owner dashboard formula.
CREATE OR REPLACE FUNCTION public.platform_admin_sales_analytics(
  p_from TIMESTAMPTZ DEFAULT NULL,
  p_to TIMESTAMPTZ DEFAULT NULL
) RETURNS JSONB
LANGUAGE SQL
SECURITY DEFINER
SET search_path = ''
AS $function$
  WITH tenant_sales AS (
    SELECT
      t.id AS tenant_id,
      t.business_name,
      COALESCE(SUM(tx.total_amount), 0)::NUMERIC(14,2) AS omzet,
      COUNT(tx.id)::BIGINT AS transaction_count
    FROM public.tenants AS t
    LEFT JOIN public.transactions AS tx
      ON tx.tenant_id = t.id
      AND tx.voided_at IS NULL
      AND (p_from IS NULL OR tx.created_at >= p_from)
      AND (p_to IS NULL OR tx.created_at <= p_to)
    GROUP BY t.id, t.business_name
  ),
  tenant_cogs AS (
    SELECT
      tx.tenant_id,
      COALESCE(SUM(ti.cost_price_snapshot * ti.qty), 0)::NUMERIC(14,2) AS cogs
    FROM public.transactions AS tx
    JOIN public.transaction_items AS ti ON ti.transaction_id = tx.id
    WHERE tx.voided_at IS NULL
      AND (p_from IS NULL OR tx.created_at >= p_from)
      AND (p_to IS NULL OR tx.created_at <= p_to)
    GROUP BY tx.tenant_id
  ),
  tenant_expenses AS (
    SELECT
      oe.tenant_id,
      COALESCE(SUM(oe.amount), 0)::NUMERIC(14,2) AS operating_expenses
    FROM public.operating_expenses AS oe
    WHERE (p_from IS NULL OR oe.expense_date >= (p_from AT TIME ZONE 'Asia/Jakarta')::DATE)
      AND (p_to IS NULL OR oe.expense_date <= (p_to AT TIME ZONE 'Asia/Jakarta')::DATE)
    GROUP BY oe.tenant_id
  ),
  totals AS (
    SELECT
      sales.tenant_id,
      sales.business_name,
      sales.omzet,
      COALESCE(cogs.cogs, 0)::NUMERIC(14,2) AS cogs,
      (sales.omzet - COALESCE(cogs.cogs, 0))::NUMERIC(14,2) AS gross_profit,
      COALESCE(expenses.operating_expenses, 0)::NUMERIC(14,2) AS operating_expenses,
      (sales.omzet - COALESCE(cogs.cogs, 0) - COALESCE(expenses.operating_expenses, 0))::NUMERIC(14,2) AS operating_profit,
      sales.transaction_count
    FROM tenant_sales AS sales
    LEFT JOIN tenant_cogs AS cogs ON cogs.tenant_id = sales.tenant_id
    LEFT JOIN tenant_expenses AS expenses ON expenses.tenant_id = sales.tenant_id
  )
  SELECT jsonb_build_object(
    'total_omzet', COALESCE(SUM(omzet), 0),
    'total_cogs', COALESCE(SUM(cogs), 0),
    'total_gross_profit', COALESCE(SUM(gross_profit), 0),
    'total_expenses', COALESCE(SUM(operating_expenses), 0),
    'total_operating_profit', COALESCE(SUM(operating_profit), 0),
    'transaction_count', COALESCE(SUM(transaction_count), 0),
    'active_selling_tenants', COUNT(*) FILTER (WHERE transaction_count > 0),
    'tenant_count', COUNT(*),
    'by_tenant', COALESCE(
      jsonb_agg(jsonb_build_object(
        'tenant_id', tenant_id,
        'business_name', business_name,
        'omzet', omzet,
        'cogs', cogs,
        'gross_profit', gross_profit,
        'operating_expenses', operating_expenses,
        'operating_profit', operating_profit,
        'transaction_count', transaction_count
      ) ORDER BY operating_profit DESC),
      '[]'::jsonb
    )
  )
  FROM totals;
$function$;

REVOKE ALL ON FUNCTION public.platform_admin_sales_analytics(TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_admin_sales_analytics(TIMESTAMPTZ, TIMESTAMPTZ) TO service_role;
