-- READ-ONLY verification for migration 20261219150000_lightweight_purchases_avco.sql.
-- Run in Supabase SQL Editor after an explicitly approved migration deployment.
-- These statements do not modify production data.

-- 1) Required objects and columns.
SELECT table_name, column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('suppliers', 'stock_purchases', 'stock_purchase_items')
ORDER BY table_name, ordinal_position;

-- 2) RLS must be enabled and FORCE RLS is intentionally not required for service_role RPC execution.
SELECT c.relname AS table_name, c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS force_rls
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('suppliers', 'stock_purchases', 'stock_purchase_items')
ORDER BY c.relname;

-- 3) Browser roles must have no direct table privileges.
SELECT grantee, table_name, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name IN ('suppliers', 'stock_purchases', 'stock_purchase_items')
  AND grantee IN ('PUBLIC', 'anon', 'authenticated')
ORDER BY table_name, grantee, privilege_type;

-- 3b) The trusted API service role must retain table access for supplier CRUD and reads.
SELECT grantee, table_name, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name IN ('suppliers', 'stock_purchases', 'stock_purchase_items')
  AND grantee = 'service_role'
ORDER BY table_name, privilege_type;

-- 4) Policies must be tenant scoped.
SELECT schemaname, tablename, policyname, roles, cmd, qual, with_check
FROM pg_catalog.pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('suppliers', 'stock_purchases', 'stock_purchase_items')
ORDER BY tablename, policyname;

-- 5) RPC security attributes and grants: SECURITY DEFINER, empty search_path,
-- service_role EXECUTE only (PUBLIC/anon/authenticated must be false).
SELECT p.oid::regprocedure AS function_signature,
       p.prosecdef AS security_definer,
       p.proconfig AS function_settings,
       bool_or(a.grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'service_role')
         AND a.privilege_type = 'EXECUTE') AS service_role_execute,
       bool_or(a.grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'anon')
         AND a.privilege_type = 'EXECUTE') AS anon_execute,
       bool_or(a.grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'authenticated')
         AND a.privilege_type = 'EXECUTE') AS authenticated_execute,
       bool_or(a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_execute
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
CROSS JOIN LATERAL pg_catalog.aclexplode(
  COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))
) AS a
WHERE n.nspname = 'public' AND p.proname = 'process_stock_purchase'
GROUP BY p.oid;

-- 6) Confirm the historical transaction cost snapshots were not changed by the migration.
-- This query only reports their count and the latest row timestamp.
SELECT count(*) AS historical_snapshot_rows,
       max(tx.created_at) AS latest_transaction_at
FROM public.transaction_items ti
JOIN public.transactions tx ON tx.id = ti.transaction_id;
