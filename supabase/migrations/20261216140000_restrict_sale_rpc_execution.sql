-- Keep SECURITY DEFINER stock mutations behind the trusted API service role.
-- The API calls this RPC with createAdminClient after verifying the user's JWT and tenant.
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
