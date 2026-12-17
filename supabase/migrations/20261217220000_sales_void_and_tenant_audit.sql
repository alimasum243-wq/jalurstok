-- Atomic owner-initiated sale voids and private tenant activity audit trail.
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS voided_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS void_reason TEXT;

ALTER TABLE public.transactions
  ADD CONSTRAINT transactions_void_reason_check
  CHECK (void_reason IS NULL OR length(btrim(void_reason)) BETWEEN 1 AND 500);

CREATE INDEX IF NOT EXISTS transactions_tenant_voided_created_idx
  ON public.transactions (tenant_id, voided_at, created_at DESC);

CREATE TABLE IF NOT EXISTS public.transaction_returns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  transaction_id UUID NOT NULL UNIQUE REFERENCES public.transactions(id) ON DELETE RESTRICT,
  location_id UUID NOT NULL REFERENCES public.locations(id),
  reason VARCHAR(500) NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  created_by UUID NOT NULL REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.transaction_return_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  return_id UUID NOT NULL REFERENCES public.transaction_returns(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id),
  qty INT NOT NULL CHECK (qty > 0),
  cost_price_snapshot NUMERIC(14,2) NOT NULL,
  selling_price_snapshot NUMERIC(14,2) NOT NULL
);

CREATE INDEX IF NOT EXISTS transaction_returns_tenant_created_idx
  ON public.transaction_returns (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS transaction_return_items_return_idx
  ON public.transaction_return_items (return_id);

CREATE TABLE IF NOT EXISTS public.tenant_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  action VARCHAR(100) NOT NULL,
  entity_type VARCHAR(80) NOT NULL,
  entity_id UUID,
  summary VARCHAR(500) NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tenant_audit_logs_tenant_created_idx
  ON public.tenant_audit_logs (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS tenant_audit_logs_actor_created_idx
  ON public.tenant_audit_logs (tenant_id, actor_user_id, created_at DESC);

ALTER TABLE public.transaction_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transaction_return_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_audit_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.transaction_returns FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.transaction_return_items FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.tenant_audit_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.transaction_returns TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.transaction_return_items TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tenant_audit_logs TO service_role;

CREATE OR REPLACE FUNCTION public.void_sale_transaction(
  p_tenant_id UUID,
  p_transaction_id UUID,
  p_user_id UUID,
  p_reason TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_tx public.transactions%ROWTYPE;
  v_item RECORD;
  v_return_id UUID;
  v_balance INT;
  v_count INT := 0;
BEGIN
  IF p_tenant_id IS NULL OR p_transaction_id IS NULL OR p_user_id IS NULL
     OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Alasan pembatalan wajib diisi (maksimal 500 karakter).';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = p_user_id AND u.tenant_id = p_tenant_id
      AND u.role = 'OWNER' AND u.is_active = true
  ) THEN
    RAISE EXCEPTION 'Hanya Owner aktif dari usaha yang sama yang dapat membatalkan transaksi.';
  END IF;

  SELECT tx.* INTO v_tx
  FROM public.transactions tx
  WHERE tx.id = p_transaction_id AND tx.tenant_id = p_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaksi tidak ditemukan pada usaha ini.';
  END IF;
  IF v_tx.voided_at IS NOT NULL OR EXISTS (
    SELECT 1 FROM public.transaction_returns tr
    WHERE tr.transaction_id = p_transaction_id AND tr.tenant_id = p_tenant_id
  ) THEN
    RAISE EXCEPTION 'Transaksi sudah pernah dibatalkan atau diretur.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.locations l
    WHERE l.id = v_tx.location_id AND l.tenant_id = p_tenant_id
  ) THEN
    RAISE EXCEPTION 'Lokasi transaksi tidak valid untuk usaha ini.';
  END IF;

  INSERT INTO public.transaction_returns (tenant_id, transaction_id, location_id, reason, created_by)
  VALUES (p_tenant_id, p_transaction_id, v_tx.location_id, btrim(p_reason), p_user_id)
  RETURNING id INTO v_return_id;

  FOR v_item IN
    SELECT ti.product_id, ti.qty, ti.cost_price_snapshot, ti.selling_price, p.name
    FROM public.transaction_items ti
    JOIN public.products p ON p.id = ti.product_id AND p.tenant_id = p_tenant_id
    WHERE ti.transaction_id = p_transaction_id
    ORDER BY ti.product_id
  LOOP
    UPDATE public.location_stocks ls
    SET quantity = ls.quantity + v_item.qty, updated_at = now()
    WHERE ls.tenant_id = p_tenant_id
      AND ls.location_id = v_tx.location_id
      AND ls.product_id = v_item.product_id
    RETURNING ls.quantity INTO v_balance;

    IF NOT FOUND THEN
      INSERT INTO public.location_stocks (tenant_id, location_id, product_id, quantity)
      VALUES (p_tenant_id, v_tx.location_id, v_item.product_id, v_item.qty)
      RETURNING quantity INTO v_balance;
    END IF;

    INSERT INTO public.transaction_return_items
      (return_id, product_id, qty, cost_price_snapshot, selling_price_snapshot)
    VALUES
      (v_return_id, v_item.product_id, v_item.qty, v_item.cost_price_snapshot, v_item.selling_price);

    INSERT INTO public.stock_ledgers
      (tenant_id, location_id, product_id, reference_type, reference_id, qty_change, balance_after, notes, created_by)
    VALUES
      (p_tenant_id, v_tx.location_id, v_item.product_id, 'SALE_VOID', p_transaction_id,
       v_item.qty, v_balance, 'Pembatalan penjualan ' || v_tx.invoice_number || ': ' || btrim(p_reason), p_user_id);
    v_count := v_count + 1;
  END LOOP;

  IF v_count = 0 THEN
    RAISE EXCEPTION 'Transaksi tidak memiliki item yang dapat dikembalikan.';
  END IF;

  UPDATE public.transactions
  SET voided_at = now(), voided_by = p_user_id, void_reason = btrim(p_reason)
  WHERE id = p_transaction_id AND tenant_id = p_tenant_id;

  INSERT INTO public.tenant_audit_logs
    (tenant_id, actor_user_id, action, entity_type, entity_id, summary, metadata)
  VALUES
    (p_tenant_id, p_user_id, 'TRANSACTION_VOIDED', 'transaction', p_transaction_id,
     'Transaksi ' || v_tx.invoice_number || ' dibatalkan dan stok dikembalikan.',
     jsonb_build_object('invoice_number', v_tx.invoice_number, 'reason', btrim(p_reason),
                        'total_amount', v_tx.total_amount, 'items_returned', v_count,
                        'return_id', v_return_id));

  RETURN jsonb_build_object('transaction_id', p_transaction_id, 'return_id', v_return_id,
                            'invoice_number', v_tx.invoice_number, 'items_returned', v_count,
                            'voided_at', now());
END;
$function$;

REVOKE ALL ON FUNCTION public.void_sale_transaction(UUID, UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.void_sale_transaction(UUID, UUID, UUID, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.platform_admin_sales_analytics(
  p_from TIMESTAMPTZ DEFAULT NULL,
  p_to TIMESTAMPTZ DEFAULT NULL
) RETURNS JSONB
LANGUAGE SQL
SECURITY DEFINER
SET search_path = ''
AS $function$
  WITH tenant_sales AS (
    SELECT t.id AS tenant_id, t.business_name,
      COALESCE(SUM(tx.total_amount), 0)::NUMERIC(14,2) AS omzet,
      COUNT(tx.id)::BIGINT AS transaction_count
    FROM public.tenants AS t
    LEFT JOIN public.transactions AS tx
      ON tx.tenant_id = t.id
      AND tx.voided_at IS NULL
      AND (p_from IS NULL OR tx.created_at >= p_from)
      AND (p_to IS NULL OR tx.created_at <= p_to)
    GROUP BY t.id, t.business_name
  )
  SELECT jsonb_build_object(
    'total_omzet', COALESCE(SUM(omzet), 0),
    'transaction_count', COALESCE(SUM(transaction_count), 0),
    'active_selling_tenants', COUNT(*) FILTER (WHERE transaction_count > 0),
    'tenant_count', COUNT(*),
    'by_tenant', COALESCE(jsonb_agg(jsonb_build_object(
      'tenant_id', tenant_id, 'business_name', business_name,
      'omzet', omzet, 'transaction_count', transaction_count
    ) ORDER BY omzet DESC), '[]'::jsonb)
  )
  FROM tenant_sales;
$function$;
REVOKE ALL ON FUNCTION public.platform_admin_sales_analytics(TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_admin_sales_analytics(TIMESTAMPTZ, TIMESTAMPTZ) TO service_role;
