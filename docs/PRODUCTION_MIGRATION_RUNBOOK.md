# Production Supabase migration runbook

## Safety model

- This workflow is manual-only; it never runs on push, pull request, or deploy.
- Both operations use the GitHub Environment named `production`.
- `preview` links to the production project, prints migration history, and runs `supabase db push --dry-run`. It does not apply SQL or alter migration history.
- `apply` requires the exact confirmation text `APPLY`. Configure required reviewers on the GitHub `production` environment before using it.
- Migration history repair is opt-in. Only versions explicitly entered in `verified_applied_versions` are marked applied. The workflow verifies each version has exactly one matching migration file.
- After repair, the workflow applies the remaining migrations in timestamp order and prints the resulting history.

## Required GitHub Environment secrets

Create these secrets under **Settings → Environments → production**:

- `SUPABASE_ACCESS_TOKEN`: Supabase personal access token.
- `SUPABASE_DB_PASSWORD`: production database password.

The project reference is pinned in the workflow to `excrhbvkvbgjkzuwbvzc`; secrets are never written to repository files.

## Required environment protection

In **Settings → Environments → production**, configure at least one required reviewer. Restrict deployment branches to `main` and the dedicated migration workflow branch/PR as appropriate. Do not allow self-approval if your GitHub plan and team setup support that restriction.

## Operating procedure

1. Run `Supabase Production Migration` with `operation=preview` and `verified_applied_versions=NONE`.
2. Review the complete migration list and dry-run output. The production project has existing data and previously showed migration-history drift; do not assume every missing version is safe to repair.
3. For each migration missing from remote history, compare its SQL effects with the live schema and function/privilege state. Only versions proven already applied in full may be supplied as a comma-separated list. Never mark a feature migration as applied merely because some of its objects exist.
4. Run preview again after deciding the exact repair list.
5. Only after the list is independently verified, run `operation=apply`, enter that exact list (or `NONE`), and type `APPLY`. GitHub Environment approval must also be granted.
6. Review the apply logs and final migration history. If any migration fails, stop; do not repeatedly rerun or manually edit `supabase_migrations.schema_migrations`.

## Important

The workflow does not perform schema introspection to prove a migration's effects. The operator is responsible for verifying every version supplied for history repair. `migration repair` changes migration tracking only; it does not execute the migration SQL. Pending migrations are executed by `db push`. No production migration is run by creating or merging this PR.


## Migration 20261217220000 — sales voids and tenant audit

**Required before deploying the matching API/web commit.** Apply `supabase/migrations/20261217220000_sales_void_and_tenant_audit.sql` through the repository's approved Supabase migration workflow. Do not run this against production by pasting ad-hoc statements or by editing historical migrations.

This migration:
- Adds `voided_at`, `voided_by`, and `void_reason` to `public.transactions`.
- Creates `transaction_returns`, `transaction_return_items`, and `tenant_audit_logs`, enables RLS, revokes all privileges from PUBLIC/anon/authenticated, and grants table access only to `service_role`.
- Adds `public.void_sale_transaction(UUID, UUID, UUID, TEXT)`, a transaction-atomic, tenant-scoped, OWNER-validated stock restoration RPC. It uses `SECURITY DEFINER SET search_path = ''`; execution is revoked from PUBLIC/anon/authenticated and granted only to service_role.
- Replaces `platform_admin_sales_analytics` to exclude voided sales.

**Deployment order:** 1) review/apply this migration and verify it appears in Supabase migration history; 2) run repository tests/typechecks/build; 3) deploy Worker and Pages. The API will fail to cancel sales and audit endpoints will fail until the migration is applied. Do not deploy the API first.

**Post-migration verification:** confirm the three tables have RLS enabled; verify no anon/authenticated table privileges and service_role grants; verify the RPC has no public EXECUTE; test an OWNER void on a non-production tenant and confirm one return header, matching item rows, positive SALE_VOID stock ledger rows, increased location stock, and an audit event; retry the same transaction and confirm it is rejected without a second stock increase. Verify tenant A cannot void tenant B's transaction.

## Migration 20261218020000 — product Excel import (Batch 1)

**Required before deploying the matching API/web commit.** Apply `supabase/migrations/20261218020000_product_excel_import.sql` through the approved manual Supabase Production Migration workflow.

This migration:
- Adds nullable `public.products.brand VARCHAR(80)`; existing products are unchanged.
- Creates `public.product_import_batches` with tenant and actor references, per-tenant idempotency uniqueness, bounded row counts, JSONB result summary, and creation timestamp.
- Enables RLS, revokes all table privileges from PUBLIC/anon/authenticated, and grants table privileges only to `service_role`.
- Does not modify `location_stocks`, `stock_ledgers`, existing product rows, or historical migrations.

Deployment order: review the SQL and production schema first; run the migration workflow in preview; obtain required production environment approval; apply; verify the new column/table, RLS and ACLs; then deploy the API and web assets. Do not apply this migration by ad-hoc SQL in production.

Post-migration checks: verify `products.brand` is nullable; `product_import_batches` has RLS enabled and no anon/authenticated privileges; verify `(tenant_id, idempotency_key)` is unique; run tenant A/B isolation checks; retry one import with the same idempotency key and confirm it returns the original batch result; confirm import creates product master rows only and no stock or ledger rows.
