-- Restrict SECURITY DEFINER stock mutation to the trusted API service role.
-- The API invokes this function only after verifying the caller's Supabase JWT and tenant context.
REVOKE ALL ON FUNCTION public.process_sale_transaction(
  UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB
) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.process_sale_transaction(
  UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB
) FROM anon;

REVOKE ALL ON FUNCTION public.process_sale_transaction(
  UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB
) FROM authenticated;

GRANT EXECUTE ON FUNCTION public.process_sale_transaction(
  UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB
) TO service_role;
