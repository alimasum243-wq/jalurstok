import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");
const readSuperadmin = async () => {
  const [root, monitoring, tenants, billing, operations, shared] = await Promise.all([
    read("apps/api/src/routes/superadmin.ts"),
    read("apps/api/src/routes/superadmin/monitoring.ts"),
    read("apps/api/src/routes/superadmin/tenants.ts"),
    read("apps/api/src/routes/superadmin/billing.ts"),
    read("apps/api/src/routes/superadmin/operations.ts"),
    read("apps/api/src/routes/superadmin/shared.ts")
  ]);
  return [root, monitoring, tenants, billing, operations, shared].join("\n");
};


const readOwnerDashboard = async () => {
  const paths = ["apps/web/src/components/OwnerDashboard.tsx","apps/web/src/components/owner-dashboard/types.ts","apps/web/src/components/owner-dashboard/CashInAndDepositsSection.tsx","apps/web/src/components/owner-dashboard/SalesPerformanceSection.tsx","apps/web/src/components/owner-dashboard/TrendSevenDaysSection.tsx","apps/web/src/components/owner-dashboard/TopProductsSection.tsx","apps/web/src/components/owner-dashboard/RecentExpensesSection.tsx"];
  return (await Promise.all(paths.map(path => read(path)))).join("\n");
};
const readAdminPage = async () => {
  const paths = ["apps/web/src/pages/AdminPage.tsx","apps/web/src/components/admin/types.ts","apps/web/src/components/admin/SystemPanel.tsx","apps/web/src/components/admin/AdminTenantsSection.tsx","apps/web/src/components/admin/AdminAuditSection.tsx","apps/web/src/components/admin/ManageTenantModal.tsx","apps/web/src/components/admin/MessageCircleIcon.tsx"];
  return (await Promise.all(paths.map(path => readFile(join(root, path), "utf8")))).join("\n");
};

const appSourcePaths = ["apps/web/src/App.tsx","apps/web/src/components/app/types.ts","apps/web/src/components/app/OfflineGuardView.tsx","apps/web/src/components/app/PasswordRecoveryView.tsx","apps/web/src/components/app/DesktopSidebar.tsx"];
const readAppSource = async () => (await Promise.all(appSourcePaths.map(path => read(path)))).join("\n");

test("tenant registration requires and persists a normalized Indonesian phone number", async () => {
  const [authPage, authRoute] = await Promise.all([
    read("apps/web/src/pages/AuthPage.tsx"),
    read("apps/api/src/routes/auth.ts")
  ]);
  assert.match(authPage, /Nomor Telepon \/ WhatsApp/);
  assert.match(authPage, /required[^>]*placeholder="08xxxxxxxxxx"/);
  assert.match(authPage, /phone:normalizedPhone/);
  assert.match(authPage, /captchaToken:token/);
  assert.ok(authRoute.includes("options: { data: { full_name }, captchaToken }"));
  assert.match(authRoute, /phone: z\.string\(\)/);
  assert.match(authRoute, /function normalizePhone/);
  assert.match(authRoute, /update\(\{ phone \}\)\.eq\("id", registration\.tenant_id\)/);
  assert.match(authRoute, /Tenant registration cleanup incomplete/);
});

test("owner dashboard guides owners to complete all business profile fields", async () => {
  const [app, dashboard] = await Promise.all([
    readAppSource(),
    readOwnerDashboard()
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

test("tenant deletion requires exact confirmation and protects platform administrators through the atomic RPC", async () => {
  const [route, page, migration] = await Promise.all([
    readSuperadmin(),
    readAdminPage(),
    read("supabase/migrations/20261221010000_db_integrity_and_free_tier_rpcs.sql")
  ]);
  assert.match(route, /superRoutes\.delete\("\/tenants\/:id"/);
  assert.match(route, /DELETE_TENANT_REQUESTED/);
  assert.match(route, /DELETE_TENANT_SUCCEEDED/);
  assert.match(route, /body\.confirm_name\.trim\(\) !== tenant\.business_name\.trim\(\)/);
  assert.match(route, /admin\.rpc\("delete_tenant_data_atomic"/);
  assert.match(migration, /public\.platform_admins AS pa[\s\S]*?pa\.user_id = ANY\(v_deleted_user_ids\)/);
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
    readSuperadmin(),
    read("apps/web/src/pages/AdminInsights.tsx"),
    readAdminPage()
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

test("tenant deletion delegates restrictive child cleanup to the atomic database RPC", async () => {
  const [migration, route] = await Promise.all([
    read("supabase/migrations/20261221010000_db_integrity_and_free_tier_rpcs.sql"),
    readSuperadmin()
  ]);
  assert.match(route, /admin\.rpc\("delete_tenant_data_atomic", \{ p_tenant_id: tenantId \}\)/);
  assert.match(route, /DELETE_TENANT_REQUESTED/);
  assert.match(route, /DELETE_TENANT_SUCCEEDED/);
  assert.match(route, /admin\.auth\.admin\.deleteUser\(userId\)/);
  assert.ok(route.indexOf('admin.rpc("delete_tenant_data_atomic"') < route.indexOf("admin.auth.admin.deleteUser(userId)"));
  assert.doesNotMatch(route, /const childDeletes/);
  for (const table of ["cash_reconciliations", "team_activities", "inventory_cost_adjustments", "transaction_returns", "customer_returns", "transactions", "operating_expenses", "sales_deposits", "product_import_batches"]) {
    assert.ok(migration.includes("DELETE FROM public." + table), table + " must be cleaned atomically");
  }
  assert.match(migration, /pa\.user_id = ANY\(v_deleted_user_ids\)/);
  assert.match(migration, /'deleted_tenant_id'/);
  assert.match(migration, /'deleted_user_ids'/);
  assert.match(route, /failed_auth_user_ids/);
});

test("Cloudflare Turnstile protects tenant, user, Superadmin, and password recovery auth flows", async () => {
  const [widget, authPage, adminPage, authRoute] = await Promise.all([
    read("apps/web/src/components/TurnstileWidget.tsx"),
    read("apps/web/src/pages/AuthPage.tsx"),
    readAdminPage(),
    read("apps/api/src/routes/auth.ts")
  ]);
  assert.ok(widget.includes("https://challenges.cloudflare.com/turnstile/v0/api.js"));
  assert.ok(widget.includes('"expired-callback"'));
  assert.ok(authPage.includes("TurnstileWidget"));
  assert.ok(authPage.includes("captchaToken:token||undefined"));
  assert.ok(authPage.includes("captchaToken:token"));
  assert.ok(adminPage.includes("TurnstileWidget"));
  assert.ok(adminPage.includes("captchaToken:token||undefined"));
  assert.ok(authRoute.includes("captchaToken: z.string().trim().min(1).max(4096).optional()"));
  assert.ok(authRoute.includes("options: { data: { full_name }, captchaToken }"));
});
