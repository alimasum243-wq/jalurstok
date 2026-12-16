CREATE TABLE IF NOT EXISTS public.support_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  title VARCHAR(160) NOT NULL,
  description TEXT NOT NULL,
  page_path VARCHAR(500),
  app_version VARCHAR(40),
  error_code VARCHAR(100),
  screenshot_url TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'NEW'
    CHECK (status IN ('NEW', 'IN_PROGRESS', 'FIXED', 'CLOSED')),
  admin_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS support_reports_status_created_idx
  ON public.support_reports (status, created_at DESC);
CREATE INDEX IF NOT EXISTS support_reports_tenant_created_idx
  ON public.support_reports (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.system_error_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES public.tenants(id) ON DELETE SET NULL,
  user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  request_path VARCHAR(500) NOT NULL,
  request_method VARCHAR(12) NOT NULL,
  error_code VARCHAR(100),
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS system_error_events_created_idx
  ON public.system_error_events (created_at DESC);
CREATE INDEX IF NOT EXISTS system_error_events_tenant_created_idx
  ON public.system_error_events (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.platform_admin_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_admin_id UUID REFERENCES public.platform_admins(id) ON DELETE SET NULL,
  action VARCHAR(100) NOT NULL,
  target_tenant_id UUID REFERENCES public.tenants(id) ON DELETE SET NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_admin_audit_logs_created_idx
  ON public.platform_admin_audit_logs (created_at DESC);

ALTER TABLE public.support_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_error_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_admin_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.support_reports FROM anon, authenticated;
REVOKE ALL ON public.system_error_events FROM anon, authenticated;
REVOKE ALL ON public.platform_admin_audit_logs FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.support_reports TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.system_error_events TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.platform_admin_audit_logs TO service_role;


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
