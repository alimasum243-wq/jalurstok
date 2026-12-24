-- Benchmark foundations for inventory workflows and a normalized payment ledger.
-- Additive only: existing business tables and historical migrations remain intact.

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS order_multiple INTEGER;

DO $constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.products'::pg_catalog.regclass
      AND conname = 'products_order_multiple_positive'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_order_multiple_positive
      CHECK (order_multiple IS NULL OR order_multiple >= 1);
  END IF;
END;
$constraints$;

CREATE INDEX IF NOT EXISTS products_tenant_pinned_active_name_idx
  ON public.products (tenant_id, name)
  WHERE is_pinned = TRUE AND is_active = TRUE;

ALTER TABLE public.stock_opnames
  ADD COLUMN IF NOT EXISTS count_revision INTEGER NOT NULL DEFAULT 1;

DO $constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.stock_opnames'::pg_catalog.regclass
      AND conname = 'stock_opnames_count_revision_positive'
  ) THEN
    ALTER TABLE public.stock_opnames
      ADD CONSTRAINT stock_opnames_count_revision_positive
      CHECK (count_revision >= 1);
  END IF;
END;
$constraints$;

CREATE TABLE IF NOT EXISTS public.transaction_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  transaction_id UUID NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
  payment_method TEXT NOT NULL
    CHECK (payment_method IN ('CASH', 'TRANSFER', 'QRIS', 'CREDIT')),
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  cash_received NUMERIC(14,2) NULL CHECK (cash_received IS NULL OR cash_received >= 0),
  change_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (change_amount >= 0),
  created_by UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT transaction_payments_tenant_transaction_unique
    UNIQUE (tenant_id, transaction_id)
);

CREATE INDEX IF NOT EXISTS transaction_payments_tenant_transaction_idx
  ON public.transaction_payments (tenant_id, transaction_id);
CREATE INDEX IF NOT EXISTS transaction_payments_tenant_created_idx
  ON public.transaction_payments (tenant_id, created_at DESC);

-- One historical transaction produces at most one payment row.
INSERT INTO public.transaction_payments (
  tenant_id, transaction_id, payment_method, amount,
  cash_received, change_amount, created_by, created_at
)
SELECT
  t.tenant_id,
  t.id,
  t.payment_method,
  t.total_amount,
  CASE WHEN t.payment_method = 'CASH' THEN t.cash_received ELSE NULL END,
  COALESCE(t.change_amount, 0),
  t.user_id,
  t.created_at
FROM public.transactions AS t
WHERE t.total_amount > 0
  AND NOT EXISTS (
    SELECT 1
    FROM public.transaction_payments AS tp
    WHERE tp.tenant_id = t.tenant_id
      AND tp.transaction_id = t.id
  )
