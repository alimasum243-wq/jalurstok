import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = filePath => readFile(path.join(root, filePath), "utf8");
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
const appSourcePaths = ["apps/web/src/App.tsx","apps/web/src/components/app/types.ts","apps/web/src/components/app/OfflineGuardView.tsx","apps/web/src/components/app/PasswordRecoveryView.tsx","apps/web/src/components/app/DesktopSidebar.tsx"];
const readAppSource = async () => (await Promise.all(appSourcePaths.map(path => read(path)))).join("\n");

test("Starter permits one cashier while preserving zero-staff plans and locked roles", async () => {
  const [team, app, dashboard] = await Promise.all([
    read("apps/web/src/components/TeamLocationsView.tsx"),
    readAppSource(),
    readOwnerDashboard()
  ]);
  assert.match(team, /const isStarterPlan\s*=\s*subscriptionPlan\s*===\s*["']STARTER["']/);
  assert.match(team, /const noStaffAllowed\s*=\s*maxStaff\s*===\s*0/);
  assert.match(team, /useState<"team"\|"locations"\|"profile">\(\(\)=>noStaffAllowed\s*\?\s*"profile"\s*:\s*"team"\)/);
  assert.match(team, /Paket ini belum mengizinkan akun karyawan/);
  assert.match(team, /const locationTypeHelp = salesFeaturesEnabled \? "Gudang = penyimpanan utama · Toko = tempat kasir · Stok Sales = stok yang dibawa tim Sales\."/);
  assert.match(team, /openWhatsAppRenewal\(/);
  assert.match(team, /noStaffAllowed\s*\?\s*<section[\s\S]*?Upgrade via WhatsApp/);
  assert.match(team, /salesFeaturesEnabled&&<option value="SALES_AGENT">Stok Sales<\/option>/);
  assert.match(team, /maxWarehouses/);
  assert.match(team, /maxSalesOrStores/);
  assert.match(team, /Kasir Aktif/);
  assert.match(team, /disabled=\{isStarterPlan\}/);
  assert.match(team, /onOpenSubscriptionPayment/);
  assert.match(app, /max_staff\?: number \| null/);
  assert.match(app, /max_warehouses\?: number \| null/);
  assert.match(app, /max_sales_or_stores\?: number \| null/);
  assert.match(dashboard, /subscriptionPlan==="STARTER"\?"Kasir":showSalesFeatures\?"Karyawan":"Identitas Usaha"/);
  assert.match(dashboard, /subscriptionPlan==="STARTER"\?"Kasir & Profil":showSalesFeatures\?"Tim":"Profil & Logo"/);
  assert.ok(dashboard.includes("Katalog: {totalActiveProducts}"));
});

test("Superadmin platform table queries use schema-verified explicit columns", async () => {
  const [source, columns] = await Promise.all([
    readSuperadmin(),
    read("apps/api/src/lib/query-columns.ts")
  ]);
  assert.doesNotMatch(source, /\.select\(\s*["']\*[^"']*["']\s*\)/);
  for (const column of [
    "id,tenant_id,plan_id,billing_cycle,amount,status,payment_method,reference_note,period_start,period_end,paid_at,created_by,created_at,updated_at",
    "id,title,body,severity,is_active,starts_at,ends_at,created_by,created_at,updated_at",
    "id,brand_name,support_whatsapp,default_trial_days,maintenance_notice,allow_public_signup,payment_accounts,payment_qris_payload,payment_note,updated_by,updated_at"
  ]) assert.ok(columns.includes(column), "missing explicit projection: " + column);
  for (const name of ["PLATFORM_BILLING_RECORDS_WRITE_COLUMNS", "PLATFORM_ANNOUNCEMENTS_COLUMNS", "PLATFORM_SETTINGS_COLUMNS"]) {
    assert.ok(source.includes(name), "superadmin must use " + name);
  }
});

test("platform admin middleware never returns database error codes to clients", async () => {
  const source = await read("apps/api/src/middleware/platform-admin.ts");
  assert.match(source, /console\.error\("Superadmin access lookup failed"/);
  assert.match(source, /Gagal memeriksa akses administrator\. Silakan coba kembali\./);
  assert.doesNotMatch(source, /return c\.json\(\{\s*error:[^}]*error\.code/);
  assert.doesNotMatch(source, /Database menolak akses baca/);
  assert.doesNotMatch(source, /Database gagal memeriksa data administrator/);
});

test("auth context quota migration preserves service-role-only RPC and safe optional-field fallback", async () => {
  const sql = await read("supabase/migrations/20261222200000_auth_context_plan_quotas.sql");
  for (const key of ["max_staff", "max_products", "max_warehouses", "max_sales_or_stores", "extra_sales_slots"]) {
    assert.ok(sql.includes("'" + key + "'"), "missing quota field " + key);
  }
  assert.match(sql, /pg_catalog\.to_jsonb\(p\)->>'max_staff'/);
  assert.match(sql, /pg_catalog\.to_jsonb\(p\)->>'max_products'/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.get_auth_context_v1\(UUID\) FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.get_auth_context_v1\(UUID\) TO service_role/);
  const starter = await read("supabase/migrations/20261224100000_starter_one_cashier.sql");
  assert.match(starter, /SET max_staff = 1,[\s\S]*?allow_stock_transfer = false[\s\S]*?WHERE id = 'STARTER'/);
  assert.match(starter, /v_plan_id = 'STARTER' AND NEW\.role <> 'CASHIER'/);
  assert.match(starter, /pg_catalog\.pg_advisory_xact_lock/);
  assert.match(starter, /REVOKE ALL ON FUNCTION public\.enforce_staff_quota_v1\(\) FROM PUBLIC, anon, authenticated/);
  assert.doesNotMatch(starter, /DROP TRIGGER|CREATE TRIGGER/);
});
