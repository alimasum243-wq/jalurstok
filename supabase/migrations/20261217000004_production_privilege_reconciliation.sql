-- Reconcile privileges on the existing production core schema.
-- This migration is intentionally additive: it does not drop, truncate, rewrite,
-- or backfill application data and does not modify historical migrations.

REVOKE ALL PRIVILEGES ON TABLE
  public.platform_admins,
  public.subscription_plans,
  public.tenants,
  public.tenant_subscriptions,
  public.locations,
  public.users,
  public.products,
  public.location_stocks,
  public.stock_ledgers,
  public.stock_transfers,
  public.stock_transfer_items,
  public.transactions,
  public.transaction_items
FROM PUBLIC, anon, authenticated;

-- Keep privileged business operations callable only by the API service role.
REVOKE ALL PRIVILEGES ON FUNCTION
  public.register_tenant(UUID, TEXT, TEXT, TEXT)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.register_tenant(UUID, TEXT, TEXT, TEXT)
TO service_role;

REVOKE ALL PRIVILEGES ON FUNCTION
  public.process_sale_transaction(UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.process_sale_transaction(UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB)
TO service_role;

-- The analytics function reads across tenants and must remain service-role-only.
REVOKE ALL PRIVILEGES ON FUNCTION
  public.platform_admin_sales_analytics(TIMESTAMPTZ, TIMESTAMPTZ)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.platform_admin_sales_analytics(TIMESTAMPTZ, TIMESTAMPTZ)
TO service_role;

-- All object references in these functions are schema-qualified. An empty
-- search_path prevents object-shadowing attacks through writable schemas.
ALTER FUNCTION public.register_tenant(UUID, TEXT, TEXT, TEXT)
  SET search_path = '';
ALTER FUNCTION public.process_sale_transaction(UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB)
  SET search_path = '';
ALTER FUNCTION public.platform_admin_sales_analytics(TIMESTAMPTZ, TIMESTAMPTZ)
  SET search_path = '';
