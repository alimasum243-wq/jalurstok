import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");

test("tenant registration requires and persists a normalized Indonesian phone number", async () => {
  const [authPage, authRoute] = await Promise.all([
    read("apps/web/src/pages/AuthPage.tsx"),
    read("apps/api/src/routes/auth.ts")
  ]);
  assert.match(authPage, /Nomor Telepon \/ WhatsApp/);
  assert.match(authPage, /required[^>]*placeholder="08xxxxxxxxxx"/);
  assert.match(authPage, /phone:normalizedPhone/);
  assert.match(authPage, /captchaToken:token/);
  assert.ok(authRoute.includes("captchaToken: z.string().trim().min(1)"));
  assert.ok(authRoute.includes("options: { data: { full_name }, captchaToken }"));
  assert.match(authRoute, /phone: z\.string\(\)/);
  assert.match(authRoute, /function normalizePhone/);
  assert.match(authRoute, /update\(\{ phone \}\)\.eq\("id", registration\.tenant_id\)/);
  assert.match(authRoute, /Tenant registration cleanup incomplete/);
});

test("owner dashboard guides owners to complete all business profile fields", async () => {
  const [app, dashboard] = await Promise.all([
    read("apps/web/src/App.tsx"),
    read("apps/web/src/components/OwnerDashboard.tsx")
  ]);
  for (const field of ["logoUrl={me.tenant.logo_url}", "phone={me.tenant.phone}", "address={me.tenant.address}"]) assert.ok(app.includes(field));
  assert.match(dashboard, /Lengkapi Profil Usaha/);
  assert.match(dashboard, /Nomor Telepon \/ WhatsApp/);
  assert.match(dashboard, /Alamat Usaha/);
  assert.match(dashboard, /Logo Usaha/);
  assert.ok(dashboard.includes('localStorage.setItem(profileGuideStorageKey,"1")'));
  assert.ok(dashboard.includes('"jalurstok:profile-guide-dismissed:" + tenantId'));
  assert.ok(app.includes("tenantId={String(me.tenant.id)}"));
  assert.match(dashboard, /onNavigate\("TEAM"\)/);
});

