# Security access audit and hardening

Audit baseline: `main` commit `f19b1e60909cacf5506e6c871a96f35e093d4067` (17 December 2026).

## Access model

- Browser code uses Supabase Auth for user sessions and sends the access token to the Hono API.
- The API validates the token with `auth.getUser()`, then loads the user's active profile by the verified Auth user ID.
- Tenant identity and assigned location are read from the database profile. Request parameters are not trusted as tenant identity.
- Business data access uses the server-side `service_role` client. Every tenant-owned query must include the authenticated profile's `tenant_id`; assigned roles must additionally be restricted to their assigned location.
- The Superadmin API is excluded from tenant middleware only because its router applies `platformAdminMiddleware` to every route and checks the verified Auth user ID against `platform_admins`.

## Production database verification

Read-only catalog checks were run against the linked production project on 17 December 2026.

- All 21 public base tables returned by the catalog check have RLS enabled.
- `anon` and `authenticated` have no SELECT or INSERT table privileges on those tables.
- `service_role` has the expected SELECT and INSERT privileges.
- All seven public `SECURITY DEFINER` RPCs have an empty `search_path` and explicit execute ACLs for `service_role` only:
  - `register_tenant`
  - `process_sale_transaction`
  - `process_stock_inbound`
  - `process_stock_transfer`
  - `process_stock_opname`
  - `process_sales_stock_return`
  - `platform_admin_sales_analytics`

No production schema, data, privilege, or Auth setting was changed during this audit.

## Code hardening in this PR

- Superadmin sensitive reads now require a successful audit insert before querying or returning protected data.
- Superadmin mutations write a durable `*_REQUESTED` audit event before the side effect. If that precondition fails, the mutation is cancelled.
- Successful report updates, password-reset requests, and tenant suspension changes also record a success event. A failed success-event write is surfaced as HTTP 503; the prior request event remains available for investigation.
- Source contract tests cover verified-profile tenant derivation, tenant predicates in tenant-facing route modules, server-side role gates, public middleware bypass boundaries, frontend service-role-key exclusion, Superadmin audit gates, and the expected `SECURITY DEFINER` RPC privilege declarations.

## Rate limiting and authentication abuse controls

- Tenant registration calls Supabase Auth `signUp()`; login and ordinary password recovery are handled directly by Supabase Auth from the browser. These flows therefore depend on Supabase Auth's project-level rate limits and CAPTCHA/anti-abuse settings.
- This repository does not contain a shared, durable API rate-limit store. An in-memory Worker counter would not be a reliable security boundary across isolates or locations and is intentionally not used.
- Configure and verify Supabase Auth rate limits and CAPTCHA/Turnstile in the Supabase Auth settings. Add a Cloudflare rate-limiting rule for `POST /api/auth/register-tenant` at the JalurStok zone as an additional edge control. Apply limits conservatively and monitor legitimate signup traffic before tightening them.
- These dashboard controls are operational settings, not source-code changes. They are not claimed as completed by this PR.

## Verification boundaries

The new Node tests are source-contract tests. They protect critical implementation patterns in CI but do not replace authenticated integration tests against two isolated tenants. A separate non-production integration suite should create tenant A and tenant B fixtures, then exercise every route and RPC with each role and with cross-tenant IDs. Production credentials and production business rows must not be used for that suite.

Supabase Auth's Leaked Password Protection remains a dashboard-level setting and must be enabled separately after confirming plan availability.


## Tenant subscription, sales void, and tenant audit controls (2026-12-17)

