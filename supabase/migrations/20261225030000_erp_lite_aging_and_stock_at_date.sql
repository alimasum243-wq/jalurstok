-- ERP-lite foundations: accounting freeze metadata, customer credit ceiling,
-- purchase freight cost, receivable/payable aging and historical stock snapshots.
-- Additive only; no existing records are rewritten.

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS books_frozen_until DATE NULL;

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS credit_limit NUMERIC(14,2) NULL;

DO $constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.customers'::pg_catalog.regclass
      AND conname = 'customers_credit_limit_nonnegative'
  ) THEN
    ALTER TABLE public.customers
      ADD CONSTRAINT customers_credit_limit_nonnegative
      CHECK (credit_limit IS NULL OR credit_limit >= 0);
  END IF;
END;
$constraints$;

ALTER TABLE public.stock_purchases
  ADD COLUMN IF NOT EXISTS shipping_cost NUMERIC(14,2) NOT NULL DEFAULT 0;

DO $constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.stock_purchases'::pg_catalog.regclass
      AND conname = 'stock_purchases_shipping_cost_nonnegative'
  ) THEN
    ALTER TABLE public.stock_purchases
      ADD CONSTRAINT stock_purchases_shipping_cost_nonnegative
      CHECK (shipping_cost >= 0);
  END IF;
END;
$constraints$;

CREATE OR REPLACE FUNCTION public.customer_receivables_summary_v1(
  p_tenant_id uuid,
  p_today date
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT pg_catalog.jsonb_build_object(
    'total_outstanding', COALESCE(pg_catalog.sum(r.total_amount - r.paid_amount), 0),
    'overdue_count', pg_catalog.count(*) FILTER (
      WHERE r.due_date IS NOT NULL AND r.due_date < p_today
    ),
    'unpaid_count', pg_catalog.count(*) FILTER (WHERE r.status = 'UNPAID'),
    'aging', pg_catalog.jsonb_build_object(
      'current', COALESCE(pg_catalog.sum(r.total_amount - r.paid_amount) FILTER (
        WHERE r.due_date IS NULL OR r.due_date >= p_today
      ), 0),
      'days_1_30', COALESCE(pg_catalog.sum(r.total_amount - r.paid_amount) FILTER (
        WHERE r.due_date IS NOT NULL AND p_today - r.due_date BETWEEN 1 AND 30
      ), 0),
      'days_31_60', COALESCE(pg_catalog.sum(r.total_amount - r.paid_amount) FILTER (
        WHERE r.due_date IS NOT NULL AND p_today - r.due_date BETWEEN 31 AND 60
      ), 0),
      'days_61_90', COALESCE(pg_catalog.sum(r.total_amount - r.paid_amount) FILTER (
        WHERE r.due_date IS NOT NULL AND p_today - r.due_date BETWEEN 61 AND 90
      ), 0),
      'over_90', COALESCE(pg_catalog.sum(r.total_amount - r.paid_amount) FILTER (
        WHERE r.due_date IS NOT NULL AND p_today - r.due_date > 90
      ), 0)
    )
  )
  FROM public.customer_receivables AS r
  WHERE r.tenant_id = p_tenant_id
    AND r.status IN ('UNPAID', 'PARTIAL');
$function$;

REVOKE ALL ON FUNCTION public.customer_receivables_summary_v1(uuid, date)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.customer_receivables_summary_v1(uuid, date)
  TO service_role;

CREATE OR REPLACE FUNCTION public.supplier_payables_summary_v1(
  p_tenant_id uuid,
  p_today date
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT pg_catalog.jsonb_build_object(
    'total_outstanding', COALESCE(pg_catalog.sum(p.total_amount - p.paid_amount), 0),
    'overdue_count', pg_catalog.count(*) FILTER (
      WHERE p.due_date IS NOT NULL AND p.due_date < p_today
    ),
    'unpaid_count', pg_catalog.count(*) FILTER (WHERE p.status = 'UNPAID'),
    'aging', pg_catalog.jsonb_build_object(
      'current', COALESCE(pg_catalog.sum(p.total_amount - p.paid_amount) FILTER (
        WHERE p.due_date IS NULL OR p.due_date >= p_today
      ), 0),
      'days_1_30', COALESCE(pg_catalog.sum(p.total_amount - p.paid_amount) FILTER (
        WHERE p.due_date IS NOT NULL AND p_today - p.due_date BETWEEN 1 AND 30
      ), 0),
      'days_31_60', COALESCE(pg_catalog.sum(p.total_amount - p.paid_amount) FILTER (
        WHERE p.due_date IS NOT NULL AND p_today - p.due_date BETWEEN 31 AND 60
      ), 0),
      'days_61_90', COALESCE(pg_catalog.sum(p.total_amount - p.paid_amount) FILTER (
        WHERE p.due_date IS NOT NULL AND p_today - p.due_date BETWEEN 61 AND 90
      ), 0),
      'over_90', COALESCE(pg_catalog.sum(p.total_amount - p.paid_amount) FILTER (
        WHERE p.due_date IS NOT NULL AND p_today - p.due_date > 90
      ), 0)
    )
  )
  FROM public.supplier_payables AS p
  WHERE p.tenant_id = p_tenant_id
    AND p.status IN ('UNPAID', 'PARTIAL');
$function$;

REVOKE ALL ON FUNCTION public.supplier_payables_summary_v1(uuid, date)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.supplier_payables_summary_v1(uuid, date)
  TO service_role;

CREATE OR REPLACE FUNCTION public.stock_at_date_v1(
  p_tenant_id uuid,
  p_as_of_date date,
  p_location_id uuid DEFAULT NULL
)
RETURNS TABLE (
  location_id uuid,
  location_name text,
  location_type text,
  product_id uuid,
  product_name text,
  sku text,
  base_unit text,
  quantity numeric,
  current_cost_price numeric,
  estimated_value numeric,
  last_movement_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  WITH latest_balances AS (
    SELECT DISTINCT ON (sl.location_id, sl.product_id)
      sl.tenant_id,
      sl.location_id,
      sl.product_id,
      sl.balance_after,
      sl.created_at
    FROM public.stock_ledgers AS sl
    WHERE sl.tenant_id = p_tenant_id
      -- Half-open interval: include every instant on p_as_of_date in WIB,
      -- through 23:59:59.999999+07:00; exclude exactly midnight of the next day.
      AND sl.created_at < ((p_as_of_date + 1)::timestamp AT TIME ZONE 'Asia/Jakarta')
      AND (p_location_id IS NULL OR sl.location_id = p_location_id)
    ORDER BY sl.location_id, sl.product_id, sl.created_at DESC, sl.id DESC
  )
  SELECT
    lb.location_id,
    l.name::text,
    l.type::text,
    lb.product_id,
    pr.name::text,
    pr.sku::text,
    pr.base_unit::text,
    lb.balance_after::numeric,
    pr.cost_price::numeric,
    (lb.balance_after::numeric * COALESCE(pr.cost_price, 0))::numeric AS estimated_value,
    lb.created_at
  FROM latest_balances AS lb
  JOIN public.products AS pr
    ON pr.id = lb.product_id
   AND pr.tenant_id = p_tenant_id
  JOIN public.locations AS l
    ON l.id = lb.location_id
   AND l.tenant_id = p_tenant_id
  WHERE lb.tenant_id = p_tenant_id
    AND lb.balance_after > 0;
$function$;

REVOKE ALL ON FUNCTION public.stock_at_date_v1(uuid, date, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stock_at_date_v1(uuid, date, uuid)
  TO service_role;
