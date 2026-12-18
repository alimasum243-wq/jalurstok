-- Reconcile production hardening without restoring direct browser access.
-- Idempotent; does not modify existing business rows.
-- Apply only after reviewing this migration and confirming API deployment.

-- 1. All 16 query / foreign-key indexes from 20261218000000.
CREATE INDEX IF NOT EXISTS stock_ledgers_tenant_location_product_created_idx
  ON public.stock_ledgers (tenant_id, location_id, product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS transactions_tenant_location_created_idx
  ON public.transactions (tenant_id, location_id, created_at DESC);
CREATE INDEX IF NOT EXISTS products_tenant_barcode_not_null_idx
  ON public.products (tenant_id, barcode) WHERE barcode IS NOT NULL;
CREATE INDEX IF NOT EXISTS transaction_items_transaction_id_idx
  ON public.transaction_items (transaction_id);
CREATE INDEX IF NOT EXISTS stock_transfer_items_transfer_id_idx
  ON public.stock_transfer_items (transfer_id);
CREATE INDEX IF NOT EXISTS sales_stock_return_items_return_id_idx
  ON public.sales_stock_return_items (return_id);
CREATE INDEX IF NOT EXISTS stock_opnames_tenant_location_created_idx
  ON public.stock_opnames (tenant_id, location_id, created_at DESC);
CREATE INDEX IF NOT EXISTS stock_opnames_tenant_product_created_idx
  ON public.stock_opnames (tenant_id, product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS sales_stock_returns_tenant_created_idx
  ON public.sales_stock_returns (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS transaction_returns_tenant_created_idx
  ON public.transaction_returns (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS transaction_return_items_return_id_idx
  ON public.transaction_return_items (return_id);
CREATE INDEX IF NOT EXISTS operating_expenses_tenant_date_created_idx
  ON public.operating_expenses (tenant_id, expense_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS tenant_audit_logs_tenant_created_idx
  ON public.tenant_audit_logs (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS support_reports_tenant_created_idx
  ON public.support_reports (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS system_error_events_tenant_created_idx
  ON public.system_error_events (tenant_id, created_at DESC)
  WHERE tenant_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS location_stocks_tenant_location_product_idx
  ON public.location_stocks (tenant_id, location_id, product_id);

-- 2. Subscription gate. Function is intentionally not executable by browser roles.
CREATE OR REPLACE FUNCTION public.assert_active_subscription(
  p_tenant_id UUID,
  p_require_transfer BOOLEAN DEFAULT FALSE
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_status TEXT;
  v_period_end TIMESTAMPTZ;
  v_allow_transfer BOOLEAN;
BEGIN
  IF p_tenant_id IS NULL THEN
    RAISE EXCEPTION 'Usaha tidak memiliki langganan aktif.';
  END IF;

  SELECT ts.status, ts.current_period_end, sp.allow_stock_transfer
    INTO v_status, v_period_end, v_allow_transfer
  FROM public.tenant_subscriptions AS ts
  JOIN public.subscription_plans AS sp ON sp.id = ts.plan_id
  WHERE ts.tenant_id = p_tenant_id
  ORDER BY ts.created_at DESC, ts.id DESC
  LIMIT 1;

  IF NOT FOUND
     OR v_status NOT IN ('TRIALING', 'ACTIVE')
     OR v_period_end IS NULL
     OR v_period_end < pg_catalog.now()
  THEN
    RAISE EXCEPTION 'Langganan usaha tidak aktif atau telah berakhir.';
  END IF;

  IF COALESCE(p_require_transfer, FALSE)
     AND v_allow_transfer IS DISTINCT FROM TRUE
  THEN
    RAISE EXCEPTION 'Paket langganan belum mendukung transfer stok.';
  END IF;
END;
$function$;

-- 3. Online-only sale RPC. The 10th argument matches transactions.ts.
-- p_offline_sync_id remains an idempotency key for ONLINE checkout retries.
DROP FUNCTION IF EXISTS public.process_sale_transaction(
  UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB
);

CREATE OR REPLACE FUNCTION public.process_sale_transaction(
  p_tenant_id UUID,
  p_location_id UUID,
  p_user_id UUID,
  p_invoice_number TEXT,
  p_customer_name TEXT,
  p_customer_phone TEXT,
  p_payment_method TEXT,
  p_offline_sync_id TEXT,
  p_items JSONB,
  p_is_offline_sync BOOLEAN DEFAULT FALSE
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_tx_id UUID;
  v_existing_invoice TEXT;
  v_total NUMERIC(14,2) := 0;
  v_item RECORD;
  v_cost NUMERIC(14,2);
  v_retail NUMERIC(14,2);
  v_wholesale NUMERIC(14,2);
  v_wholesale_min INTEGER;
  v_expected NUMERIC(14,2);
  v_stock INTEGER;
  v_new_stock INTEGER;
  v_subtotal NUMERIC(14,2);
  v_role TEXT;
  v_assigned_location UUID;
  v_suspended BOOLEAN;
  v_locked BOOLEAN;
BEGIN
  IF COALESCE(p_is_offline_sync, FALSE) THEN
    RAISE EXCEPTION 'Transaksi offline tidak didukung. Gunakan checkout online.';
  END IF;

  IF p_tenant_id IS NULL
    OR p_location_id IS NULL
    OR p_user_id IS NULL
    OR p_invoice_number IS NULL
    OR pg_catalog.length(p_invoice_number) > 64
    OR p_offline_sync_id IS NOT NULL AND pg_catalog.length(p_offline_sync_id) > 64
    OR p_payment_method IS NULL
    OR p_payment_method NOT IN ('CASH', 'TRANSFER', 'QRIS')
    OR p_items IS NULL
    OR pg_catalog.jsonb_typeof(p_items) <> 'array'
    OR pg_catalog.jsonb_array_length(p_items) < 1
    OR pg_catalog.jsonb_array_length(p_items) > 200
  THEN
    RAISE EXCEPTION 'Data transaksi tidak valid.';
  END IF;

  PERFORM public.assert_active_subscription(p_tenant_id, FALSE);

  SELECT t.is_suspended INTO v_suspended
  FROM public.tenants AS t
  WHERE t.id = p_tenant_id
  FOR SHARE;
  IF v_suspended IS DISTINCT FROM FALSE THEN
    RAISE EXCEPTION 'Usaha tidak ditemukan atau sedang ditangguhkan.';
  END IF;

  SELECT u.role, u.assigned_location_id
    INTO v_role, v_assigned_location
  FROM public.users AS u
  WHERE u.id = p_user_id
    AND u.tenant_id = p_tenant_id
    AND u.is_active = TRUE
  FOR SHARE;
  IF v_role IS NULL
    OR v_role NOT IN ('OWNER', 'WAREHOUSE_ADMIN', 'CASHIER', 'SALES')
  THEN
    RAISE EXCEPTION 'Pengguna tidak berhak membuat transaksi.';
  END IF;
  IF v_role IN ('CASHIER', 'SALES')
    AND v_assigned_location IS DISTINCT FROM p_location_id
  THEN
    RAISE EXCEPTION 'Lokasi transaksi tidak sesuai penugasan pengguna.';
  END IF;

  SELECT l.is_locked INTO v_locked
  FROM public.locations AS l
  WHERE l.id = p_location_id
    AND l.tenant_id = p_tenant_id
  FOR SHARE;
  IF v_locked IS NULL THEN
    RAISE EXCEPTION 'Lokasi transaksi tidak ditemukan.';
  END IF;
  IF v_locked THEN
    RAISE EXCEPTION 'Lokasi transaksi sedang dikunci.';
  END IF;

  -- Serialize duplicate online requests before any stock mutation.
  IF p_offline_sync_id IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        p_tenant_id::TEXT || ':' || p_offline_sync_id, 0
      )
    );

    SELECT t.id, t.invoice_number
      INTO v_tx_id, v_existing_invoice
    FROM public.transactions AS t
    WHERE t.tenant_id = p_tenant_id
      AND t.offline_sync_id = p_offline_sync_id;

    IF v_tx_id IS NOT NULL THEN
      RETURN pg_catalog.jsonb_build_object(
        'transaction_id', v_tx_id,
        'invoice_number', v_existing_invoice,
        'duplicate', TRUE
      );
    END IF;
  END IF;

  -- Validate each line using its own quantity / price tier.
  -- Product row locks are acquired in deterministic product_id order.
  FOR v_item IN
    SELECT x.product_id, x.qty, x.selling_price
    FROM pg_catalog.jsonb_to_recordset(p_items)
      AS x(product_id UUID, qty INTEGER, selling_price NUMERIC)
    ORDER BY x.product_id, x.selling_price, x.qty
  LOOP
    IF v_item.product_id IS NULL
      OR v_item.qty IS NULL
      OR v_item.qty < 1
      OR v_item.qty > 1000000
      OR v_item.selling_price IS NULL
      OR v_item.selling_price < 0
      OR v_item.selling_price > 999999999999.99
    THEN
      RAISE EXCEPTION 'Jumlah atau harga produk tidak valid.';
    END IF;

    SELECT p.cost_price, p.retail_price, p.wholesale_price, p.wholesale_min_qty
      INTO v_cost, v_retail, v_wholesale, v_wholesale_min
    FROM public.products AS p
    WHERE p.id = v_item.product_id
      AND p.tenant_id = p_tenant_id
      AND p.is_active = TRUE
    FOR SHARE;

    IF v_cost IS NULL THEN
      RAISE EXCEPTION 'Produk tidak ditemukan atau tidak aktif.';
    END IF;

    v_expected := v_retail;
    IF v_wholesale IS NOT NULL
      AND v_wholesale_min IS NOT NULL
      AND v_item.qty >= v_wholesale_min
    THEN
      v_expected := v_wholesale;
    END IF;

    IF v_item.selling_price <> v_expected THEN
      RAISE EXCEPTION 'Harga produk tidak sesuai dengan harga yang berlaku.';
    END IF;
  END LOOP;

  -- Lock each stock row exactly once, in stable product_id order.
  FOR v_item IN
    SELECT x.product_id, pg_catalog.sum(x.qty)::BIGINT AS qty
    FROM pg_catalog.jsonb_to_recordset(p_items)
      AS x(product_id UUID, qty INTEGER)
    GROUP BY x.product_id
    ORDER BY x.product_id
  LOOP
    IF v_item.product_id IS NULL
      OR v_item.qty IS NULL
      OR v_item.qty < 1
      OR v_item.qty > 200000000
    THEN
      RAISE EXCEPTION 'Jumlah produk transaksi tidak valid.';
    END IF;

    SELECT s.quantity INTO v_stock
    FROM public.location_stocks AS s
    WHERE s.tenant_id = p_tenant_id
      AND s.location_id = p_location_id
      AND s.product_id = v_item.product_id
    FOR UPDATE;

    IF COALESCE(v_stock, 0) < v_item.qty THEN
      RAISE EXCEPTION 'Stok tidak mencukupi untuk produk %.', v_item.product_id;
    END IF;
  END LOOP;

  INSERT INTO public.transactions (
    tenant_id, location_id, user_id, invoice_number, customer_name, customer_phone,
    total_amount, payment_method, offline_sync_id
  ) VALUES (
    p_tenant_id, p_location_id, p_user_id, p_invoice_number, p_customer_name,
    p_customer_phone, 0, p_payment_method, p_offline_sync_id
  ) RETURNING id INTO v_tx_id;

  -- Apply price buckets only after all stock rows have been locked.
  FOR v_item IN
    SELECT x.product_id, x.selling_price, pg_catalog.sum(x.qty)::INTEGER AS qty
    FROM pg_catalog.jsonb_to_recordset(p_items)
      AS x(product_id UUID, qty INTEGER, selling_price NUMERIC)
    GROUP BY x.product_id, x.selling_price
    ORDER BY x.product_id, x.selling_price
  LOOP
    SELECT p.cost_price INTO v_cost
    FROM public.products AS p
    WHERE p.id = v_item.product_id
      AND p.tenant_id = p_tenant_id
      AND p.is_active = TRUE;

    UPDATE public.location_stocks AS s
    SET quantity = s.quantity - v_item.qty,
        updated_at = pg_catalog.now()
    WHERE s.tenant_id = p_tenant_id
      AND s.location_id = p_location_id
      AND s.product_id = v_item.product_id
      AND s.quantity >= v_item.qty
    RETURNING s.quantity INTO v_new_stock;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Stok tidak mencukupi untuk produk %.', v_item.product_id;
    END IF;

    v_subtotal := v_item.selling_price * v_item.qty;
    v_total := v_total + v_subtotal;

    INSERT INTO public.transaction_items (
      transaction_id, product_id, cost_price_snapshot, selling_price, qty, subtotal
    ) VALUES (
      v_tx_id, v_item.product_id, v_cost, v_item.selling_price, v_item.qty, v_subtotal
    );

    INSERT INTO public.stock_ledgers (
      tenant_id, location_id, product_id, reference_type, reference_id,
      qty_change, balance_after, notes, created_by
    ) VALUES (
      p_tenant_id, p_location_id, v_item.product_id, 'SALE', v_tx_id,
      -v_item.qty, v_new_stock, 'Penjualan ' || p_invoice_number, p_user_id
    );
  END LOOP;

  UPDATE public.transactions
  SET total_amount = v_total
  WHERE id = v_tx_id
    AND tenant_id = p_tenant_id;

  RETURN pg_catalog.jsonb_build_object(
    'transaction_id', v_tx_id,
    'invoice_number', p_invoice_number,
    'total_amount', v_total,
    'duplicate', FALSE
  );
END;
$function$;

-- 4. Rename original stock RPC bodies once; preserve their existing validation.
DO $block$
BEGIN
  IF pg_catalog.to_regprocedure(
    'public.process_stock_inbound(uuid,uuid,uuid,integer,boolean,text,uuid)'
  ) IS NOT NULL
  AND pg_catalog.to_regprocedure(
    'public.process_stock_inbound__pre_subscription_gate(uuid,uuid,uuid,integer,boolean,text,uuid)'
  ) IS NULL
  THEN
    ALTER FUNCTION public.process_stock_inbound(UUID, UUID, UUID, INTEGER, BOOLEAN, TEXT, UUID)
      RENAME TO process_stock_inbound__pre_subscription_gate;
  END IF;

  IF pg_catalog.to_regprocedure(
    'public.process_stock_transfer(uuid,uuid,uuid,text,jsonb,uuid)'
  ) IS NOT NULL
  AND pg_catalog.to_regprocedure(
    'public.process_stock_transfer__pre_subscription_gate(uuid,uuid,uuid,text,jsonb,uuid)'
  ) IS NULL
  THEN
    ALTER FUNCTION public.process_stock_transfer(UUID, UUID, UUID, TEXT, JSONB, UUID)
      RENAME TO process_stock_transfer__pre_subscription_gate;
  END IF;

  IF pg_catalog.to_regprocedure(
    'public.process_stock_opname(uuid,uuid,uuid,integer,text,uuid)'
  ) IS NOT NULL
  AND pg_catalog.to_regprocedure(
    'public.process_stock_opname__pre_subscription_gate(uuid,uuid,uuid,integer,text,uuid)'
  ) IS NULL
  THEN
    ALTER FUNCTION public.process_stock_opname(UUID, UUID, UUID, INTEGER, TEXT, UUID)
      RENAME TO process_stock_opname__pre_subscription_gate;
  END IF;

  IF pg_catalog.to_regprocedure(
    'public.process_sales_stock_return(uuid,uuid,uuid,jsonb,text,uuid)'
  ) IS NOT NULL
  AND pg_catalog.to_regprocedure(
    'public.process_sales_stock_return__pre_subscription_gate(uuid,uuid,uuid,jsonb,text,uuid)'
  ) IS NULL
  THEN
    ALTER FUNCTION public.process_sales_stock_return(UUID, UUID, UUID, JSONB, TEXT, UUID)
      RENAME TO process_sales_stock_return__pre_subscription_gate;
  END IF;

  IF pg_catalog.to_regprocedure(
    'public.process_stock_inbound__pre_subscription_gate(uuid,uuid,uuid,integer,boolean,text,uuid)'
  ) IS NULL
  OR pg_catalog.to_regprocedure(
    'public.process_stock_transfer__pre_subscription_gate(uuid,uuid,uuid,text,jsonb,uuid)'
  ) IS NULL
  OR pg_catalog.to_regprocedure(
    'public.process_stock_opname__pre_subscription_gate(uuid,uuid,uuid,integer,text,uuid)'
  ) IS NULL
  OR pg_catalog.to_regprocedure(
    'public.process_sales_stock_return__pre_subscription_gate(uuid,uuid,uuid,jsonb,text,uuid)'
  ) IS NULL
  THEN
    RAISE EXCEPTION 'Implementasi RPC stok asli tidak lengkap; migrasi dihentikan.';
  END IF;
END;
$block$;

CREATE OR REPLACE FUNCTION public.process_stock_inbound(
  p_tenant_id UUID, p_location_id UUID, p_product_id UUID,
  p_qty_input INTEGER, p_use_purchase_unit BOOLEAN, p_notes TEXT, p_user_id UUID
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
BEGIN
  PERFORM public.assert_active_subscription(p_tenant_id, FALSE);
  RETURN public.process_stock_inbound__pre_subscription_gate(
    p_tenant_id, p_location_id, p_product_id, p_qty_input,
    p_use_purchase_unit, p_notes, p_user_id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.process_stock_transfer(
  p_tenant_id UUID, p_from_location_id UUID, p_to_location_id UUID,
  p_notes TEXT, p_items JSONB, p_user_id UUID
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
BEGIN
  PERFORM public.assert_active_subscription(p_tenant_id, TRUE);
  RETURN public.process_stock_transfer__pre_subscription_gate(
    p_tenant_id, p_from_location_id, p_to_location_id, p_notes, p_items, p_user_id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.process_stock_opname(
  p_tenant_id UUID, p_location_id UUID, p_product_id UUID,
  p_counted_qty INTEGER, p_notes TEXT, p_user_id UUID
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
BEGIN
  PERFORM public.assert_active_subscription(p_tenant_id, FALSE);
  RETURN public.process_stock_opname__pre_subscription_gate(
    p_tenant_id, p_location_id, p_product_id, p_counted_qty, p_notes, p_user_id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.process_sales_stock_return(
  p_tenant_id UUID, p_sales_location_id UUID, p_warehouse_location_id UUID,
  p_items JSONB, p_notes TEXT, p_user_id UUID
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
BEGIN
  PERFORM public.assert_active_subscription(p_tenant_id, FALSE);
  RETURN public.process_sales_stock_return__pre_subscription_gate(
    p_tenant_id, p_sales_location_id, p_warehouse_location_id,
    p_items, p_notes, p_user_id
  );
END;
$function$;

-- 5. Tenant-scoped read-only access only for non-sensitive tables.
-- The tenant lookup is SECURITY INVOKER (not SECURITY DEFINER). Its users
-- lookup is bounded by the users self-row policy below, avoiding RLS recursion.
CREATE OR REPLACE FUNCTION public.current_user_tenant_id()
RETURNS UUID
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = ''
AS $function$
  SELECT u.tenant_id
  FROM public.users AS u
  WHERE u.id = (SELECT auth.uid())
    AND u.is_active = TRUE
  LIMIT 1;
$function$;

REVOKE ALL PRIVILEGES ON FUNCTION public.current_user_tenant_id()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_tenant_id()
  TO authenticated;

-- RLS is enabled on these tables in production; keep it enabled and replace
-- only the named JalurStok read policy so this block is safe to rerun.
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.location_stocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_ledgers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_opnames ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_stock_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transaction_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transaction_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_transfer_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_stock_return_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transaction_return_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS jalurstok_tenant_select ON public.tenants;
CREATE POLICY jalurstok_tenant_select ON public.tenants
  FOR SELECT TO authenticated
  USING (id = (SELECT public.current_user_tenant_id()));

DROP POLICY IF EXISTS jalurstok_tenant_select ON public.tenant_subscriptions;
CREATE POLICY jalurstok_tenant_select ON public.tenant_subscriptions
  FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.current_user_tenant_id()));

DROP POLICY IF EXISTS jalurstok_tenant_select ON public.locations;
CREATE POLICY jalurstok_tenant_select ON public.locations
  FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.current_user_tenant_id()));

-- A user's row is the only row exposed through the users table. The API uses
-- service_role for tenant-wide user administration.
DROP POLICY IF EXISTS jalurstok_tenant_select ON public.users;
CREATE POLICY jalurstok_tenant_select ON public.users
  FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()));

DROP POLICY IF EXISTS jalurstok_tenant_select ON public.location_stocks;
CREATE POLICY jalurstok_tenant_select ON public.location_stocks
  FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.current_user_tenant_id()));

DROP POLICY IF EXISTS jalurstok_tenant_select ON public.stock_ledgers;
CREATE POLICY jalurstok_tenant_select ON public.stock_ledgers
  FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.current_user_tenant_id()));

DROP POLICY IF EXISTS jalurstok_tenant_select ON public.stock_transfers;
CREATE POLICY jalurstok_tenant_select ON public.stock_transfers
  FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.current_user_tenant_id()));

DROP POLICY IF EXISTS jalurstok_tenant_select ON public.transactions;
CREATE POLICY jalurstok_tenant_select ON public.transactions
  FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.current_user_tenant_id()));

