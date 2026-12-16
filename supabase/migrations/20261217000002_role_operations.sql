-- Role operations: cashier shifts and Sales cash remittances.
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS cashier_shift_id UUID;

CREATE TABLE IF NOT EXISTS public.cashier_shifts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  cashier_id UUID NOT NULL REFERENCES public.users(id),
  location_id UUID NOT NULL REFERENCES public.locations(id),
  opening_cash NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (opening_cash >= 0),
  cash_sales NUMERIC(14,2) NOT NULL DEFAULT 0,
  non_cash_sales NUMERIC(14,2) NOT NULL DEFAULT 0,
  expected_cash NUMERIC(14,2) NOT NULL DEFAULT 0,
  counted_cash NUMERIC(14,2),
  cash_variance NUMERIC(14,2),
  status VARCHAR(16) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED')),
  opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((status='OPEN' AND closed_at IS NULL AND counted_cash IS NULL) OR (status='CLOSED' AND closed_at IS NOT NULL AND counted_cash IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS cashier_shifts_one_open_per_cashier
  ON public.cashier_shifts (tenant_id,cashier_id) WHERE status='OPEN';
CREATE INDEX IF NOT EXISTS cashier_shifts_tenant_opened_idx
  ON public.cashier_shifts (tenant_id,opened_at DESC);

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
  proof_url TEXT,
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
ALTER TABLE public.cashier_shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_deposits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.cashier_shifts, public.sales_deposits FROM PUBLIC, anon, authenticated;
