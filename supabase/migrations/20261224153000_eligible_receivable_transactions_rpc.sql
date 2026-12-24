CREATE OR REPLACE FUNCTION public.list_eligible_receivable_transactions_v1(
  p_tenant_id uuid,
  p_limit integer DEFAULT 200
)
RETURNS TABLE (
  id uuid,
  invoice_number text,
  total_amount numeric,
  created_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT
    t.id,
    t.invoice_number,
    t.total_amount,
    t.created_at
  FROM public.transactions AS t
  WHERE t.tenant_id = p_tenant_id
    AND t.voided_at IS NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.customer_receivables AS r
      WHERE r.tenant_id = p_tenant_id
        AND r.transaction_id = t.id
        AND r.status <> 'VOID'
    )
  ORDER BY t.created_at DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 200), 1), 500);
$function$;

REVOKE ALL ON FUNCTION public.list_eligible_receivable_transactions_v1(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_eligible_receivable_transactions_v1(uuid, integer) TO service_role;
