-- P1-A: cost traceability, owner-only formal cost revaluation, and active barcode uniqueness.
ALTER TABLE public.stock_ledgers
  ADD COLUMN IF NOT EXISTS unit_cost_snapshot NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS value_change NUMERIC(18,2);

CREATE INDEX IF NOT EXISTS stock_ledgers_tenant_product_created_idx
  ON public.stock_ledgers (tenant_id, product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS stock_ledgers_tenant_ref_idx
  ON public.stock_ledgers (tenant_id, reference_type, reference_id);

CREATE OR REPLACE FUNCTION public.trg_stock_ledgers_cost_snapshot()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF NEW.unit_cost_snapshot IS NULL THEN
    SELECT p.cost_price INTO NEW.unit_cost_snapshot
    FROM public.products p
    WHERE p.id = NEW.product_id AND p.tenant_id = NEW.tenant_id;
  END IF;
  IF NEW.value_change IS NULL AND NEW.unit_cost_snapshot IS NOT NULL THEN
    NEW.value_change := pg_catalog.round(NEW.qty_change::NUMERIC * NEW.unit_cost_snapshot, 2);
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.trg_stock_ledgers_cost_snapshot() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trg_stock_ledgers_cost_snapshot() TO service_role;
DROP TRIGGER IF EXISTS trg_stock_ledgers_cost_snapshot ON public.stock_ledgers;
CREATE TRIGGER trg_stock_ledgers_cost_snapshot
  BEFORE INSERT ON public.stock_ledgers
  FOR EACH ROW EXECUTE FUNCTION public.trg_stock_ledgers_cost_snapshot();

CREATE TABLE IF NOT EXISTS public.inventory_cost_adjustments (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  old_cost NUMERIC(14,2) NOT NULL CHECK (old_cost >= 0),
  new_cost NUMERIC(14,2) NOT NULL CHECK (new_cost >= 0),
  stock_qty_snapshot BIGINT NOT NULL CHECK (stock_qty_snapshot >= 0),
  value_delta NUMERIC(18,2) NOT NULL,
  reason VARCHAR(500) NOT NULL CHECK (pg_catalog.length(pg_catalog.btrim(reason)) BETWEEN 5 AND 500),
  created_by UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS inventory_cost_adjustments_tenant_product_created_idx
  ON public.inventory_cost_adjustments (tenant_id, product_id, created_at DESC);
ALTER TABLE public.inventory_cost_adjustments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.inventory_cost_adjustments FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.inventory_cost_adjustments TO service_role;

CREATE OR REPLACE FUNCTION public.revalue_product_cost_v1(
  p_tenant_id UUID,
  p_product_id UUID,
  p_new_cost NUMERIC,
  p_reason TEXT,
  p_user_id UUID
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_suspended BOOLEAN;
  v_role TEXT;
  v_old_cost NUMERIC(14,2);
  v_stock_qty BIGINT;
  v_value_delta NUMERIC(18,2);
  v_adjustment_id UUID;
BEGIN
  IF p_tenant_id IS NULL OR p_product_id IS NULL OR p_user_id IS NULL
    OR p_new_cost IS NULL OR p_new_cost < 0 OR p_new_cost <> pg_catalog.round(p_new_cost, 2)
    OR p_reason IS NULL OR pg_catalog.length(pg_catalog.btrim(p_reason)) NOT BETWEEN 5 AND 500 THEN
    RAISE EXCEPTION 'Data koreksi HPP tidak valid.';
  END IF;

  SELECT t.is_suspended INTO v_suspended
  FROM public.tenants t WHERE t.id = p_tenant_id FOR SHARE;
  IF v_suspended IS DISTINCT FROM FALSE THEN
    RAISE EXCEPTION 'Usaha tidak ditemukan atau sedang ditangguhkan.';
  END IF;
  PERFORM public.assert_active_subscription(p_tenant_id, FALSE);

  SELECT u.role INTO v_role
  FROM public.users u
  WHERE u.id = p_user_id AND u.tenant_id = p_tenant_id AND u.is_active = TRUE
  FOR SHARE;
  IF v_role IS DISTINCT FROM 'OWNER' THEN
    RAISE EXCEPTION 'Hanya OWNER aktif yang dapat melakukan koreksi HPP.';
  END IF;

  SELECT p.cost_price INTO v_old_cost
  FROM public.products p
  WHERE p.id = p_product_id AND p.tenant_id = p_tenant_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Produk tidak ditemukan pada usaha ini.'; END IF;
  IF p_new_cost = v_old_cost THEN RAISE EXCEPTION 'HPP baru sama dengan HPP saat ini.'; END IF;

  SELECT COALESCE(pg_catalog.sum(s.quantity), 0)::BIGINT INTO v_stock_qty
  FROM public.location_stocks s
  WHERE s.tenant_id = p_tenant_id AND s.product_id = p_product_id;
  v_value_delta := pg_catalog.round((p_new_cost - v_old_cost) * v_stock_qty::NUMERIC, 2);

  UPDATE public.products p SET cost_price = p_new_cost::NUMERIC(14,2)
  WHERE p.id = p_product_id AND p.tenant_id = p_tenant_id;

  INSERT INTO public.inventory_cost_adjustments
    (tenant_id, product_id, old_cost, new_cost, stock_qty_snapshot, value_delta, reason, created_by)
  VALUES
    (p_tenant_id, p_product_id, v_old_cost, p_new_cost::NUMERIC(14,2), v_stock_qty, v_value_delta,
     pg_catalog.btrim(p_reason), p_user_id)
  RETURNING id INTO v_adjustment_id;

  INSERT INTO public.tenant_audit_logs
    (tenant_id, actor_user_id, action, entity_type, entity_id, summary, metadata)
  VALUES
    (p_tenant_id, p_user_id, 'PRODUCT_COST_REVALUED', 'product', p_product_id,
     'HPP produk dikoreksi secara formal.',
     pg_catalog.jsonb_build_object('adjustment_id', v_adjustment_id, 'old_cost', v_old_cost,
       'new_cost', p_new_cost, 'stock_qty_snapshot', v_stock_qty, 'value_delta', v_value_delta,
       'reason', pg_catalog.btrim(p_reason)));

  RETURN pg_catalog.jsonb_build_object('adjustment_id', v_adjustment_id, 'product_id', p_product_id,
    'old_cost', v_old_cost, 'new_cost', p_new_cost, 'stock_qty_snapshot', v_stock_qty,
    'value_delta', v_value_delta);
END;
$function$;
REVOKE ALL ON FUNCTION public.revalue_product_cost_v1(UUID, UUID, NUMERIC, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revalue_product_cost_v1(UUID, UUID, NUMERIC, TEXT, UUID) TO service_role;

CREATE UNIQUE INDEX IF NOT EXISTS products_tenant_active_barcode_uidx
  ON public.products (tenant_id, pg_catalog.btrim(barcode))
  WHERE is_active = TRUE AND barcode IS NOT NULL AND pg_catalog.btrim(barcode) <> '';
