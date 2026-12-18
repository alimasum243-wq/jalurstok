-- Sensitive operational tables are accessed only through the authenticated Hono API.
-- The API uses the service_role key; browser clients must not read these tables directly.
DO $migration$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'products',
    'operating_expenses',
    'tenant_audit_logs',
    'sales_deposits',
    'support_reports',
    'system_error_events'
  ]
  LOOP
    IF pg_catalog.to_regclass('public.' || table_name) IS NOT NULL THEN
      EXECUTE pg_catalog.format(
        'REVOKE SELECT ON TABLE public.%I FROM PUBLIC, anon, authenticated',
        table_name
      );
    END IF;
  END LOOP;
END;
$migration$;
