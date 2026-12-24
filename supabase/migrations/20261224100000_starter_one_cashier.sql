-- Starter includes exactly one active cashier account; legacy non-cashier rows are preserved.
UPDATE public.subscription_plans
   SET max_staff = 1,
       allow_stock_transfer = false
 WHERE id = 'STARTER';

CREATE OR REPLACE FUNCTION public.enforce_staff_quota_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_plan_id text;
  v_limit integer;
  v_count bigint;
BEGIN
  IF NEW.role = 'OWNER' THEN
    RETURN NEW;
  END IF;

  IF NOT (
    TG_OP = 'INSERT'
    OR
    (TG_OP = 'UPDATE' AND (
      OLD.is_active IS NOT TRUE
      OR OLD.role = 'OWNER'
      OR OLD.role IS DISTINCT FROM NEW.role
      OR OLD.tenant_id IS DISTINCT FROM NEW.tenant_id
    ))
  ) THEN
    RETURN NEW;
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(NEW.tenant_id::text || ':staff', 0)
  );

  SELECT ts.plan_id
    INTO v_plan_id
    FROM public.tenant_subscriptions AS ts
   WHERE ts.tenant_id = NEW.tenant_id
   ORDER BY ts.created_at DESC, ts.id DESC
   LIMIT 1;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  IF v_plan_id = 'STARTER' AND NEW.role <> 'CASHIER' THEN
    IF TG_OP = 'INSERT' THEN
      RAISE EXCEPTION 'ROLE_LOCKED_STARTER' USING ERRCODE = 'P0001';
    ELSIF OLD.role IS DISTINCT FROM NEW.role
      OR (NEW.is_active IS TRUE AND OLD.is_active IS NOT TRUE) THEN
      RAISE EXCEPTION 'ROLE_LOCKED_STARTER' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF NEW.is_active IS NOT TRUE THEN
    RETURN NEW;
  END IF;

  SELECT sp.max_staff
    INTO v_limit
    FROM public.subscription_plans AS sp
   WHERE sp.id = v_plan_id;

  IF v_limit IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT pg_catalog.count(*)
    INTO v_count
    FROM public.users AS u
   WHERE u.tenant_id = NEW.tenant_id
     AND u.is_active IS TRUE
     AND u.role <> 'OWNER'
     AND (TG_OP = 'INSERT' OR u.id <> NEW.id);

  IF v_count >= v_limit THEN
    RAISE EXCEPTION 'QUOTA_EXCEEDED_STAFF:%', v_limit USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.enforce_staff_quota_v1() FROM PUBLIC, anon, authenticated;