- Superadmin subscription writes use `PATCH /api/superadmin/tenants/:id/subscription`, guarded by `platformAdminMiddleware`, a required request audit event, and a success audit event. Tenant subscription lookup selects the newest row by `created_at DESC`, matching `authMiddleware`.
- Owner-only sale cancellation uses `POST /api/transactions/:id/void` with a mandatory 1–500 character reason. The `void_sale_transaction` SECURITY DEFINER RPC locks the tenant-scoped transaction, checks the active OWNER belongs to the same tenant, rejects duplicate voids, restores stock at the original location, records positive `SALE_VOID` stock ledger entries, persists return header/items, and appends a tenant audit record in the same database transaction.
- `transaction_returns`, `transaction_return_items`, and `tenant_audit_logs` have RLS enabled and no privileges for PUBLIC, anon, or authenticated. Only `service_role` has table privileges; RPC execution is revoked from public roles and granted only to `service_role`. The RPC uses a blank search path and fully qualified object names.
- `GET /api/operations/audit-logs` is OWNER-only and returns at most 100 newest events scoped to the authenticated tenant. Product, employee, location shift, deposit review, and sale void activity are recorded.
- All transaction revenue, COGS, gross/operating profit, payment totals, transaction counts, and platform analytics exclude records with `voided_at IS NOT NULL`. History continues to show the void status and mandatory reason.
- No customer credit/receivables, supplier debt/payables, discounts, or cashier shift close/reconciliation workflows are implemented.
- CSV downloads include UTF-8 BOM, quoted cells, escaped quotes, and formula-injection prefix protection.
- Camera barcode scanning uses the rear camera where supported; camera tracks are stopped on close or successful detection. Manual barcode entry remains available when permissions or browser support are unavailable.


## User feedback and Control Panel updates (2026-12-18)

- Authenticated users submit categorized feedback through `POST /api/support/reports`. Accepted categories are `SUGGESTION`, `ISSUE`, `UI_UX`, and `OTHER`; the API derives `tenant_id` and `user_id` from the verified authenticated profile and validates the optional in-app `page_path`.
- Migration `20261218010000_support_feedback_categories.sql` adds `support_reports.category VARCHAR(32) NOT NULL DEFAULT 'ISSUE'`, preserving existing rows and classifying legacy reports as issues. It also adds a category/status/time index.
- Superadmin report reads and updates remain behind `platformAdminMiddleware`, audit the request before protected reads/writes, and permit only the four feedback categories and the existing bounded report statuses. `admin_notes` is persisted through `PATCH /api/superadmin/reports/:id`.
- The browser no longer posts automatic runtime errors to `/api/support/events`; the Superadmin UI no longer exposes technical Error API logs. The underlying historical `system_error_events` table is retained for compatibility and is not exposed in the Control Panel.
- Platform omzet analytics exclude voided transactions at the database function level. The Control Panel presents three separated work areas: Ringkasan & Omzet, Daftar Usaha, and Masukan & Saran.
- The migration is committed to the repository only. It has **not** been applied to Supabase Production; production deployment must apply this migration before categorized feedback submissions can be stored.

## Product Excel import — Batch 1 (2026-12-18)

- `products.brand` is an optional `VARCHAR(80)` field. Existing product rows remain valid.
- `product_import_batches` has RLS enabled, no privileges for PUBLIC/anon/authenticated, and table privileges only for `service_role`. Its unique key is scoped to `(tenant_id, idempotency_key)`.
- `POST /api/products/import/preview` and `POST /api/products/import/commit` are restricted server-side to OWNER and WAREHOUSE_ADMIN. Both derive tenant identity only from the authenticated profile; caller-supplied tenant identifiers are not accepted.
- Preview checks active and inactive products for case-insensitive SKU and barcode collisions, exact normalized name/brand/unit matches, and high-similarity names. A tenant-scoped unique index on `lower(sku)` closes case-variant insert races. Definite duplicates are skipped; possible/similar matches require an explicit per-row decision.
- Commit stores a batch summary and `PRODUCT_BULK_IMPORTED` tenant audit event. The operation inserts only `products` rows; it must not write `location_stocks` or `stock_ledgers`. New products therefore begin with no recorded stock.
- The browser parses `.xlsx` files with ExcelJS, limits each batch to 1,000 rows and 10 MB, rejects formula cells, and prefixes formula-like text in generated reports.
- Product listing supports bounded `limit` and `offset` pagination plus tenant-scoped `q` search. Product records with prior transactions remain subject to the existing deactivation workflow; no hard-delete path is introduced.
