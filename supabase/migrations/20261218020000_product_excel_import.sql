-- Batch 1: safe product master import. This migration does not touch stock tables.
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS brand VARCHAR(80);

CREATE TABLE IF NOT EXISTS public.product_import_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  idempotency_key VARCHAR(64) NOT NULL,
  source_type VARCHAR(32) NOT NULL DEFAULT 'XLSX',
  total_rows INTEGER NOT NULL DEFAULT 0 CHECK (total_rows BETWEEN 0 AND 1000),
  inserted_count INTEGER NOT NULL DEFAULT 0 CHECK (inserted_count >= 0),
  skipped_count INTEGER NOT NULL DEFAULT 0 CHECK (skipped_count >= 0),
  failed_count INTEGER NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT product_import_batches_tenant_idempotency_unique UNIQUE (tenant_id, idempotency_key)
);

CREATE UNIQUE INDEX IF NOT EXISTS products_tenant_sku_case_insensitive_uidx
  ON public.products (tenant_id, lower(sku));

CREATE INDEX IF NOT EXISTS product_import_batches_tenant_created_idx
  ON public.product_import_batches (tenant_id, created_at DESC);

ALTER TABLE public.product_import_batches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.product_import_batches FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.product_import_batches TO service_role;
