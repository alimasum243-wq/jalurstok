import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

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


const readAdminPage = async () => {
  const paths = ["apps/web/src/pages/AdminPage.tsx","apps/web/src/components/admin/types.ts","apps/web/src/components/admin/SystemPanel.tsx","apps/web/src/components/admin/AdminTenantsSection.tsx","apps/web/src/components/admin/AdminAuditSection.tsx","apps/web/src/components/admin/ManageTenantModal.tsx","apps/web/src/components/admin/MessageCircleIcon.tsx"];
  return (await Promise.all(paths.map(path => readFile(join(root, path), "utf8")))).join("\n");
};

test("single Super Admin migration adds a singleton index and removes the platform role from tenant users", async () => {
  const sql = await read("supabase/migrations/20261222100000_single_super_admin_lock.sql");
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS platform_admins_singleton_uidx[\s\S]*ON public\.platform_admins \(\(true\)\)/);
  assert.match(sql, /DROP CONSTRAINT IF EXISTS users_role_check/);
  assert.match(sql, /CHECK \(role IN \('OWNER', 'WAREHOUSE_ADMIN', 'CASHIER', 'SALES'\)\)/);
  assert.doesNotMatch(sql, /GRANT\s+/i);
});

test("AppRole excludes SUPER_ADMIN and audit logs validate inputs and redact metadata", async () => {
  const [types, api] = await Promise.all([read("apps/api/src/types.ts"), readSuperadmin()]);
  assert.match(types, /export type AppRole = "OWNER" \| "WAREHOUSE_ADMIN" \| "CASHIER" \| "SALES"/);
  assert.doesNotMatch(types, /SUPER_ADMIN/);
  const endpoint = api.slice(api.indexOf('superRoutes.get("/audit-logs"'), api.indexOf('superRoutes.get("/me"'));
  assert.match(endpoint, /rawLimit/);
  assert.match(endpoint, /limit > 100/);
  assert.match(endpoint, /offset < 0/);
  assert.match(endpoint, /rawAction\.length > 100/);
  assert.match(api, /function redactAuditMetadata/);
  assert.match(endpoint, /metadata: redactAuditMetadata\(row\.metadata\)/);
  assert.match(endpoint, /select\("id,created_at,action,target_tenant_id,metadata"/);
});

test("Super Admin dashboard selects the latest subscription per tenant", async () => {
  const source = await readSuperadmin();
  const dashboard = source.slice(source.indexOf('superRoutes.get("/dashboard"'), source.indexOf("function redactAuditMetadata"));
  assert.match(dashboard, /\.order\("created_at", \{ ascending: true \}\)\.order\("id", \{ ascending: true \}\)/);
  assert.match(dashboard, /for \(const row of subscriptions \?\? \[\]\) latest\.set\(row\.tenant_id, row\)/);
  assert.doesNotMatch(dashboard, /if \(!latest\.has\(row\.tenant_id\)\)/);
});

test("SaaS Control Center renders responsive sidebar and real-data sections", async () => {
  const page = await readAdminPage();
  assert.match(page, /SaaS Control Center/);
  assert.match(page, /lg:w-64/);
  assert.match(page, /aria-label="Buka menu navigasi"/);
  for (const label of ["Dashboard", "Tenant Management", "Revenue Analytics", "System Monitoring", "Riwayat Aktivitas", "Masukan & Saran"]) assert.ok(page.includes(label), "missing " + label);
  assert.match(page, /\/api\/superadmin\/audit-logs/);
  assert.match(page, /\/api\/superadmin\/dashboard/);
});
