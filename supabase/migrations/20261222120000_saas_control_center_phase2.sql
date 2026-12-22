-- SaaS Control Center Phase 2: billing, announcements, and platform settings.
CREATE TABLE IF NOT EXISTS public.platform_billing_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  plan_id text NOT NULL REFERENCES public.subscription_plans(id),
  billing_cycle text NOT NULL CHECK (billing_cycle IN ('MONTHLY','YEARLY')),
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),
  status text NOT NULL DEFAULT 'UNPAID' CHECK (status IN ('UNPAID','PAID','VOID')),
  payment_method text CHECK (payment_method IS NULL OR payment_method IN ('TRANSFER','QRIS','CASH','OTHER')),
  reference_note text,
  period_start timestamptz,
  period_end timestamptz,
  paid_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_billing_period_check CHECK (period_start IS NULL OR period_end IS NULL OR period_start <= period_end)
);
CREATE INDEX IF NOT EXISTS platform_billing_records_tenant_created_idx ON public.platform_billing_records (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS platform_billing_records_status_created_idx ON public.platform_billing_records (status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.platform_announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 160),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 10000),
  severity text NOT NULL DEFAULT 'INFO' CHECK (severity IN ('INFO','WARNING','MAINTENANCE')),
  is_active boolean NOT NULL DEFAULT true,
  starts_at timestamptz,
  ends_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_announcements_period_check CHECK (starts_at IS NULL OR ends_at IS NULL OR starts_at <= ends_at)
);
CREATE INDEX IF NOT EXISTS platform_announcements_active_created_idx ON public.platform_announcements (is_active, created_at DESC);

CREATE TABLE IF NOT EXISTS public.platform_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_name text NOT NULL DEFAULT 'JalurStok',
  support_whatsapp text,
  default_trial_days integer NOT NULL DEFAULT 14 CHECK (default_trial_days BETWEEN 1 AND 90),
  maintenance_notice text,
  allow_public_signup boolean NOT NULL DEFAULT true,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS platform_settings_singleton_uidx ON public.platform_settings ((true));
INSERT INTO public.platform_settings (brand_name, default_trial_days, allow_public_signup)
SELECT 'JalurStok', 14, true
WHERE NOT EXISTS (SELECT 1 FROM public.platform_settings);

ALTER TABLE public.platform_billing_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.platform_billing_records FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.platform_announcements FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.platform_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.platform_billing_records TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.platform_announcements TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.platform_settings TO service_role;
