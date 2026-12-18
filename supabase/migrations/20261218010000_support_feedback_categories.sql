ALTER TABLE public.support_reports
  ADD COLUMN IF NOT EXISTS category VARCHAR(32) NOT NULL DEFAULT 'ISSUE';

ALTER TABLE public.support_reports
  DROP CONSTRAINT IF EXISTS support_reports_category_check;

ALTER TABLE public.support_reports
  ADD CONSTRAINT support_reports_category_check
  CHECK (category IN ('SUGGESTION', 'ISSUE', 'UI_UX', 'OTHER'));

CREATE INDEX IF NOT EXISTS support_reports_category_status_created_idx
  ON public.support_reports (category, status, created_at DESC);

CREATE OR REPLACE FUNCTION public.platform_admin_sales_analytics(
  p_from TIMESTAMPTZ DEFAULT NULL,
  p_to TIMESTAMPTZ DEFAULT NULL
) RETURNS JSONB
LANGUAGE SQL
SECURITY DEFINER
SET search_path = public
AS $$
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
  )
  SELECT jsonb_build_object(
    'total_omzet', COALESCE(SUM(omzet), 0),
    'transaction_count', COALESCE(SUM(transaction_count), 0),
    'active_selling_tenants', COUNT(*) FILTER (WHERE transaction_count > 0),
    'tenant_count', COUNT(*),
    'by_tenant', COALESCE(
      jsonb_agg(jsonb_build_object(
        'tenant_id', tenant_id,
        'business_name', business_name,
        'omzet', omzet,
        'transaction_count', transaction_count
      ) ORDER BY omzet DESC),
      '[]'::jsonb
    )
  )
  FROM tenant_sales;
$$;

REVOKE ALL ON FUNCTION public.platform_admin_sales_analytics(TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_admin_sales_analytics(TIMESTAMPTZ, TIMESTAMPTZ) TO service_role;