ON CONFLICT (tenant_id, transaction_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.held_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  location_id UUID NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  customer_name TEXT,
  customer_phone TEXT,
  items_json JSONB NOT NULL CHECK (pg_catalog.jsonb_typeof(items_json) = 'array'),
  notes TEXT,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS held_orders_tenant_location_created_idx
  ON public.held_orders (tenant_id, location_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.cash_drawer_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  location_id UUID NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('CASH_IN', 'CASH_OUT')),
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  reason TEXT NOT NULL CHECK (pg_catalog.length(pg_catalog.btrim(reason)) BETWEEN 1 AND 300),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cash_drawer_movements_tenant_location_created_idx
  ON public.cash_drawer_movements (tenant_id, location_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.product_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  unit_name TEXT NOT NULL,
  conversion_to_base NUMERIC(14,4) NOT NULL CHECK (conversion_to_base > 0),
  selling_price NUMERIC(14,2) NOT NULL CHECK (selling_price >= 0),
  barcode TEXT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT product_units_product_unit_unique UNIQUE (product_id, unit_name)
);

CREATE UNIQUE INDEX IF NOT EXISTS product_units_tenant_barcode_active_uidx
  ON public.product_units (tenant_id, barcode)
  WHERE barcode IS NOT NULL AND pg_catalog.btrim(barcode) <> '' AND is_active = TRUE;

-- New tables are backend-only. RLS intentionally has no policies (deny-all).
ALTER TABLE public.transaction_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.held_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cash_drawer_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_units ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.transaction_payments,
  public.held_orders,
  public.cash_drawer_movements,
  public.product_units
FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON TABLE
  public.transaction_payments,
  public.held_orders,
  public.cash_drawer_movements,
  public.product_units
TO service_role;

-- Keep the existing checkout contract and legacy transactions row, while recording
-- the corresponding payment in the same transaction. The unique transaction key
-- makes payment creation safe under retries and concurrent duplicate requests.
CREATE OR REPLACE FUNCTION public.process_sale_checkout_v2(
  p_tenant_id UUID,
  p_location_id UUID,
  p_user_id UUID,
  p_customer_name TEXT,
  p_customer_phone TEXT,
  p_payment_method TEXT,
  p_offline_sync_id TEXT,
  p_items JSONB,
  p_is_offline_sync BOOLEAN,
  p_cash_received NUMERIC(14,2) DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_invoice_number TEXT;
  v_result JSONB;
  v_transaction_id UUID;
  v_total NUMERIC(14,2);
  v_verification_token UUID;
  v_cash_received NUMERIC(14,2);
  v_change_amount NUMERIC(14,2);
BEGIN
  IF p_tenant_id IS NULL OR p_location_id IS NULL OR p_user_id IS NULL
     OR p_payment_method NOT IN ('CASH', 'TRANSFER', 'QRIS')
     OR (p_cash_received IS NOT NULL AND (p_cash_received < 0 OR p_cash_received > 999999999999.99))
     OR (p_payment_method <> 'CASH' AND p_cash_received IS NOT NULL) THEN
    RAISE EXCEPTION 'Data checkout tidak valid.';
  END IF;

  IF p_offline_sync_id IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(p_tenant_id::TEXT || ':' || p_offline_sync_id, 0)
    );
    SELECT t.id, t.invoice_number, t.total_amount, t.cash_received, t.change_amount, t.verification_token
      INTO v_transaction_id, v_invoice_number, v_total, v_cash_received, v_change_amount, v_verification_token
    FROM public.transactions AS t
    WHERE t.tenant_id = p_tenant_id AND t.offline_sync_id = p_offline_sync_id;
    IF FOUND THEN
      RETURN pg_catalog.jsonb_build_object(
        'transaction_id', v_transaction_id,
        'invoice_number', v_invoice_number,
        'total_amount', v_total,
        'cash_received', v_cash_received,
        'change_amount', v_change_amount,
        'verification_token', v_verification_token,
        'duplicate', TRUE
      );
    END IF;
  END IF;

  v_invoice_number := public.next_tenant_invoice_number(p_tenant_id);
  v_result := public.process_sale_transaction(
    p_tenant_id, p_location_id, p_user_id, v_invoice_number,
    p_customer_name, p_customer_phone, p_payment_method,
    p_offline_sync_id, p_items, COALESCE(p_is_offline_sync, FALSE)
  );
  v_transaction_id := NULLIF(v_result->>'transaction_id', '')::UUID;
  v_total := NULLIF(v_result->>'total_amount', '')::NUMERIC(14,2);
  IF v_transaction_id IS NULL OR v_total IS NULL THEN
    RAISE EXCEPTION 'Checkout tidak menghasilkan transaksi yang valid.';
  END IF;
  IF p_payment_method = 'CASH' AND p_cash_received IS NOT NULL AND p_cash_received < v_total THEN
    RAISE EXCEPTION 'Uang diterima tidak boleh kurang dari total transaksi.';
  END IF;

  UPDATE public.transactions AS t
  SET cash_received = CASE WHEN p_payment_method = 'CASH' THEN p_cash_received ELSE NULL END,
      change_amount = CASE
        WHEN p_payment_method = 'CASH' AND p_cash_received IS NOT NULL
          THEN GREATEST(0, p_cash_received - v_total)
        ELSE NULL
      END
  WHERE t.id = v_transaction_id AND t.tenant_id = p_tenant_id
  RETURNING t.verification_token, t.cash_received, t.change_amount
    INTO v_verification_token, v_cash_received, v_change_amount;

  IF NOT FOUND OR v_verification_token IS NULL THEN
    RAISE EXCEPTION 'Token verifikasi nota gagal dibuat.';
  END IF;

  INSERT INTO public.transaction_payments (
    tenant_id, transaction_id, payment_method, amount,
    cash_received, change_amount, created_by
  ) VALUES (
    p_tenant_id, v_transaction_id, p_payment_method, v_total,
    v_cash_received, COALESCE(v_change_amount, 0), p_user_id
  )
  ON CONFLICT (tenant_id, transaction_id) DO NOTHING;

  RETURN v_result || pg_catalog.jsonb_build_object(
    'invoice_number', v_invoice_number,
    'cash_received', v_cash_received,
    'change_amount', v_change_amount,
    'verification_token', v_verification_token
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.process_sale_checkout_v2(UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, JSONB, BOOLEAN, NUMERIC)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_sale_checkout_v2(UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, JSONB, BOOLEAN, NUMERIC)
  TO service_role;

CREATE OR REPLACE FUNCTION public.process_sale_checkout_credit_v1(
  p_tenant_id UUID,
  p_location_id UUID,
  p_user_id UUID,
  p_customer_id UUID,
  p_due_date DATE,
  p_offline_sync_id TEXT,
  p_items JSONB,
  p_is_offline_sync BOOLEAN
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_plan_id TEXT;
  v_allow_stock_transfer BOOLEAN;
  v_customer_name TEXT;
  v_customer_phone TEXT;
  v_tx_id UUID;
  v_receivable_id UUID;
  v_invoice_number TEXT;
  v_total_amount NUMERIC(14,2);
  v_verification_token UUID;
  v_existing_due_date DATE;
  v_existing_payment_method TEXT;
BEGIN
  IF p_tenant_id IS NULL OR p_location_id IS NULL OR p_user_id IS NULL
    OR p_customer_id IS NULL OR p_items IS NULL
    OR pg_catalog.jsonb_typeof(p_items) <> 'array'
    OR pg_catalog.jsonb_array_length(p_items) < 1
    OR pg_catalog.jsonb_array_length(p_items) > 200
    OR p_offline_sync_id IS NOT NULL AND pg_catalog.length(p_offline_sync_id) > 64
    OR COALESCE(p_is_offline_sync, FALSE)
  THEN
    RAISE EXCEPTION 'Data transaksi kredit tidak valid.';
  END IF;

  PERFORM public.assert_active_subscription(p_tenant_id, TRUE);

  SELECT s.plan_id, p.allow_stock_transfer
    INTO v_plan_id, v_allow_stock_transfer
  FROM public.tenant_subscriptions AS s
  JOIN public.subscription_plans AS p ON p.id = s.plan_id
  WHERE s.tenant_id = p_tenant_id
  ORDER BY s.created_at DESC
  LIMIT 1
  FOR SHARE OF s, p;

  IF v_plan_id IS NULL OR v_plan_id NOT IN ('SALES_PRO', 'WHOLESALE')
    OR v_allow_stock_transfer IS DISTINCT FROM TRUE
  THEN
    RAISE EXCEPTION 'Transaksi kredit tersedia pada paket Bisnis & Sales Kanvas atau Grosir.';
  END IF;

  SELECT c.name, c.phone
    INTO v_customer_name, v_customer_phone
  FROM public.customers AS c
  WHERE c.id = p_customer_id
    AND c.tenant_id = p_tenant_id
    AND c.is_active = TRUE
  FOR SHARE;

  IF v_customer_name IS NULL THEN
    RAISE EXCEPTION 'Pelanggan tidak ditemukan atau tidak aktif.';
  END IF;

  IF p_offline_sync_id IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(p_tenant_id::TEXT || ':' || p_offline_sync_id, 0)
    );

    SELECT t.id, t.invoice_number, t.total_amount, t.verification_token, t.payment_method, r.id, r.due_date
      INTO v_tx_id, v_invoice_number, v_total_amount, v_verification_token, v_existing_payment_method, v_receivable_id, v_existing_due_date
    FROM public.transactions AS t
    LEFT JOIN public.customer_receivables AS r
      ON r.transaction_id = t.id
      AND r.tenant_id = p_tenant_id
      AND r.status <> 'VOID'
    WHERE t.tenant_id = p_tenant_id
      AND t.offline_sync_id = p_offline_sync_id
    LIMIT 1;

    IF v_tx_id IS NOT NULL THEN
      IF v_existing_payment_method <> 'CREDIT' OR v_receivable_id IS NULL THEN
        RAISE EXCEPTION 'ID sinkronisasi sudah digunakan oleh transaksi lain.';
      END IF;
      RETURN pg_catalog.jsonb_build_object(
        'payment_method', 'CREDIT',
        'receivable_id', v_receivable_id,
        'transaction_id', v_tx_id,
        'invoice_number', v_invoice_number,
        'total_amount', v_total_amount,
        'due_date', v_existing_due_date,
        'verification_token', v_verification_token,
        'duplicate', TRUE
      );
    END IF;
  END IF;

  v_invoice_number := public.next_tenant_invoice_number(p_tenant_id);

  -- TRANSFER is only an internal compatibility value; process_sale_transaction is intentionally unchanged.
  SELECT (public.process_sale_transaction(
    p_tenant_id, p_location_id, p_user_id, v_invoice_number,
    v_customer_name, v_customer_phone, 'TRANSFER',
    p_offline_sync_id, p_items, FALSE
  )->>'transaction_id')::UUID INTO v_tx_id;

  UPDATE public.transactions
  SET payment_method = 'CREDIT',
      cash_received = NULL,
      change_amount = 0
  WHERE id = v_tx_id
    AND tenant_id = p_tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaksi kredit gagal diperbarui.';
  END IF;

  SELECT t.total_amount, t.verification_token
    INTO v_total_amount, v_verification_token
  FROM public.transactions AS t
  WHERE t.id = v_tx_id
    AND t.tenant_id = p_tenant_id;

  INSERT INTO public.transaction_payments (
    tenant_id, transaction_id, payment_method, amount,
    cash_received, change_amount, created_by
  ) VALUES (
    p_tenant_id, v_tx_id, 'CREDIT', v_total_amount, NULL, 0, p_user_id
  )
  ON CONFLICT (tenant_id, transaction_id) DO NOTHING;

  INSERT INTO public.customer_receivables (
    tenant_id, customer_id, transaction_id, reference_label,
    total_amount, due_date, created_by
  ) VALUES (
    p_tenant_id, p_customer_id, v_tx_id, v_invoice_number,
    v_total_amount, p_due_date, p_user_id
  )
  RETURNING id INTO v_receivable_id;

  RETURN pg_catalog.jsonb_build_object(
    'payment_method', 'CREDIT',
    'receivable_id', v_receivable_id,
    'transaction_id', v_tx_id,
    'invoice_number', v_invoice_number,
    'total_amount', v_total_amount,
    'due_date', p_due_date,
    'verification_token', v_verification_token,
    'duplicate', FALSE
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.process_sale_checkout_credit_v1(UUID, UUID, UUID, UUID, DATE, TEXT, JSONB, BOOLEAN)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_sale_checkout_credit_v1(UUID, UUID, UUID, UUID, DATE, TEXT, JSONB, BOOLEAN)
  TO service_role;
