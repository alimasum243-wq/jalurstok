-- Mirror the narrow AR/AP and postgres table-default hardening already applied
-- to Production during Gelombang 1. Additive migration; no business data changes.

REVOKE ALL ON TABLE
  public.customers,
  public.customer_receivables,
  public.customer_receivable_payments,
  public.supplier_payables,
  public.supplier_payable_payments
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.customers,
  public.customer_receivables,
  public.customer_receivable_payments,
  public.supplier_payables,
  public.supplier_payable_payments
TO service_role;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