DROP POLICY IF EXISTS jalurstok_tenant_select ON public.stock_opnames;
CREATE POLICY jalurstok_tenant_select ON public.stock_opnames
  FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.current_user_tenant_id()));

DROP POLICY IF EXISTS jalurstok_tenant_select ON public.sales_stock_returns;
CREATE POLICY jalurstok_tenant_select ON public.sales_stock_returns
  FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.current_user_tenant_id()));

DROP POLICY IF EXISTS jalurstok_tenant_select ON public.transaction_returns;
CREATE POLICY jalurstok_tenant_select ON public.transaction_returns
  FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.current_user_tenant_id()));

-- Child rows inherit tenant scope through their parent table.
DROP POLICY IF EXISTS jalurstok_tenant_select ON public.transaction_items;
CREATE POLICY jalurstok_tenant_select ON public.transaction_items
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.transactions AS parent
    WHERE parent.id = transaction_items.transaction_id
      AND parent.tenant_id = (SELECT public.current_user_tenant_id())
  ));

DROP POLICY IF EXISTS jalurstok_tenant_select ON public.stock_transfer_items;
CREATE POLICY jalurstok_tenant_select ON public.stock_transfer_items
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.stock_transfers AS parent
    WHERE parent.id = stock_transfer_items.transfer_id
      AND parent.tenant_id = (SELECT public.current_user_tenant_id())
  ));

