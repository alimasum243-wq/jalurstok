CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS public.platform_admins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(254) UNIQUE NOT NULL,
  name VARCHAR(120) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.subscription_plans (
  id VARCHAR(32) PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  price_monthly NUMERIC(12,2) NOT NULL DEFAULT 0,
  price_yearly NUMERIC(12,2) NOT NULL DEFAULT 0,
  max_warehouses INT NOT NULL DEFAULT 1,
  max_sales_or_stores INT NOT NULL DEFAULT 1,
  allow_stock_transfer BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.subscription_plans (id, name, price_monthly, price_yearly, max_warehouses, max_sales_or_stores, allow_stock_transfer)
VALUES
  ('STARTER', 'Starter Toko', 99000, 990000, 1, 1, false),
  ('SALES_PRO', 'Bisnis & Sales Kanvas', 229000, 2290000, 1, 3, true),
  ('WHOLESALE', 'Grosir Multi-Gudang', 449000, 4490000, 3, 10, true)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.tenants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_name VARCHAR(120) NOT NULL,
  phone VARCHAR(30),
  address TEXT,
  is_suspended BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.tenant_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  plan_id VARCHAR(32) NOT NULL REFERENCES public.subscription_plans(id),
  extra_sales_slots INT NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'TRIALING',
  billing_cycle VARCHAR(20) NOT NULL DEFAULT 'MONTHLY',
  current_period_end TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL,
  type VARCHAR(20) NOT NULL CHECK (type IN ('WAREHOUSE', 'STORE', 'SALES_AGENT')),
  is_locked BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  assigned_location_id UUID REFERENCES public.locations(id) ON DELETE SET NULL,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(254) NOT NULL,
  role VARCHAR(20) NOT NULL CHECK (role IN ('OWNER', 'WAREHOUSE_ADMIN', 'CASHIER', 'SALES', 'SUPER_ADMIN')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  sku VARCHAR(64) NOT NULL,
  barcode VARCHAR(64),
  name VARCHAR(160) NOT NULL,
  base_unit VARCHAR(32) NOT NULL DEFAULT 'PCS',
  purchase_unit VARCHAR(32),
  conversion_rate INT NOT NULL DEFAULT 1 CHECK (conversion_rate >= 1),
  cost_price NUMERIC(14,2) NOT NULL DEFAULT 0,
  retail_price NUMERIC(14,2) NOT NULL DEFAULT 0,
  wholesale_price NUMERIC(14,2),
  wholesale_min_qty INT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, sku)
);

CREATE TABLE IF NOT EXISTS public.location_stocks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  location_id UUID NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  quantity INT NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (location_id, product_id)
);

CREATE TABLE IF NOT EXISTS public.stock_ledgers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  location_id UUID NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  reference_type VARCHAR(32) NOT NULL,
  reference_id UUID,
  qty_change INT NOT NULL,
  balance_after INT NOT NULL,
  notes TEXT,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.stock_transfers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  from_location_id UUID NOT NULL REFERENCES public.locations(id),
  to_location_id UUID NOT NULL REFERENCES public.locations(id),
  status VARCHAR(20) NOT NULL DEFAULT 'COMPLETED',
  notes TEXT,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.stock_transfer_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id UUID NOT NULL REFERENCES public.stock_transfers(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id),
  qty INT NOT NULL CHECK (qty > 0)
);

CREATE TABLE IF NOT EXISTS public.transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  location_id UUID NOT NULL REFERENCES public.locations(id),
  user_id UUID NOT NULL REFERENCES public.users(id),
  invoice_number VARCHAR(64) NOT NULL,
  customer_name VARCHAR(120),
  customer_phone VARCHAR(30),
  total_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  payment_method VARCHAR(20) NOT NULL CHECK (payment_method IN ('CASH', 'TRANSFER', 'QRIS')),
  offline_sync_id VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, invoice_number),
  UNIQUE (tenant_id, offline_sync_id)
);

CREATE TABLE IF NOT EXISTS public.transaction_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id UUID NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id),
  cost_price_snapshot NUMERIC(14,2) NOT NULL,
  selling_price NUMERIC(14,2) NOT NULL,
  qty INT NOT NULL CHECK (qty > 0),
  subtotal NUMERIC(14,2) NOT NULL
);

