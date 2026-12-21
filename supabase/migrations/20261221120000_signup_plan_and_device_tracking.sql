-- Backward-compatible plan-aware registration and compact owner activity metadata.
CREATE OR REPLACE FUNCTION public.register_tenant_v2(
  p_auth_user_id UUID,
  p_company_name TEXT,
  p_full_name TEXT,
  p_email TEXT,
  p_plan_id TEXT DEFAULT 'SALES_PRO'
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_tenant_id UUID;
  v_warehouse_id UUID;
  v_auth_email TEXT;
BEGIN
  IF p_plan_id IS NULL OR p_plan_id NOT IN ('STARTER', 'SALES_PRO', 'WHOLESALE') THEN
    RAISE EXCEPTION 'Paket tidak valid.';
  END IF;

  IF p_auth_user_id IS NULL
    OR p_company_name IS NULL OR pg_catalog.length(pg_catalog.btrim(p_company_name)) < 2 OR pg_catalog.length(p_company_name) > 120
    OR p_full_name IS NULL OR pg_catalog.length(pg_catalog.btrim(p_full_name)) < 2 OR pg_catalog.length(p_full_name) > 120
    OR p_email IS NULL OR pg_catalog.length(p_email) > 254
  THEN
    RAISE EXCEPTION 'Data registrasi tidak valid.';
  END IF;

  SELECT u.email INTO v_auth_email
  FROM auth.users AS u
  WHERE u.id = p_auth_user_id;

  IF v_auth_email IS NULL OR pg_catalog.lower(v_auth_email) <> pg_catalog.lower(p_email) THEN
    RAISE EXCEPTION 'Identitas akun registrasi tidak valid.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.users AS u WHERE u.id = p_auth_user_id) THEN
    RAISE EXCEPTION 'Akun sudah terdaftar.';
  END IF;

  INSERT INTO public.tenants (business_name)
  VALUES (pg_catalog.btrim(p_company_name))
  RETURNING id INTO v_tenant_id;

  INSERT INTO public.locations (tenant_id, name, type)
  VALUES (v_tenant_id, 'Gudang Utama', 'WAREHOUSE')
  RETURNING id INTO v_warehouse_id;

  INSERT INTO public.users (id, tenant_id, assigned_location_id, name, email, role)
  VALUES (
    p_auth_user_id,
    v_tenant_id,
    v_warehouse_id,
    pg_catalog.btrim(p_full_name),
    pg_catalog.lower(pg_catalog.btrim(p_email)),
    'OWNER'
  );

  INSERT INTO public.tenant_subscriptions (
    tenant_id, plan_id, status, billing_cycle, current_period_end
  )
  VALUES (
    v_tenant_id, p_plan_id, 'TRIALING', 'MONTHLY', pg_catalog.now() + interval '14 days'
  );

  RETURN pg_catalog.jsonb_build_object(
    'tenant_id', v_tenant_id,
    'warehouse_id', v_warehouse_id,
    'plan_id', p_plan_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.register_tenant_v2(UUID, TEXT, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_tenant_v2(UUID, TEXT, TEXT, TEXT, TEXT)
  TO service_role;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS last_device_type TEXT
    CHECK (last_device_type IN ('HP', 'TABLET', 'PC'));

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMPTZ;