DROP POLICY IF EXISTS jalurstok_tenant_select ON public.sales_stock_return_items;
CREATE POLICY jalurstok_tenant_select ON public.sales_stock_return_items
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.sales_stock_returns AS parent
    WHERE parent.id = sales_stock_return_items.return_id
      AND parent.tenant_id = (SELECT public.current_user_tenant_id())
  ));

DROP POLICY IF EXISTS jalurstok_tenant_select ON public.transaction_return_items;
CREATE POLICY jalurstok_tenant_select ON public.transaction_return_items
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.transaction_returns AS parent
    WHERE parent.id = transaction_return_items.return_id
      AND parent.tenant_id = (SELECT public.current_user_tenant_id())
  ));

-- Grant SELECT only to the non-sensitive tenant-scoped read model.
GRANT SELECT ON TABLE
  public.tenants,
  public.tenant_subscriptions,
  public.locations,
  public.users,
  public.location_stocks,
  public.stock_ledgers,
  public.stock_transfers,
  public.transactions,
  public.stock_opnames,
  public.sales_stock_returns,
  public.transaction_returns,
  public.transaction_items,
  public.stock_transfer_items,
  public.sales_stock_return_items,
  public.transaction_return_items
TO authenticated;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE
  public.tenants,
  public.tenant_subscriptions,
  public.locations,
  public.users,
  public.location_stocks,
  public.stock_ledgers,
  public.stock_transfers,
  public.transactions,
  public.stock_opnames,
  public.sales_stock_returns,
  public.transaction_returns,
  public.transaction_items,
  public.stock_transfer_items,
  public.sales_stock_return_items,
  public.transaction_return_items
