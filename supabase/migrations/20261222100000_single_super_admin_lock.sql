-- Enforce the Single Super Admin model at the database level.
CREATE UNIQUE INDEX IF NOT EXISTS platform_admins_singleton_uidx
  ON public.platform_admins ((true));

-- Tenant users must use tenant-scoped application roles only.
ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS users_role_check;

ALTER TABLE public.users
  ADD CONSTRAINT users_role_check
  CHECK (role IN ('OWNER', 'WAREHOUSE_ADMIN', 'CASHIER', 'SALES'));