test("tenant deletion requires exact confirmation and protects the active platform admin", async () => {
  const [route, page] = await Promise.all([
    read("apps/api/src/routes/superadmin.ts"),
    read("apps/web/src/pages/AdminPage.tsx")
  ]);
  assert.match(route, /superRoutes\.delete\("\/tenants\/:id"/);
  assert.match(route, /DELETE_TENANT_REQUESTED/);
  assert.match(route, /DELETE_TENANT_SUCCEEDED/);
  assert.match(route, /body\.confirm_name\.trim\(\) !== tenant\.business_name\.trim\(\)/);
  assert.match(route, /userIds\.includes\(platformAdmin\.user_id\)/);
  for (const table of ["transactions", "operating_expenses", "sales_deposits", "transaction_returns", "product_import_batches"]) assert.ok(route.includes('["' + table + '", "tenant_id"]'));
  assert.match(route, /failed_auth_user_ids/);
  assert.match(page, /Zona Bahaya · Hapus Akun Usaha/);
  assert.match(page, /Hapus Usaha Permanen/);
  assert.ok(page.includes("confirmDeleteName.trim()!==selectedTenant.business_name.trim()"));
  assert.ok(page.includes("result.data?.failed_auth_user_ids?.length"));
  assert.ok(!page.includes("result.data.data.failed_auth_user_ids"));
});

test("platform analytics calculates gross and operating profit and ranks by operating profit", async () => {
  const [migration, route, insights, page] = await Promise.all([
    read("supabase/migrations/20261219030000_platform_admin_profit_analytics.sql"),
    read("apps/api/src/routes/superadmin.ts"),
    read("apps/web/src/pages/AdminInsights.tsx"),
    read("apps/web/src/pages/AdminPage.tsx")
  ]);
  for (const field of ["total_omzet", "total_cogs", "total_gross_profit", "total_expenses", "total_operating_profit", "transaction_count", "active_selling_tenants", "tenant_count"]) assert.ok(migration.includes("'" + field + "'"));
  assert.match(migration, /voided_at IS NULL/);
  assert.match(migration, /cost_price_snapshot \* ti\.qty/);
  assert.match(migration, /expense_date >= \(p_from AT TIME ZONE 'Asia\/Jakarta'\)::date/);
  assert.match(migration, /ORDER BY operating_profit DESC/);
  assert.match(migration, /SECURITY DEFINER[\s\S]*SET search_path = ''/);
  assert.match(migration, /REVOKE ALL ON FUNCTION/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION[\s\S]*TO service_role/);
  assert.match(route, /Laba usaha = Omzet − Modal \(HPP\) − Pengeluaran operasional/);
  assert.match(insights, /Total Laba Usaha/);
  assert.match(insights, /Peringkat Laba Usaha/);
  assert.match(page, /Ringkasan & Laba/);
});

test("tenant deletion clears every restrictive user foreign-key child before deleting the tenant", async () => {
  const [init, roleOperations, expenses, returns, imports, auditSupport, route] = await Promise.all([
    read("supabase/migrations/20261216000001_init_schema.sql"),
    read("supabase/migrations/20261217000002_role_operations.sql"),
    read("supabase/migrations/20261217000003_owner_operating_expenses.sql"),
    read("supabase/migrations/20261217220000_sales_void_and_tenant_audit.sql"),
    read("supabase/migrations/20261218193000_product_excel_import_batch_1.sql"),
    read("supabase/migrations/20261217000001_superadmin_analytics_support.sql"),
    read("apps/api/src/routes/superadmin.ts")
  ]);
  assert.match(init, /user_id UUID NOT NULL REFERENCES public\.users\(id\)/);
  assert.match(roleOperations, /sales_user_id UUID NOT NULL REFERENCES public\.users\(id\)/);
  assert.match(expenses, /created_by UUID NOT NULL REFERENCES public\.users\(id\)/);
  assert.match(returns, /created_by UUID NOT NULL REFERENCES public\.users\(id\)/);
  assert.match(imports, /created_by UUID NOT NULL REFERENCES public\.users\(id\) ON DELETE RESTRICT/);
  assert.match(auditSupport, /user_id UUID REFERENCES public\.users\(id\) ON DELETE SET NULL/);
  const children = ["transaction_returns", "transactions", "operating_expenses", "sales_deposits", "product_import_batches"];
  const positions = children.map(table => route.indexOf('["' + table + '", "tenant_id"]'));
  assert.ok(positions.every(position => position >= 0), "all restrictive child tables must be explicitly cleaned");
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b), "return rows must be removed before their transactions");
  assert.ok(route.indexOf('admin.from("tenants").delete()') > positions.at(-1));
  assert.ok(route.indexOf('admin.auth.admin.deleteUser(userId)') > route.indexOf('admin.from("tenants").delete()'));
});

test("Cloudflare Turnstile protects tenant, user, Superadmin, and password recovery auth flows", async () => {
  const [widget, authPage, adminPage, authRoute] = await Promise.all([
    read("apps/web/src/components/TurnstileWidget.tsx"),
    read("apps/web/src/pages/AuthPage.tsx"),
    read("apps/web/src/pages/AdminPage.tsx"),
    read("apps/api/src/routes/auth.ts")
  ]);
  assert.match(widget, /challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/);
  assert.match(widget, /expired-callback/);
  assert.match(authPage, /TurnstileWidget/);
  assert.match(authPage, /signInWithPassword\(\{email,password,options:\{captchaToken:token\|\|undefined\}\}\)/);
  assert.match(authPage, /resetPasswordForEmail\([\s\S]*?captchaToken:token\|\|undefined/);
  assert.match(adminPage, /TurnstileWidget/);
  assert.match(adminPage, /signInWithPassword\(\{email:email\.trim\(\),password,options:\{captchaToken:token\|\|undefined\}\}\)/);
  assert.match(adminPage, /resetPasswordForEmail\([\s\S]*?captchaToken:token\|\|undefined/);
  assert.match(authRoute, /captchaToken: z\.string\(\)\.trim\(\)\.max\(4096\)\.optional\(\)/);
  assert.match(authRoute, /options: \{ data: \{ full_name \}, captchaToken \}/);
});
