-- Customers and customer receivables phase 1. Safe to re-run; no POS, stock or AVCO mutations.
CREATE TABLE IF NOT EXISTS public.customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 120),
  phone text NULL CHECK (phone IS NULL OR char_length(phone) <= 30),
  address text NULL CHECK (address IS NULL OR char_length(address) <= 300),
  notes text NULL CHECK (notes IS NULL OR char_length(notes) <= 500),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customers_tenant_active_name_idx ON public.customers (tenant_id, is_active, name);
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.customer_receivables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  transaction_id uuid NULL REFERENCES public.transactions(id) ON DELETE SET NULL,
  reference_label text NOT NULL CHECK (char_length(trim(reference_label)) BETWEEN 1 AND 120),
  total_amount numeric(14,2) NOT NULL CHECK (total_amount > 0),
  paid_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0 AND paid_amount <= total_amount),
  due_date date NULL,
  status text NOT NULL DEFAULT 'UNPAID' CHECK (status IN ('UNPAID','PARTIAL','PAID','VOID')),
  notes text NULL CHECK (notes IS NULL OR char_length(notes) <= 500),
  created_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customer_receivables_tenant_status_due_idx ON public.customer_receivables (tenant_id, status, due_date);
CREATE INDEX IF NOT EXISTS customer_receivables_tenant_customer_idx ON public.customer_receivables (tenant_id, customer_id);
ALTER TABLE public.customer_receivables ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.customer_receivable_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  receivable_id uuid NOT NULL REFERENCES public.customer_receivables(id) ON DELETE RESTRICT,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  payment_method text NOT NULL CHECK (payment_method IN ('CASH','TRANSFER','QRIS')),
  paid_at timestamptz NOT NULL DEFAULT now(),
  notes text NULL CHECK (notes IS NULL OR char_length(notes) <= 500),
  created_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customer_receivable_payments_tenant_receivable_paid_idx ON public.customer_receivable_payments (tenant_id, receivable_id, paid_at DESC);
ALTER TABLE public.customer_receivable_payments ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.reject_customer_receivable_payment_mutation_v1()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF pg_catalog.pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'CUSTOMER_RECEIVABLE_PAYMENT_APPEND_ONLY';
END;
$$;
DROP TRIGGER IF EXISTS customer_receivable_payments_append_only ON public.customer_receivable_payments;
CREATE TRIGGER customer_receivable_payments_append_only
BEFORE UPDATE OR DELETE ON public.customer_receivable_payments
FOR EACH ROW EXECUTE FUNCTION public.reject_customer_receivable_payment_mutation_v1();

CREATE OR REPLACE FUNCTION public.record_customer_receivable_payment_v1(
  p_tenant_id uuid,
  p_receivable_id uuid,
  p_amount numeric,
  p_payment_method text,
  p_paid_at timestamptz,
  p_notes text,
  p_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_receivable public.customer_receivables%ROWTYPE;
  v_paid numeric(14,2);
  v_status text;
  v_payment_id uuid;
BEGIN
  IF p_tenant_id IS NULL OR p_receivable_id IS NULL OR p_user_id IS NULL
     OR p_amount IS NULL OR p_amount <= 0
     OR p_payment_method IS NULL OR p_payment_method NOT IN ('CASH','TRANSFER','QRIS')
     OR (p_notes IS NOT NULL AND char_length(p_notes) > 500) THEN
    RAISE EXCEPTION 'RECEIVABLE_INVALID_PAYMENT';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_receivable_id::text || ':receivable', 0)
  );

  SELECT * INTO v_receivable
  FROM public.customer_receivables
  WHERE id = p_receivable_id AND tenant_id = p_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'RECEIVABLE_NOT_FOUND'; END IF;
  IF v_receivable.status NOT IN ('UNPAID','PARTIAL') THEN
    RAISE EXCEPTION 'RECEIVABLE_NOT_PAYABLE';
  END IF;
  IF v_receivable.paid_amount + p_amount > v_receivable.total_amount THEN
    RAISE EXCEPTION 'RECEIVABLE_OVERPAYMENT';
  END IF;

  v_paid := v_receivable.paid_amount + p_amount;
  v_status := CASE WHEN v_paid = v_receivable.total_amount THEN 'PAID' ELSE 'PARTIAL' END;

  INSERT INTO public.customer_receivable_payments
    (tenant_id, receivable_id, amount, payment_method, paid_at, notes, created_by)
  VALUES
    (p_tenant_id, p_receivable_id, p_amount, p_payment_method,
     COALESCE(p_paid_at, pg_catalog.now()), NULLIF(pg_catalog.btrim(p_notes), ''), p_user_id)
  RETURNING id INTO v_payment_id;

  UPDATE public.customer_receivables
  SET paid_amount = v_paid, status = v_status, updated_at = pg_catalog.now()
  WHERE id = p_receivable_id AND tenant_id = p_tenant_id;

  RETURN pg_catalog.jsonb_build_object(
    'id', p_receivable_id, 'payment_id', v_payment_id,
    'total_amount', v_receivable.total_amount, 'paid_amount', v_paid,
    'outstanding_amount', v_receivable.total_amount - v_paid, 'status', v_status
  );
END;
$$;
REVOKE ALL ON FUNCTION public.record_customer_receivable_payment_v1(uuid,uuid,numeric,text,timestamptz,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_customer_receivable_payment_v1(uuid,uuid,numeric,text,timestamptz,text,uuid) TO service_role;


CREATE OR REPLACE FUNCTION public.customer_receivables_summary_v1(
  p_tenant_id uuid,
  p_today date
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'total_outstanding', COALESCE(pg_catalog.sum(total_amount - paid_amount), 0),
    'overdue_count', pg_catalog.count(*) FILTER (WHERE due_date IS NOT NULL AND due_date < p_today),
    'unpaid_count', pg_catalog.count(*) FILTER (WHERE status = 'UNPAID')
  )
  FROM public.customer_receivables
  WHERE tenant_id = p_tenant_id
    AND status IN ('UNPAID','PARTIAL');
$$;
REVOKE ALL ON FUNCTION public.customer_receivables_summary_v1(uuid,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.customer_receivables_summary_v1(uuid,date) TO service_role;
