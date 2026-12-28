import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../../../..");
const read=async p=>readFile(path.join(root,p),"utf8");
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

const readAdminPage = async () => {
  const paths = ["apps/web/src/pages/AdminPage.tsx","apps/web/src/components/admin/types.ts","apps/web/src/components/admin/SystemPanel.tsx","apps/web/src/components/admin/AdminTenantsSection.tsx","apps/web/src/components/admin/AdminAuditSection.tsx","apps/web/src/components/admin/ManageTenantModal.tsx","apps/web/src/components/admin/MessageCircleIcon.tsx"];
  return (await Promise.all(paths.map(path => read(path)))).join("\n");
};

const appSourcePaths = ["apps/web/src/App.tsx","apps/web/src/components/app/types.ts","apps/web/src/components/app/OfflineGuardView.tsx","apps/web/src/components/app/PasswordRecoveryView.tsx","apps/web/src/components/app/DesktopSidebar.tsx"];
const readAppSource = async () => (await Promise.all(appSourcePaths.map(path => read(path)))).join("\n");

test("phase 2 migration defines protected SaaS tables and singleton settings",async()=>{
 const sql=await read("supabase/migrations/20261222120000_saas_control_center_phase2.sql");
 for(const table of ["platform_billing_records","platform_announcements","platform_settings"]) {
  assert.match(sql,new RegExp("CREATE TABLE IF NOT EXISTS public\\."+table));
  assert.match(sql,new RegExp("ALTER TABLE public\\."+table+" ENABLE ROW LEVEL SECURITY"));
  assert.match(sql,new RegExp("REVOKE ALL ON TABLE public\\."+table+" FROM PUBLIC, anon, authenticated"));
  assert.match(sql,new RegExp("GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\\."+table+" TO service_role"));
 }
 assert.match(sql,/platform_settings_singleton_uidx/);assert.match(sql,/WHERE NOT EXISTS \(SELECT 1 FROM public\.platform_settings\)/);
});
test("public endpoints and signup gate are present",async()=>{
 const index=await read("apps/api/src/index.ts"),auth=await read("apps/api/src/routes/auth.ts");
 assert.match(index,/\/api\/public\/plans/);assert.match(index,/\/api\/public\/platform-meta/);
 assert.match(auth,/allow_public_signup/);assert.match(auth,/}, 403\)/);
});
test("superadmin phase 2 endpoints validate input and audit operations",async()=>{
 const source=await readSuperadmin();
 for(const route of ['"/plans"','"/plans/:id"','"/billing"','"/billing/:id"','"/users"','"/announcements"','"/announcements/:id"','"/settings"'])assert.ok(source.includes(route),route);
 assert.match(source,/escapedIlike/);assert.match(source,/requireAudit\(c,\s*"VIEW_PLATFORM_BILLING_REQUESTED"/);
 assert.doesNotMatch(source,/billingCreateSchema\.partial\(/);
 assert.doesNotMatch(source,/announcementSchema\.partial\(/);
});

test("phase 2B frontend panels connect to platform API endpoints",async()=>{
 const [plans,billing,users,announcements,settings,admin,landing,app]=await Promise.all([
  read("apps/web/src/components/admin/PlansPanel.tsx"),
  read("apps/web/src/components/admin/BillingPanel.tsx"),
  read("apps/web/src/components/admin/GlobalUsersPanel.tsx"),
  read("apps/web/src/components/admin/AnnouncementsPanel.tsx"),
  read("apps/web/src/components/admin/PlatformSettingsPanel.tsx"),
  readAdminPage(),
  read("apps/web/src/pages/LandingPage.tsx"),
  readAppSource()
 ]);
 assert.match(plans,/\/api\/superadmin\/plans/);assert.match(plans,/method:"PATCH"/);
 assert.match(billing,/\/api\/superadmin\/billing/);assert.match(billing,/method:editing\?"PATCH":"POST"/);
 assert.match(users,/\/api\/superadmin\/users/);
 assert.match(announcements,/\/api\/superadmin\/announcements/);assert.match(announcements,/role="alertdialog"/);
 assert.match(settings,/\/api\/superadmin\/settings/);
 for(const label of ["Dashboard","Tenant Management","Subscription & Plans","Billing & Payments","Revenue Analytics","User Management","System Monitoring","Riwayat Aktivitas","Announcements","Platform Settings","Masukan & Saran"])assert.ok(admin.includes(label),"Missing sidebar menu: "+label);
 assert.match(landing,/\/api\/public\/plans/);
 assert.match(app,/\/api\/public\/platform-meta/);assert.match(app,/sessionStorage\.setItem\("jalurstok:platform-notice:/);
});

test("plan entitlements, safe settings patch, and billing extension contracts are present",async()=>{
 const [settings,index,superadmin,users,products,teamView,quotaMigration,paymentMigration,paymentModal]=await Promise.all([
  read("apps/web/src/components/admin/PlatformSettingsPanel.tsx"),
  read("apps/api/src/index.ts"),
  readSuperadmin(),
  read("apps/api/src/routes/users.ts"),
  read("apps/api/src/routes/products.ts"),
  read("apps/web/src/components/TeamLocationsView.tsx"),
  read("supabase/migrations/20261222150000_plan_staff_product_limits.sql"),
  read("supabase/migrations/20261224110000_platform_payment_methods.sql"),
  read("apps/web/src/components/SubscriptionPaymentModal.tsx")
 ]);
 assert.doesNotMatch(settings,/JSON\.stringify\(\{\.\.\.value/);
 for(const field of ["brand_name","support_whatsapp","default_trial_days","maintenance_notice","allow_public_signup","payment_accounts","payment_qris_payload","payment_note"])assert.ok(settings.includes(field));
 assert.match(index,/max_staff,max_products/);
 assert.match(index,/payment_accounts:[\s\S]*?filter\(\(account:[\s\S]*?active !== false\)/);
 assert.match(index,/payment_qris_payload/);assert.match(index,/payment_note/);
 assert.match(paymentMigration,/ADD COLUMN IF NOT EXISTS payment_accounts jsonb NOT NULL DEFAULT '\[\]'::jsonb/);
 assert.match(paymentMigration,/ADD COLUMN IF NOT EXISTS payment_qris_payload text/);
 assert.match(paymentMigration,/ADD COLUMN IF NOT EXISTS payment_note text/);
 assert.match(paymentMigration,/jsonb_array_length\(payment_accounts\) <= 10/);
 assert.match(paymentMigration,/payment_qris_payload LIKE '000201%'/);
 assert.match(paymentMigration,/char_length\(payment_note\) <= 500/);
 assert.match(paymentMigration,/\) NOT VALID;/);
 assert.doesNotMatch(paymentMigration,/ENABLE ROW LEVEL SECURITY|CREATE POLICY|DROP POLICY/);
 assert.match(paymentModal,/\/api\/public\/plans/);
 assert.match(paymentModal,/\/api\/public\/platform-meta/);
 assert.match(paymentModal,/Salin Nomor/);
 assert.match(paymentModal,/Tersalin/);
 assert.match(paymentModal,/Konfirmasi Sudah Bayar via WhatsApp/);
 assert.match(paymentModal,/buildWhatsAppContactUrl/);
 assert.match(superadmin,/payment_accounts: z\.array\([\s\S]*?\.max\(10\)/);
 assert.match(superadmin,/payment_qris_payload: z\.string\(\)\.trim\(\)\.max\(1000\)/);
 assert.match(superadmin,/payment_note: z\.string\(\)\.trim\(\)\.max\(500\)/);
 assert.match(superadmin,/max_staff: z\.number\(\)\.int\(\)\.min\(0\)\.max\(10000\)/);
 assert.match(superadmin,/max_products: z\.number\(\)\.int\(\)\.min\(1\)\.max\(1000000\)/);
 assert.match(superadmin,/extend_subscription/);
 assert.match(superadmin,/tenant_subscriptions/);
 assert.match(users,/max_staff/);assert.match(users,/Paket Starter dirancang/);
 assert.match(teamView,/setError\(e instanceof Error\?e\.message/);assert.match(teamView,/role="alert"/);
 assert.match(products,/max_products/);assert.match(products,/rpcRows\.filter\(row => row\.action === "INSERT" && row\.data\?\.is_active !== false\)/);
 for(const id of ["STARTER","SALES_PRO","WHOLESALE"])assert.ok(quotaMigration.includes("WHEN '"+id+"'"));
 assert.match(quotaMigration,/max_staff INTEGER NOT NULL DEFAULT 8 CHECK \(max_staff >= 0\)/);
 assert.match(quotaMigration,/max_products INTEGER NOT NULL DEFAULT 2500 CHECK \(max_products >= 1\)/);
});

test("platform query column constants match the SaaS migration and are used by superadmin routes", async () => {
  const [columns, routes, migration] = await Promise.all([
    read("apps/api/src/lib/query-columns.ts"),
    readSuperadmin(),
    read("supabase/migrations/20261222120000_saas_control_center_phase2.sql")
  ]);
  const expected = [
    ["PLATFORM_BILLING_RECORDS_LIST_COLUMNS", "id,tenant_id,plan_id,billing_cycle,amount,status,payment_method,reference_note,period_start,period_end,paid_at,created_at,updated_at,tenants(business_name),subscription_plans(name)"],
    ["PLATFORM_BILLING_RECORDS_WRITE_COLUMNS", "id,tenant_id,plan_id,billing_cycle,amount,status,payment_method,reference_note,period_start,period_end,paid_at,created_by,created_at,updated_at"],
    ["PLATFORM_BILLING_RECORDS_STATUS_COLUMNS", "id,tenant_id,plan_id,status,billing_cycle"],
    ["PLATFORM_BILLING_RECORDS_AMOUNT_COLUMNS", "amount"],
    ["PLATFORM_ANNOUNCEMENTS_COLUMNS", "id,title,body,severity,is_active,starts_at,ends_at,created_by,created_at,updated_at"],
    ["PLATFORM_SETTINGS_COLUMNS", "id,brand_name,support_whatsapp,default_trial_days,maintenance_notice,allow_public_signup,payment_accounts,payment_qris_payload,payment_note,updated_by,updated_at"],
    ["SUPPORT_REPORTS_ADMIN_COLUMNS", "id,tenant_id,user_id,title,description,page_path,app_version,error_code,screenshot_url,status,admin_notes,created_at,updated_at,tenants(business_name),users(name,email,role)"]
  ];
  for (const [name, value] of expected) {
    assert.ok(columns.includes(name) && columns.includes(value), name + " must preserve its explicit column list");
    if (name === "PLATFORM_BILLING_RECORDS_AMOUNT_COLUMNS") {
      assert.ok(routes.includes('platform_billing_summary_v1'), "billing totals must use server-side aggregate RPC");
    } else {
      assert.ok(routes.includes(name), name + " must be used by superadmin routes");
    }
  }
  for (const table of ["platform_billing_records", "platform_announcements", "platform_settings"]) {
    const match = migration.match(new RegExp("CREATE TABLE IF NOT EXISTS public\\." + table + " \\(([\\s\\S]*?)\\n\\);"));
    assert.ok(match, "migration definition missing for " + table);
    for (const name of match[1].matchAll(/^\s*([a-z_]+)\s+(?:uuid|text|numeric|integer|boolean|timestamptz)\b/gm)) {
      assert.ok(columns.includes(name[1]) || name[1] === "id", "column not represented in explicit constants: " + name[1]);
    }
  }
  assert.doesNotMatch(routes, /\.select\("\*[^"]*"/);
});
