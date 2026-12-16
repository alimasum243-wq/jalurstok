-- Role operations: Sales cash remittances.
CREATE TABLE IF NOT EXISTS public.sales_deposits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  sales_user_id UUID NOT NULL REFERENCES public.users(id),
  sales_location_id UUID NOT NULL REFERENCES public.locations(id),
  deposit_date DATE NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Jakarta')::date,
  sales_total NUMERIC(14,2) NOT NULL DEFAULT 0,
  cash_received NUMERIC(14,2) NOT NULL DEFAULT 0,
  non_cash_received NUMERIC(14,2) NOT NULL DEFAULT 0,
  deposit_amount NUMERIC(14,2) NOT NULL CHECK (deposit_amount >= 0),
  notes TEXT,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACCEPTED','NEEDS_CORRECTION')),
  reviewed_by UUID REFERENCES public.users(id),
  reviewed_at TIMESTAMPTZ,
  review_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,sales_user_id,deposit_date)
);
CREATE INDEX IF NOT EXISTS sales_deposits_tenant_date_idx
  ON public.sales_deposits (tenant_id,deposit_date DESC);
ALTER TABLE public.sales_deposits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sales_deposits FROM PUBLIC, anon, authenticated;
