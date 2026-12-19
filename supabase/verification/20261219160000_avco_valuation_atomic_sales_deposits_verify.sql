-- READ-ONLY verification for migration 20261219160000_avco_valuation_atomic_sales_deposits.sql.
-- Run only AFTER the migration has been intentionally applied to the target database.
-- Safe for Supabase SQL Editor: SELECT statements only; no DDL/DML/RPC that mutates data.

-- 1) Required exact function signatures. A missing signature is reported as missing.
WITH expected(signature, expected_kind) AS (
  VALUES
    ('public.recalculate_weighted_avco(bigint,numeric,bigint,numeric)', 'IMMUTABLE'),
    ('public.process_stock_purchase(uuid,uuid,uuid,text,text,jsonb,uuid)', 'SECURITY DEFINER'),
    ('public.process_stock_inbound(uuid,uuid,uuid,integer,boolean,text,uuid)', 'SECURITY DEFINER'),
    ('public.process_stock_inbound(uuid,uuid,uuid,integer,boolean,text,uuid,numeric)', 'SECURITY DEFINER'),
    ('public.process_customer_return(uuid,uuid,uuid,uuid,text,jsonb,text,text)', 'SECURITY DEFINER'),
    ('public.inventory_valuation_summary_v1(uuid)', 'SECURITY DEFINER'),
    ('public.submit_sales_deposit_v1(uuid,uuid,uuid,numeric,text)', 'SECURITY DEFINER')
)
SELECT e.signature,
       e.expected_kind,
       to_regprocedure(e.signature) IS NOT NULL AS exists
FROM expected e
ORDER BY e.signature;

-- 2) Function attributes and empty search_path.
-- IMMUTABLE is required for recalculate_weighted_avco; all other functions
-- must be SECURITY DEFINER. Every function must have search_path = ''.
WITH expected(signature, expected_kind) AS (
  VALUES
    ('public.recalculate_weighted_avco(bigint,numeric,bigint,numeric)', 'IMMUTABLE'),
    ('public.process_stock_purchase(uuid,uuid,uuid,text,text,jsonb,uuid)', 'SECURITY DEFINER'),
    ('public.process_stock_inbound(uuid,uuid,uuid,integer,boolean,text,uuid)', 'SECURITY DEFINER'),
    ('public.process_stock_inbound(uuid,uuid,uuid,integer,boolean,text,uuid,numeric)', 'SECURITY DEFINER'),
    ('public.process_customer_return(uuid,uuid,uuid,uuid,text,jsonb,text,text)', 'SECURITY DEFINER'),
    ('public.inventory_valuation_summary_v1(uuid)', 'SECURITY DEFINER'),
    ('public.submit_sales_deposit_v1(uuid,uuid,uuid,numeric,text)', 'SECURITY DEFINER')
), resolved AS (
  SELECT e.signature, e.expected_kind, p.oid, p.prosecdef, p.provolatile, p.proconfig
  FROM expected e
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = to_regprocedure(e.signature)
)
SELECT signature,
       expected_kind,
       CASE
         WHEN oid IS NULL THEN FALSE
         WHEN expected_kind = 'IMMUTABLE' THEN provolatile = 'i' AND NOT prosecdef
         ELSE prosecdef
       END AS security_kind_ok,
       COALESCE(proconfig @> ARRAY['search_path=""']::TEXT[], FALSE) AS empty_search_path_ok,
       prosecdef AS security_definer,
       CASE provolatile WHEN 'i' THEN 'IMMUTABLE' WHEN 's' THEN 'STABLE' WHEN 'v' THEN 'VOLATILE' END AS volatility,
       proconfig AS function_settings
FROM resolved
ORDER BY signature;