CREATE OR REPLACE FUNCTION public.register_tenant(
  p_auth_user_id UUID,
  p_company_name TEXT,
  p_full_name TEXT,
  p_email TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tenant_id UUID;
  v_warehouse_id UUID;
BEGIN
  INSERT INTO public.tenants (business_name)
  VALUES (p_company_name)
  RETURNING id INTO v_tenant_id;

  INSERT INTO public.locations (tenant_id, name, type)
  VALUES (v_tenant_id, 'Gudang Pusat', 'WAREHOUSE')
  RETURNING id INTO v_warehouse_id;

  INSERT INTO public.users (id, tenant_id, assigned_location_id, name, email, role)
  VALUES (p_auth_user_id, v_tenant_id, v_warehouse_id, p_full_name, p_email, 'OWNER');

  INSERT INTO public.tenant_subscriptions (tenant_id, plan_id, status, billing_cycle, current_period_end)
  VALUES (v_tenant_id, 'SALES_PRO', 'TRIALING', 'MONTHLY', now() + interval '14 days');

  RETURN jsonb_build_object(
    'tenant_id', v_tenant_id,
    'warehouse_id', v_warehouse_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.process_sale_transaction(
  p_tenant_id UUID,
  p_location_id UUID,
  p_user_id UUID,
  p_invoice_number TEXT,
  p_customer_name TEXT,
  p_customer_phone TEXT,
  p_payment_method TEXT,
  p_offline_sync_id TEXT,
  p_items JSONB
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tx_id UUID;
  v_total NUMERIC(14,2) := 0;
  v_item JSONB;
  v_product_id UUID;
  v_qty INT;
  v_price NUMERIC(14,2);
  v_cost NUMERIC(14,2);
  v_curr_stock INT;
  v_new_stock INT;
  v_subtotal NUMERIC(14,2);
BEGIN
  IF p_offline_sync_id IS NOT NULL THEN
    SELECT id INTO v_tx_id FROM public.transactions
    WHERE tenant_id = p_tenant_id AND offline_sync_id = p_offline_sync_id;
    IF v_tx_id IS NOT NULL THEN
      RETURN jsonb_build_object('transaction_id', v_tx_id, 'duplicate', true);
    END IF;
  END IF;

  INSERT INTO public.transactions (
    tenant_id, location_id, user_id, invoice_number,
    customer_name, customer_phone, total_amount, payment_method, offline_sync_id
  ) VALUES (
    p_tenant_id, p_location_id, p_user_id, p_invoice_number,
    p_customer_name, p_customer_phone, 0, p_payment_method, p_offline_sync_id
  ) RETURNING id INTO v_tx_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_product_id := (v_item->>'product_id')::UUID;
    v_qty := (v_item->>'qty')::INT;
    v_price := (v_item->>'selling_price')::NUMERIC;

    SELECT cost_price INTO v_cost FROM public.products
    WHERE id = v_product_id AND tenant_id = p_tenant_id;
    IF v_cost IS NULL THEN
      RAISE EXCEPTION 'Produk tidak ditemukan: %', v_product_id;
    END IF;

    SELECT quantity INTO v_curr_stock FROM public.location_stocks
    WHERE location_id = p_location_id AND product_id = v_product_id
    FOR UPDATE;

    IF COALESCE(v_curr_stock, 0) < v_qty THEN
      RAISE EXCEPTION 'Stok tidak mencukupi untuk produk %', v_product_id;
    END IF;

    v_new_stock := v_curr_stock - v_qty;
    v_subtotal := v_price * v_qty;
    v_total := v_total + v_subtotal;

    UPDATE public.location_stocks
    SET quantity = v_new_stock, updated_at = now()
    WHERE location_id = p_location_id AND product_id = v_product_id;

    INSERT INTO public.transaction_items (
      transaction_id, product_id, cost_price_snapshot, selling_price, qty, subtotal
    ) VALUES (
      v_tx_id, v_product_id, v_cost, v_price, v_qty, v_subtotal
    );

    INSERT INTO public.stock_ledgers (
      tenant_id, location_id, product_id, reference_type, reference_id,
      qty_change, balance_after, notes, created_by
    ) VALUES (
      p_tenant_id, p_location_id, v_product_id, 'SALE', v_tx_id,
      -v_qty, v_new_stock, 'Penjualan ' || p_invoice_number, p_user_id
    );
  END LOOP;

  UPDATE public.transactions SET total_amount = v_total WHERE id = v_tx_id;

  RETURN jsonb_build_object(
    'transaction_id', v_tx_id,
    'invoice_number', p_invoice_number,
    'total_amount', v_total,
    'duplicate', false
  );
END;
$$;
