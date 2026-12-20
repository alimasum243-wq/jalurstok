-- Remove only redundant, non-constraint indexes whose definitions were
-- verified identical in both Production and Staging.
-- Keep operating_expenses_tenant_date_idx and
-- transaction_return_items_return_id_idx as the canonical indexes.

DROP INDEX IF EXISTS public.operating_expenses_tenant_date_created_idx;
DROP INDEX IF EXISTS public.transaction_return_items_return_idx;
