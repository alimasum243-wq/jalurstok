-- P0/P1 Hardening: default privileges, active supplier payable uniqueness,
-- billing summary RPC, VOID->PAID rejection, and AR/AP-safe tenant deletion.

-- 1. Lock down default privileges so future objects never inherit anon/authenticated grants.
DO $default_acl$
DECLARE
  v_role TEXT;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['postgres', 'supabase_admin'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = v_role) THEN
      BEGIN
        EXECUTE pg_catalog.format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated', v_role);
        EXECUTE pg_catalog.format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated', v_role);
        EXECUTE pg_catalog.format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated', v_role);
      EXCEPTION
        WHEN insufficient_privilege THEN
          RAISE NOTICE 'Skipping default privilege change for role % due to insufficient privilege.', v_role;
      END;
    END IF;
  END LOOP;
END;
$default_acl$;

-- 2. Prevent duplicate active supplier payables linked to the same purchase.
CREATE UNIQUE INDEX IF NOT EXISTS supplier_payables_purchase_active_uidx
  ON public.supplier_payables (tenant_id, purchase_id)
  WHERE purchase_id IS NOT NULL AND status <> 'VOID';

-- 3. Reject VOID -> PAID transitions in mark_platform_billing_paid_v1.
CREATE OR REPLACE FUNCTION public.mark_platform_billing_paid_v1(
  p_billing_id uuid,
  p_patch jsonb DEFAULT '{}'::jsonb,
  p_extend_subscription boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_billing public.platform_billing_records%ROWTYPE;
  v_subscription public.tenant_subscriptions%ROWTYPE;
  v_previous_status text;
  v_previous_plan_id text;
  v_next_plan_id text;
  v_days integer := 0;
  v_extended boolean := false;
  v_period_end timestamptz;
BEGIN
  SELECT * INTO v_billing FROM public.platform_billing_records WHERE id = p_billing_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BILLING_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;

  v_previous_status := v_billing.status;
  IF v_previous_status = 'VOID' THEN
    RAISE EXCEPTION 'BILLING_VOIDED' USING ERRCODE = '22023';
  END IF;

  v_previous_plan_id := v_billing.plan_id;
  v_next_plan_id := COALESCE(p_patch->>'plan_id', v_billing.plan_id);
  IF p_patch ? 'plan_id' AND NOT EXISTS (SELECT 1 FROM public.subscription_plans WHERE id = v_next_plan_id) THEN
    RAISE EXCEPTION 'SUBSCRIPTION_PLAN_NOT_FOUND' USING ERRCODE = '23503';
  END IF;

  UPDATE public.platform_billing_records
  SET plan_id = v_next_plan_id,
      billing_cycle = CASE WHEN p_patch ? 'billing_cycle' THEN p_patch->>'billing_cycle' ELSE billing_cycle END,
      amount = CASE WHEN p_patch ? 'amount' THEN (p_patch->>'amount')::numeric ELSE amount END,
      status = 'PAID',
      payment_method = CASE WHEN p_patch ? 'payment_method' THEN p_patch->>'payment_method' ELSE payment_method END,
      reference_note = CASE WHEN p_patch ? 'reference_note' THEN p_patch->>'reference_note' ELSE reference_note END,
      period_start = CASE WHEN p_patch ? 'period_start' THEN (p_patch->>'period_start')::timestamptz ELSE period_start END,
      period_end = CASE WHEN p_patch ? 'period_end' THEN (p_patch->>'period_end')::timestamptz ELSE period_end END,
      paid_at = CASE WHEN p_patch ? 'paid_at' THEN COALESCE((p_patch->>'paid_at')::timestamptz, now()) ELSE COALESCE(paid_at, now()) END,
      updated_at = now()
  WHERE id = p_billing_id RETURNING * INTO v_billing;

  IF p_extend_subscription AND v_previous_status <> 'PAID' THEN
    SELECT * INTO v_subscription FROM public.tenant_subscriptions
    WHERE tenant_id = v_billing.tenant_id ORDER BY created_at DESC, id DESC LIMIT 1 FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'TENANT_SUBSCRIPTION_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
    v_days := CASE WHEN v_billing.billing_cycle = 'YEARLY' THEN 365 ELSE 30 END;
    v_period_end := GREATEST(now(), COALESCE(v_subscription.current_period_end, now())) + make_interval(days => v_days);
    UPDATE public.tenant_subscriptions
    SET plan_id = v_billing.plan_id, billing_cycle = v_billing.billing_cycle,
        status = 'ACTIVE', current_period_end = v_period_end
    WHERE id = v_subscription.id AND tenant_id = v_billing.tenant_id;
    v_extended := true;
  END IF;

  RETURN jsonb_build_object('billing',to_jsonb(v_billing),'previous_status',v_previous_status,
    'previous_plan_id',v_previous_plan_id,'next_plan_id',v_billing.plan_id,
    'extended',v_extended,'period_end',v_period_end,'days',v_days);
END;
$function$;
REVOKE ALL ON FUNCTION public.mark_platform_billing_paid_v1(uuid, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_platform_billing_paid_v1(uuid, jsonb, boolean) TO service_role;

-- 4. Server-side aggregate summary for platform billing (avoids PostgREST 1,000-row cap).
CREATE OR REPLACE FUNCTION public.platform_billing_summary_v1()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT pg_catalog.jsonb_build_object(
    'total_paid', COALESCE(pg_catalog.sum(b.amount) FILTER (WHERE b.status = 'PAID'), 0)::numeric(14,2),
    'total_unpaid', COALESCE(pg_catalog.sum(b.amount) FILTER (WHERE b.status = 'UNPAID'), 0)::numeric(14,2)
  )
  FROM public.platform_billing_records AS b;
$function$;
REVOKE ALL ON FUNCTION public.platform_billing_summary_v1() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_billing_summary_v1() TO service_role;

-- 5. Keep AR/AP payment tables strictly append-only while allowing atomic tenant cleanup.
CREATE OR REPLACE FUNCTION public.reject_customer_receivable_payment_mutation_v1()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF TG_OP = 'DELETE' AND pg_catalog.pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'CUSTOMER_RECEIVABLE_PAYMENT_APPEND_ONLY';
END;
$function$;
REVOKE ALL ON FUNCTION public.reject_customer_receivable_payment_mutation_v1() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.reject_supplier_payable_payment_mutation_v1()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF TG_OP = 'DELETE' AND pg_catalog.pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'SUPPLIER_PAYABLE_PAYMENT_APPEND_ONLY';
END;
$function$;
REVOKE ALL ON FUNCTION public.reject_supplier_payable_payment_mutation_v1() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.delete_tenant_data_atomic(p_tenant_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_deleted_user_ids UUID[];
  v_deleted_tenant_id UUID;
BEGIN
  IF p_tenant_id IS NULL THEN
    RAISE EXCEPTION 'ID usaha wajib diisi.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.tenants AS t WHERE t.id = p_tenant_id
  ) THEN
    RAISE EXCEPTION 'Usaha tidak ditemukan.';
  END IF;

  SELECT COALESCE(pg_catalog.array_agg(u.id ORDER BY u.id), ARRAY[]::UUID[])
    INTO v_deleted_user_ids
  FROM public.users AS u
  WHERE u.tenant_id = p_tenant_id;

  IF EXISTS (
    SELECT 1
    FROM public.platform_admins AS pa
    WHERE pa.user_id = ANY(v_deleted_user_ids)
  ) THEN
    RAISE EXCEPTION 'Usaha terhubung dengan akun Superadmin. Penghapusan ditolak.';
  END IF;

  -- Transactional trigger toggle inside SECURITY DEFINER (no spoofable custom GUC).
  -- PostgreSQL automatically rolls back DISABLE TRIGGER if any statement fails.
  ALTER TABLE public.customer_receivable_payments DISABLE TRIGGER customer_receivable_payments_append_only;
  ALTER TABLE public.supplier_payable_payments DISABLE TRIGGER supplier_payable_payments_append_only;

  DELETE FROM public.customer_receivable_payments WHERE tenant_id = p_tenant_id;
  DELETE FROM public.customer_receivables WHERE tenant_id = p_tenant_id;
  DELETE FROM public.customers WHERE tenant_id = p_tenant_id;
  DELETE FROM public.supplier_payable_payments WHERE tenant_id = p_tenant_id;
  DELETE FROM public.supplier_payables WHERE tenant_id = p_tenant_id;
  DELETE FROM public.stock_purchases WHERE tenant_id = p_tenant_id;
  DELETE FROM public.suppliers WHERE tenant_id = p_tenant_id;

  ALTER TABLE public.customer_receivable_payments ENABLE TRIGGER customer_receivable_payments_append_only;
  ALTER TABLE public.supplier_payable_payments ENABLE TRIGGER supplier_payable_payments_append_only;

  DELETE FROM public.cash_reconciliations WHERE tenant_id = p_tenant_id;
  DELETE FROM public.team_activities WHERE tenant_id = p_tenant_id;
  DELETE FROM public.inventory_cost_adjustments WHERE tenant_id = p_tenant_id;
  DELETE FROM public.transaction_returns WHERE tenant_id = p_tenant_id;
  DELETE FROM public.customer_returns WHERE tenant_id = p_tenant_id;
  DELETE FROM public.transactions WHERE tenant_id = p_tenant_id;
  DELETE FROM public.operating_expenses WHERE tenant_id = p_tenant_id;
  DELETE FROM public.sales_deposits WHERE tenant_id = p_tenant_id;
  DELETE FROM public.product_import_batches WHERE tenant_id = p_tenant_id;

  DELETE FROM public.tenants
  WHERE id = p_tenant_id
  RETURNING id INTO v_deleted_tenant_id;

  IF v_deleted_tenant_id IS NULL THEN
    RAISE EXCEPTION 'Usaha gagal dihapus.';
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'deleted_tenant_id', v_deleted_tenant_id,
    'deleted_user_ids', v_deleted_user_ids
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.delete_tenant_data_atomic(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_tenant_data_atomic(UUID) TO service_role;
