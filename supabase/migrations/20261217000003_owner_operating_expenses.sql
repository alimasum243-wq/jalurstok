-- Owner operating expenses for period-based operating profit reporting.
CREATE TABLE IF NOT EXISTS public.operating_expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  expense_date DATE NOT NULL,
  category VARCHAR(24) NOT NULL CHECK (category IN (
    'RENT', 'SALARY', 'UTILITIES', 'TRANSPORT', 'PACKAGING',
    'MARKETING', 'MAINTENANCE', 'OTHER'
  )),
  description VARCHAR(160) NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 160),
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0 AND amount <= 1000000000000),
  payment_method VARCHAR(16) NOT NULL CHECK (payment_method IN ('CASH', 'TRANSFER', 'QRIS', 'OTHER')),
  created_by UUID NOT NULL REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS operating_expenses_tenant_date_idx
  ON public.operating_expenses (tenant_id, expense_date DESC, created_at DESC);

ALTER TABLE public.operating_expenses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.operating_expenses FROM PUBLIC, anon, authenticated;
