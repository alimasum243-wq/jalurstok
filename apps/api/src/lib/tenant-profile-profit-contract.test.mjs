import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");

test("tenant registration requires and persists a normalized Indonesian phone number", async () => {
  const [auth, form, helper] = await Promise.all([
    read("apps/api/src/routes/auth.ts"),
    read("apps/web/src/pages/AuthPage.tsx"),
    read("apps/web/src/lib/whatsapp.ts")
  ]);
  assert.match(auth, /phone:\s*z\.string\(\)[\s\S]*?normalizePhone\(value\)[\s\S]*?refine/);
  assert.match(auth, /digits\.startsWith\("0"\)[\s\S]*?digits = "62"/);
  assert.match(auth, /\.update\(\{ phone \}\)\.eq\("id", registration\.tenant_id\)/);
  assert.match(auth, /Tenant phone persistence failed[\s\S]*?deleteUser\(signUpData\.user\.id\)/);
  assert.match(form, /Nomor Telepon \/ WhatsApp/);
  assert.match(form, /required type="tel"/);
  assert.match(form, /phone:normalizedPhone/);
  assert.match(helper, /export function normalizeIndonesiaWhatsApp/);
});

test("owner dashboard guides incomplete tenant profiles to the TEAM tab", async () => {
  const [app, dashboard] = await Promise.all([
    read("apps/web/src/App.tsx"),
    read("apps/web/src/components/OwnerDashboard.tsx")
  ]);
  for (const field of ["logoUrl={me.tenant.logo_url}", "phone={me.tenant.phone}", "address={me.tenant.address}"]) assert.ok(app.includes(field), "missing OwnerDashboard prop " + field);
  assert.match(dashboard, /Lengkapi Profil Usaha/);
  assert.match(dashboard, /Nomor Telepon \/ WhatsApp/);
  assert.match(dashboard, /Alamat Usaha/);
  assert.match(dashboard, /Logo Usaha/);
  assert.match(dashboard, /sessionStorage\.setItem\("jalurstok:profile-guide-dismissed", "1"\)/);
  assert.match(dashboard, /onNavigate\("TEAM"\)/);
});

test("permanent tenant deletion confirms exact business name and cleans restrictive children before auth users", async () => {
  const [route, page, init, ops, roles, returns, imports] = await Promise.all([
    read("apps/api/src/routes/superadmin.ts"),
    read("apps/web/src/pages/AdminPage.tsx"),
    read("supabase/migrations/20261216000001_init_schema.sql"),
    read("supabase/migrations/20261217000003_owner_operating_expenses.sql"),
    read("supabase/migrations/20261217000002_role_operations.sql"),
    read("supabase/migrations/20261217220000_sales_void_and_tenant_audit.sql"),
    read("supabase/migrations/20261218193000_product_excel_import_batch_1.sql")
  ]);
  assert.match(route, /superRoutes\.delete\("\/tenants\/:id"/);
  assert.match(route, /body\.confirm_name\.trim\(\) !== tenant\.business_name\.trim\(\)/);
  assert.match(route, /userIds\.includes\(platformAdmin\.user_id\)/);
  assert.match(route, /DELETE_TENANT_REQUESTED/);
  assert.match(route, /DELETE_TENANT_SUCCEEDED/);
  assert.match(route, /DELETE_TENANT_PARTIAL_FAILED/);
  assert.ok(route.indexOf('["transaction_returns", "tenant_id"]') < route.indexOf('["transactions", "tenant_id"]'));
  assert.ok(route.indexOf('["transactions", "tenant_id"]') < route.indexOf('["operating_expenses", "tenant_id"]'));
  assert.ok(route.indexOf('admin.from("tenants").delete()') < route.indexOf('admin.auth.admin.deleteUser(userId)'));
  assert.match(page, /Zona Bahaya · Hapus Akun Usaha/);
  assert.match(page, /Hapus Usaha Permanen/);
  assert.match(page, /confirm_name:confirmDeleteName\.trim\(\)/);
  assert.match(init, /user_id UUID NOT NULL REFERENCES public\.users\(id\)/);
  assert.match(ops, /created_by UUID NOT NULL REFERENCES public\.users\(id\)/);
  assert.match(roles, /sales_user_id UUID NOT NULL REFERENCES public\.users\(id\)/);
  assert.match(returns, /transaction_id UUID NOT NULL UNIQUE REFERENCES public\.transactions\(id\) ON DELETE RESTRICT/);
  assert.match(imports, /created_by UUID NOT NULL REFERENCES public\.users\(id\) ON DELETE RESTRICT/);
});

test("platform analytics reports operating profit with WIB expense dates and hardened grants", async () => {
  const [migration, route, insights, page] = await Promise.all([
    read("supabase/migrations/20261219030000_platform_admin_operating_profit_analytics.sql"),
    read("apps/api/src/routes/superadmin.ts"),
    read("apps/web/src/pages/AdminInsights.tsx"),
    read("apps/web/src/pages/AdminPage.tsx")
  ]);
  assert.match(migration, /tx\.voided_at IS NULL/);
  assert.match(migration, /SUM\(ti\.cost_price_snapshot \* ti\.qty\)/);
  assert.match(migration, /oe\.expense_date >= \(p_from AT TIME ZONE 'Asia\/Jakarta'\)::DATE/);
  assert.match(migration, /total_operating_profit/);
  assert.match(migration, /ORDER BY operating_profit DESC/);
  assert.match(migration, /SECURITY DEFINER[\s\S]*?SET search_path = ''/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.platform_admin_sales_analytics[\s\S]*?FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.platform_admin_sales_analytics[\s\S]*?TO service_role/);
  assert.match(route, /Laba usaha = Omzet − Modal \(HPP\) − Pengeluaran operasional\./);
  assert.match(insights, /Total Laba Usaha/);
  assert.match(insights, /Peringkat Laba Usaha/);
  assert.match(insights, /tenant\.operating_profit/);
  assert.match(page, /Ringkasan & Laba/);
});
