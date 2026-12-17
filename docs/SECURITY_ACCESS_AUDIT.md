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
