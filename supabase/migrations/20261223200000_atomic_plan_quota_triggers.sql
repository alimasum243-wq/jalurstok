-- Atomically enforce tenant plan quotas at the database boundary.
-- Existing rows are never rewritten by this migration.

CREATE OR REPLACE FUNCTION public.enforce_product_quota_v1()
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
  IF NOT (
    (TG_OP = 'INSERT' AND NEW.is_active IS TRUE)
    OR
    (TG_OP = 'UPDATE' AND NEW.is_active IS TRUE
      AND (OLD.is_active IS NOT TRUE OR OLD.tenant_id IS DISTINCT FROM NEW.tenant_id))
  ) THEN
    RETURN NEW;
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(NEW.tenant_id::text || ':products', 0)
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

  SELECT sp.max_products
    INTO v_limit
    FROM public.subscription_plans AS sp
   WHERE sp.id = v_plan_id;

  IF v_limit IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT pg_catalog.count(*)
    INTO v_count
    FROM public.products AS p
   WHERE p.tenant_id = NEW.tenant_id
     AND p.is_active IS TRUE;

  IF v_count >= v_limit THEN
    RAISE EXCEPTION 'QUOTA_EXCEEDED_PRODUCTS:%', v_limit USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.enforce_product_quota_v1() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_products_enforce_quota ON public.products;
CREATE TRIGGER trg_products_enforce_quota
BEFORE INSERT OR UPDATE OF is_active, tenant_id ON public.products
FOR EACH ROW
EXECUTE FUNCTION public.enforce_product_quota_v1();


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
  IF NEW.role = 'OWNER' OR NEW.is_active IS NOT TRUE THEN
    RETURN NEW;
  END IF;

  IF NOT (
    TG_OP = 'INSERT'
    OR
    (TG_OP = 'UPDATE' AND
      (OLD.is_active IS NOT TRUE OR OLD.role = 'OWNER' OR OLD.tenant_id IS DISTINCT FROM NEW.tenant_id))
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
     AND u.role <> 'OWNER';

  IF v_count >= v_limit THEN
    RAISE EXCEPTION 'QUOTA_EXCEEDED_STAFF:%', v_limit USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.enforce_staff_quota_v1() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_users_enforce_quota ON public.users;
CREATE TRIGGER trg_users_enforce_quota
BEFORE INSERT OR UPDATE OF is_active, role, tenant_id ON public.users
FOR EACH ROW
EXECUTE FUNCTION public.enforce_staff_quota_v1();


CREATE OR REPLACE FUNCTION public.enforce_location_quota_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_plan_id text;
  v_extra_sales_slots integer;
  v_limit integer;
  v_count bigint;
  v_max_warehouses integer;
  v_max_sales_or_stores integer;
BEGIN
  IF TG_OP = 'UPDATE'
    AND OLD.tenant_id = NEW.tenant_id
    AND (
      OLD.type = NEW.type
      OR (OLD.type <> 'WAREHOUSE' AND NEW.type <> 'WAREHOUSE')
    )
  THEN
    RETURN NEW;
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(NEW.tenant_id::text || ':locations', 0)
  );

  SELECT ts.plan_id, ts.extra_sales_slots
    INTO v_plan_id, v_extra_sales_slots
    FROM public.tenant_subscriptions AS ts
   WHERE ts.tenant_id = NEW.tenant_id
   ORDER BY ts.created_at DESC, ts.id DESC
   LIMIT 1;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  SELECT sp.max_warehouses, sp.max_sales_or_stores
    INTO v_max_warehouses, v_max_sales_or_stores
    FROM public.subscription_plans AS sp
   WHERE sp.id = v_plan_id;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  IF NEW.type = 'WAREHOUSE' THEN
    v_limit := v_max_warehouses;
    IF v_limit IS NULL THEN
      RETURN NEW;
    END IF;

    SELECT pg_catalog.count(*)
      INTO v_count
      FROM public.locations AS l
     WHERE l.tenant_id = NEW.tenant_id
       AND l.type = 'WAREHOUSE';

    IF v_count >= v_limit THEN
      RAISE EXCEPTION 'QUOTA_EXCEEDED_WAREHOUSES:%', v_limit USING ERRCODE = 'P0001';
    END IF;
  ELSE
    v_limit := v_max_sales_or_stores + COALESCE(v_extra_sales_slots, 0);
    IF v_max_sales_or_stores IS NULL THEN
      RETURN NEW;
    END IF;

    SELECT pg_catalog.count(*)
      INTO v_count
      FROM public.locations AS l
     WHERE l.tenant_id = NEW.tenant_id
       AND l.type <> 'WAREHOUSE';

    IF v_count >= v_limit THEN
      RAISE EXCEPTION 'QUOTA_EXCEEDED_SALES_OR_STORES:%', v_limit USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.enforce_location_quota_v1() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_locations_enforce_quota ON public.locations;
CREATE TRIGGER trg_locations_enforce_quota
BEFORE INSERT OR UPDATE OF type, tenant_id ON public.locations
FOR EACH ROW
EXECUTE FUNCTION public.enforce_location_quota_v1();
