-- Supplier payables phase 2. Additive only; does not mutate purchasing, inventory, POS or AVCO.
CREATE TABLE IF NOT EXISTS public.supplier_payables (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
 supplier_id uuid NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
 purchase_id uuid NULL REFERENCES public.stock_purchases(id) ON DELETE SET NULL,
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
CREATE INDEX IF NOT EXISTS supplier_payables_tenant_status_due_idx ON public.supplier_payables(tenant_id,status,due_date);
CREATE INDEX IF NOT EXISTS supplier_payables_tenant_supplier_idx ON public.supplier_payables(tenant_id,supplier_id);
ALTER TABLE public.supplier_payables ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.supplier_payable_payments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
 payable_id uuid NOT NULL REFERENCES public.supplier_payables(id) ON DELETE RESTRICT,
 amount numeric(14,2) NOT NULL CHECK (amount > 0),
 payment_method text NOT NULL CHECK (payment_method IN ('CASH','TRANSFER','QRIS')),
 paid_at timestamptz NOT NULL DEFAULT now(),
 notes text NULL CHECK (notes IS NULL OR char_length(notes) <= 500),
 created_by uuid NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS supplier_payable_payments_tenant_payable_paid_idx ON public.supplier_payable_payments(tenant_id,payable_id,paid_at DESC);
ALTER TABLE public.supplier_payable_payments ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.reject_supplier_payable_payment_mutation_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
 IF pg_catalog.pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
 RAISE EXCEPTION 'SUPPLIER_PAYABLE_PAYMENT_APPEND_ONLY';
END;
$$;
DROP TRIGGER IF EXISTS supplier_payable_payments_append_only ON public.supplier_payable_payments;
CREATE TRIGGER supplier_payable_payments_append_only
BEFORE UPDATE OR DELETE ON public.supplier_payable_payments
FOR EACH ROW EXECUTE FUNCTION public.reject_supplier_payable_payment_mutation_v1();

CREATE OR REPLACE FUNCTION public.record_supplier_payable_payment_v1(
 p_tenant_id uuid,p_payable_id uuid,p_amount numeric,p_payment_method text,
 p_paid_at timestamptz,p_notes text,p_user_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_payable public.supplier_payables%ROWTYPE; v_paid numeric(14,2); v_status text; v_payment_id uuid;
BEGIN
 IF p_tenant_id IS NULL OR p_payable_id IS NULL OR p_user_id IS NULL OR p_amount IS NULL OR p_amount <= 0
 OR p_payment_method IS NULL OR p_payment_method NOT IN ('CASH','TRANSFER','QRIS')
 OR (p_notes IS NOT NULL AND char_length(p_notes)>500) THEN RAISE EXCEPTION 'PAYABLE_INVALID_PAYMENT'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_payable_id::text || ':payable',0));
 SELECT * INTO v_payable FROM public.supplier_payables
 WHERE id=p_payable_id AND tenant_id=p_tenant_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'PAYABLE_NOT_FOUND'; END IF;
 IF v_payable.status NOT IN ('UNPAID','PARTIAL') THEN RAISE EXCEPTION 'PAYABLE_NOT_PAYABLE'; END IF;
 IF v_payable.paid_amount+p_amount>v_payable.total_amount THEN RAISE EXCEPTION 'PAYABLE_OVERPAYMENT'; END IF;
 v_paid:=v_payable.paid_amount+p_amount;
 v_status:=CASE WHEN v_paid=v_payable.total_amount THEN 'PAID' ELSE 'PARTIAL' END;
 INSERT INTO public.supplier_payable_payments(tenant_id,payable_id,amount,payment_method,paid_at,notes,created_by)
 VALUES(p_tenant_id,p_payable_id,p_amount,p_payment_method,COALESCE(p_paid_at,pg_catalog.now()),NULLIF(pg_catalog.btrim(p_notes),''),p_user_id)
 RETURNING id INTO v_payment_id;
 UPDATE public.supplier_payables SET paid_amount=v_paid,status=v_status,updated_at=pg_catalog.now()
 WHERE id=p_payable_id AND tenant_id=p_tenant_id;
 RETURN pg_catalog.jsonb_build_object('id',p_payable_id,'payment_id',v_payment_id,'total_amount',v_payable.total_amount,
 'paid_amount',v_paid,'outstanding_amount',v_payable.total_amount-v_paid,'status',v_status);
END;
$$;
REVOKE ALL ON FUNCTION public.record_supplier_payable_payment_v1(uuid,uuid,numeric,text,timestamptz,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_supplier_payable_payment_v1(uuid,uuid,numeric,text,timestamptz,text,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.supplier_payables_summary_v1(p_tenant_id uuid,p_today date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
 SELECT pg_catalog.jsonb_build_object(
  'total_outstanding',COALESCE(pg_catalog.sum(total_amount-paid_amount),0),
  'overdue_count',pg_catalog.count(*) FILTER(WHERE due_date IS NOT NULL AND due_date<p_today),
  'unpaid_count',pg_catalog.count(*) FILTER(WHERE status='UNPAID'))
 FROM public.supplier_payables WHERE tenant_id=p_tenant_id AND status IN ('UNPAID','PARTIAL');
$$;
REVOKE ALL ON FUNCTION public.supplier_payables_summary_v1(uuid,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.supplier_payables_summary_v1(uuid,date) TO service_role;
