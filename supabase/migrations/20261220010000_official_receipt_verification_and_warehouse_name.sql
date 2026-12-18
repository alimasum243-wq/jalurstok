-- Official receipt verification and consistent default warehouse naming.
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS verification_token UUID NOT NULL DEFAULT gen_random_uuid();

CREATE UNIQUE INDEX IF NOT EXISTS transactions_verification_token_uidx
  ON public.transactions (verification_token);

-- The public API calls this narrow SECURITY DEFINER function using service_role.
-- Never return tenant identifiers, buyer PII, product costs, user IDs, or line details.
CREATE OR REPLACE FUNCTION public.verify_transaction_receipt(p_token UUID)
RETURNS JSONB
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT pg_catalog.jsonb_build_object(
    'business_name', tenant.business_name,
    'invoice_number', tx.invoice_number,
    'created_at', tx.created_at,
    'total_amount', tx.total_amount,
    'payment_label', CASE
      WHEN tx.payment_method = 'CASH' THEN 'Tunai'
      ELSE 'Non-Tunai'
    END,
    'status', CASE WHEN tx.voided_at IS NULL THEN 'LUNAS' ELSE 'DIBATALKAN' END,
    'item_count', (
      SELECT COALESCE(pg_catalog.sum(item.qty), 0)::INTEGER
      FROM public.transaction_items AS item
      WHERE item.transaction_id = tx.id
    )
  )
  FROM public.transactions AS tx
  JOIN public.tenants AS tenant ON tenant.id = tx.tenant_id
  WHERE tx.verification_token = p_token
  LIMIT 1;
$function$;

REVOKE ALL ON FUNCTION public.verify_transaction_receipt(UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_transaction_receipt(UUID)
  TO service_role;

-- Keep registration's established onboarding behavior while changing only
-- the initial warehouse display name.
CREATE OR REPLACE FUNCTION public.register_tenant(
  p_auth_user_id UUID, p_company_name TEXT, p_full_name TEXT, p_email TEXT
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_tenant_id UUID;
  v_warehouse_id UUID;
  v_auth_email TEXT;
BEGIN
  IF p_auth_user_id IS NULL
    OR p_company_name IS NULL OR pg_catalog.length(pg_catalog.btrim(p_company_name)) < 2 OR pg_catalog.length(p_company_name) > 120
    OR p_full_name IS NULL OR pg_catalog.length(pg_catalog.btrim(p_full_name)) < 2 OR pg_catalog.length(p_full_name) > 120
    OR p_email IS NULL OR pg_catalog.length(p_email) > 254
  THEN
    RAISE EXCEPTION 'Data registrasi tidak valid.';
  END IF;

  SELECT u.email INTO v_auth_email FROM auth.users AS u WHERE u.id = p_auth_user_id;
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
  VALUES (p_auth_user_id, v_tenant_id, v_warehouse_id, pg_catalog.btrim(p_full_name), pg_catalog.lower(pg_catalog.btrim(p_email)), 'OWNER');

  INSERT INTO public.tenant_subscriptions (tenant_id, plan_id, status, billing_cycle, current_period_end)
  VALUES (v_tenant_id, 'SALES_PRO', 'TRIALING', 'MONTHLY', pg_catalog.now() + interval '14 days');

  RETURN pg_catalog.jsonb_build_object('tenant_id', v_tenant_id, 'warehouse_id', v_warehouse_id);
END;
$function$;

UPDATE public.locations
SET name = 'Gudang Utama'
WHERE name = 'Gudang Pusat'
  AND type = 'WAREHOUSE';
