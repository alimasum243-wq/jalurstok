-- Tenant payment destinations and duplicate-safe POS-to-receivable links.
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS payment_accounts JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS payment_note TEXT;
DO $migration$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conname = 'tenants_payment_accounts_array_check' AND conrelid = 'public.tenants'::regclass) THEN
    ALTER TABLE public.tenants ADD CONSTRAINT tenants_payment_accounts_array_check
      CHECK (pg_catalog.jsonb_typeof(payment_accounts) = 'array' AND pg_catalog.jsonb_array_length(payment_accounts) <= 10) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conname = 'tenants_payment_note_len_check' AND conrelid = 'public.tenants'::regclass) THEN
    ALTER TABLE public.tenants ADD CONSTRAINT tenants_payment_note_len_check
      CHECK (payment_note IS NULL OR pg_catalog.char_length(payment_note) <= 500) NOT VALID;
  END IF;
END;
$migration$;
CREATE UNIQUE INDEX IF NOT EXISTS customer_receivables_tx_uidx
  ON public.customer_receivables(transaction_id)
  WHERE transaction_id IS NOT NULL AND status <> 'VOID';
CREATE UNIQUE INDEX IF NOT EXISTS supplier_payables_purchase_uidx
  ON public.supplier_payables(purchase_id)
  WHERE purchase_id IS NOT NULL AND status <> 'VOID';

CREATE OR REPLACE FUNCTION public.get_auth_context_v1(p_user_id UUID)
RETURNS JSONB
LANGUAGE SQL
SECURITY DEFINER
STABLE
SET search_path = ''
AS $function$
  SELECT pg_catalog.jsonb_build_object(
    'user', (
      SELECT pg_catalog.jsonb_build_object(
        'id', u.id, 'tenant_id', u.tenant_id, 'name', u.name, 'email', u.email,
        'role', u.role, 'assigned_location_id', u.assigned_location_id, 'is_active', u.is_active
      )
      FROM public.users AS u WHERE u.id = p_user_id
    ),
    'tenant', (
      SELECT pg_catalog.jsonb_build_object(
        'id', t.id, 'business_name', t.business_name, 'logo_url', t.logo_url,
        'phone', t.phone, 'address', t.address, 'is_suspended', t.is_suspended,
        'qris_image_url', pg_catalog.to_jsonb(t)->>'qris_image_url',
        'qris_payload', pg_catalog.to_jsonb(t)->>'qris_payload',
        'payment_accounts', COALESCE(pg_catalog.to_jsonb(t)->'payment_accounts', '[]'::jsonb),
        'payment_note', pg_catalog.to_jsonb(t)->>'payment_note'
      )
      FROM public.users AS u JOIN public.tenants AS t ON t.id = u.tenant_id
      WHERE u.id = p_user_id
    ),
    'subscription', (
      SELECT pg_catalog.jsonb_build_object(
        'status', s.status, 'created_at', s.created_at, 'current_period_end', s.current_period_end,
        'plan_id', s.plan_id,
        'extra_sales_slots', COALESCE(NULLIF(pg_catalog.to_jsonb(s)->>'extra_sales_slots','')::integer, 0),
        'plan', CASE WHEN p.id IS NULL THEN NULL ELSE pg_catalog.jsonb_build_object(
          'id', p.id, 'name', p.name, 'allow_stock_transfer', p.allow_stock_transfer,
          'max_staff', NULLIF(pg_catalog.to_jsonb(p)->>'max_staff','')::integer,
          'max_products', NULLIF(pg_catalog.to_jsonb(p)->>'max_products','')::integer,
          'max_warehouses', NULLIF(pg_catalog.to_jsonb(p)->>'max_warehouses','')::integer,
          'max_sales_or_stores', NULLIF(pg_catalog.to_jsonb(p)->>'max_sales_or_stores','')::integer
        ) END
      )
      FROM public.users AS u
      JOIN LATERAL (
        SELECT ts.status, ts.created_at, ts.current_period_end, ts.plan_id, ts.extra_sales_slots
        FROM public.tenant_subscriptions AS ts
        WHERE ts.tenant_id = u.tenant_id
        ORDER BY ts.created_at DESC LIMIT 1
      ) AS s ON TRUE
      LEFT JOIN public.subscription_plans AS p ON p.id = s.plan_id
      WHERE u.id = p_user_id
    ),
    'location', (
      SELECT pg_catalog.jsonb_build_object('id', l.id, 'name', l.name, 'type', l.type, 'is_locked', l.is_locked)
      FROM public.users AS u
      JOIN public.locations AS l ON l.id = u.assigned_location_id AND l.tenant_id = u.tenant_id
      WHERE u.id = p_user_id AND u.assigned_location_id IS NOT NULL
    )
  );
$function$;
REVOKE ALL ON FUNCTION public.get_auth_context_v1(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_auth_context_v1(UUID) TO service_role;