FROM PUBLIC, anon, authenticated;

-- 6. Revoke EXECUTE from browser/public roles on every SECURITY DEFINER
-- function in public, including renamed internal implementations. The API
-- uses the service-role client for every .rpc() call.
DO $privileges$
DECLARE
  v_function RECORD;
BEGIN
  FOR v_function IN
    SELECT p.oid, p.oid::pg_catalog.regprocedure AS signature
    FROM pg_catalog.pg_proc AS p
    JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
      AND p.prosecdef = TRUE
  LOOP
    EXECUTE pg_catalog.format(
      'REVOKE ALL PRIVILEGES ON FUNCTION %s FROM PUBLIC, anon, authenticated',
      v_function.signature
    );
    EXECUTE pg_catalog.format(
      'GRANT EXECUTE ON FUNCTION %s TO service_role',
      v_function.signature
    );
  END LOOP;
END;
$privileges$;

-- 7. RLS does not replace SQL privileges. The sensitive tables below intentionally
-- receive no SELECT policy and no SELECT grant. Revoke explicitly as a final guard.
-- Explicitly preserve the revocation from 20261218210000 and protect the
-- product-import staging table as well.
REVOKE SELECT ON TABLE
  public.products,
  public.operating_expenses,
  public.tenant_audit_logs,
  public.sales_deposits,
  public.support_reports,
  public.system_error_events,
  public.product_import_batches
FROM PUBLIC, anon, authenticated;

