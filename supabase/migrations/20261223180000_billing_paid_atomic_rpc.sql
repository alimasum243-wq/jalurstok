-- Atomic and idempotent transition of a platform billing record to PAID.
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