-- 3) EXECUTE grants. Expected: service_role=true, PUBLIC=false,
-- anon=false, authenticated=false, and no other explicit non-owner grantee.
WITH expected(signature) AS (
  VALUES
    ('public.recalculate_weighted_avco(bigint,numeric,bigint,numeric)'),
    ('public.process_stock_purchase(uuid,uuid,uuid,text,text,jsonb,uuid)'),
    ('public.process_stock_inbound(uuid,uuid,uuid,integer,boolean,text,uuid)'),
    ('public.process_stock_inbound(uuid,uuid,uuid,integer,boolean,text,uuid,numeric)'),
    ('public.process_customer_return(uuid,uuid,uuid,uuid,text,jsonb,text,text)'),
    ('public.inventory_valuation_summary_v1(uuid)'),
    ('public.submit_sales_deposit_v1(uuid,uuid,uuid,numeric,text)')
), resolved AS (
  SELECT e.signature, p.oid, p.proowner, p.proacl
  FROM expected e
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = to_regprocedure(e.signature)
), grants AS (
  SELECT r.signature, r.oid, r.proowner,
         COALESCE(bool_or(a.grantee = 0 AND a.privilege_type = 'EXECUTE'), FALSE) AS public_execute,
         COALESCE(bool_or(grantee_role.rolname = 'anon' AND a.privilege_type = 'EXECUTE'), FALSE) AS anon_execute,
         COALESCE(bool_or(grantee_role.rolname = 'authenticated' AND a.privilege_type = 'EXECUTE'), FALSE) AS authenticated_execute,
         COALESCE(bool_or(grantee_role.rolname = 'service_role' AND a.privilege_type = 'EXECUTE'), FALSE) AS service_role_execute,
         COALESCE(
           array_agg(DISTINCT grantee_role.rolname)
             FILTER (WHERE a.privilege_type = 'EXECUTE'
               AND a.grantee <> 0
               AND a.grantee <> r.proowner
               AND grantee_role.rolname <> 'service_role'),
           ARRAY[]::TEXT[]
         ) AS other_execute_grantees
  FROM resolved r
  LEFT JOIN LATERAL pg_catalog.aclexplode(
    CASE WHEN r.oid IS NULL THEN NULL::pg_catalog.aclitem[]
      ELSE COALESCE(r.proacl, pg_catalog.acldefault('f', r.proowner))
    END
  ) a ON TRUE
  LEFT JOIN pg_catalog.pg_roles grantee_role ON grantee_role.oid = a.grantee
  GROUP BY r.signature, r.oid, r.proowner
)
SELECT signature,
       oid IS NOT NULL AS function_exists,
       service_role_execute,
       public_execute,
       anon_execute,
       authenticated_execute,
       other_execute_grantees,
       (oid IS NOT NULL AND service_role_execute AND NOT public_execute
         AND NOT anon_execute AND NOT authenticated_execute
         AND cardinality(other_execute_grantees) = 0) AS grants_ok
FROM grants
ORDER BY signature;

-- 4) Read-only valuation sanity check for one sample tenant.
-- Compare the RPC's total_value with a manual sum of quantity * current cost_price.
-- If no tenant exists, this query returns no row.
WITH sample_tenant AS (
  SELECT id AS tenant_id
  FROM public.tenants
  ORDER BY id
  LIMIT 1
), manual AS (
  SELECT st.tenant_id,
         COALESCE(SUM(ls.quantity::NUMERIC * COALESCE(p.cost_price, 0)), 0)::NUMERIC(18,2) AS manual_total_value
  FROM sample_tenant st
  LEFT JOIN public.location_stocks ls
    ON ls.tenant_id = st.tenant_id
  LEFT JOIN public.products p
    ON p.id = ls.product_id AND p.tenant_id = st.tenant_id
  GROUP BY st.tenant_id
), rpc AS (
  SELECT st.tenant_id,
         (public.inventory_valuation_summary_v1(st.tenant_id)->>'total_value')::NUMERIC(18,2) AS rpc_total_value
  FROM sample_tenant st
)
SELECT m.tenant_id,
       m.manual_total_value,
       r.rpc_total_value,
       (m.manual_total_value = r.rpc_total_value) AS valuation_matches,
       (m.manual_total_value - r.rpc_total_value) AS difference
FROM manual m
JOIN rpc r USING (tenant_id);
