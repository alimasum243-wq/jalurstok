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

test("owner summary enriches paginated active products and low stock without failing financial summary", async () => {
  const source = await read("apps/api/src/routes/operations.ts");
  const endpoint = source.slice(source.indexOf('routes.get("/owner/summary"'), source.indexOf('routes.get("/owner/expenses"'));
  assert.match(endpoint, /\.eq\("is_active", true\)/);
  assert.match(endpoint, /\.order\("id"\)\.range\(offset, offset \+ pageSize - 1\)/);
  assert.match(endpoint, /count: offset === 0 \? "exact"/);
  assert.match(endpoint, /summary\.total_active_products = totalActiveProducts/);
  assert.match(endpoint, /summary\.low_stock_count = products\.reduce/);
  assert.match(endpoint, /minimum > 0 \? minimum : 5/);
  assert.match(endpoint, /stock <=/);
  assert.match(endpoint, /catch \{/);
  assert.match(endpoint, /summary\.low_stock_count = null/);
  assert.match(endpoint, /return c\.json\(\{ success: true, data: summary \}\)/);
  assert.match(endpoint, /queryInBatches/);
});

test("superadmin integrity audit validates UUID, audits access, calls the RPC and hides database errors", async () => {
  const source = await read("apps/api/src/routes/superadmin/tenants.ts");
  const endpoint = source.slice(source.indexOf('superRoutes.get("/tenants/:id/integrity-audit"'), source.indexOf('superRoutes.get("/users"'));
  assert.match(endpoint, /uuidParam\.safeParse\(c\.req\.param\("id"\)\)/);
  assert.match(endpoint, /requireAudit\(c, "VIEW_TENANT_INTEGRITY_AUDIT_REQUESTED", id\.data\)/);
  assert.match(endpoint, /inventory_integrity_audit_v1/);
  assert.match(endpoint, /p_tenant_id: id\.data/);
  assert.match(endpoint, /Gagal menjalankan pemeriksaan integritas stok/);
  assert.doesNotMatch(endpoint, /error\.message|error\.code/);
});

test("PurchaseView accepts multi-item prefill and retains the single-item prefill contract", async () => {
  const purchase = await read("apps/web/src/components/PurchaseView.tsx");
  assert.match(purchase, /prefillItems\?:Array<\{product_id:string;qty:number\}>\|null/);
  assert.match(purchase, /if\(prefillItems\?\.length\)/);
  assert.match(purchase, /else if\(prefill\)/);
  const warehouse = await read("apps/web/src/components/WarehouseOperationsView.tsx");
  assert.match(warehouse, /Buat Draft PO dari Semua Stok Menipis/);
  assert.match(warehouse, /prefillItems=\{purchasePrefillItems\}/);
  assert.match(warehouse, /suggested_qty>0/);
});

test("owner integrity audit is on-demand and admin tenant detail exposes an on-demand check", async () => {
  const warehouse = await read("apps/web/src/components/WarehouseOperationsView.tsx");
  const admin = await readAdminPage();
  assert.match(warehouse, /Pemeriksaan Kesehatan Stok/);
  assert.match(warehouse, /\/api\/inventory\/integrity-audit/);
  assert.match(admin, /Cek Integritas Stok/);
  assert.match(admin, /\/integrity-audit/);
  assert.doesNotMatch(warehouse, /useEffect\([^\n]*integrity-audit/);
});

test("smart buttons filter low stock and voided transactions and expose reset actions", async () => {
  const [app, owner, audit, warehouse, admin, integrity] = await Promise.all([
    readAppSource(), readOwnerDashboard(),
    read("apps/web/src/components/AuditLogsView.tsx"), read("apps/web/src/components/WarehouseOperationsView.tsx"),
    readAdminPage(), read("apps/web/src/components/IntegrityAuditSummary.tsx")
  ]);
  assert.match(owner, /onNavigate\("WOPS_LOW_STOCK"\)/);
  assert.match(owner, /onNavigate\("WOPS"\)/);
  assert.ok(app.includes('target === "WOPS_LOW_STOCK"'));
  assert.ok(app.includes('setWarehouseLowStockFilter(true); setTab("WOPS")'));
  assert.ok(app.includes('if (target === "WOPS") setWarehouseLowStockFilter(false)'));
  assert.match(app, /setAuditInitialAction\("TRANSACTION_VOIDED"\)/);
  assert.match(owner, /onNavigate\("AUDIT_VOIDED"\)/);
  assert.match(audit, /initialActionFilter/);
  assert.match(audit, /Tampilkan semua/);
  assert.match(warehouse, /Tampilkan semua stok/);
  assert.match(admin, /<IntegrityAuditSummary result=\{integrityAudit\}/);
  assert.match(warehouse, /<IntegrityAuditSummary result=\{integrityAudit\}/);
  assert.ok(integrity.includes("Array.isArray(value)"));
  assert.ok(integrity.includes('${value.length} temuan'));
  assert.ok(integrity.includes('"Tidak ada"'));
  assert.ok(integrity.includes('toLocaleString("id-ID"'));
});

test("Starter lock and mobile WhatsApp renewal layout use the requested icon and full-width grid span", async () => {
  const team = await read("apps/web/src/components/TeamLocationsView.tsx");
  const app = await readAppSource();
  assert.match(team, /import \{ Eye, EyeOff, Lock \} from "lucide-react"/);
  assert.match(team, /<Lock size=\{20\}/);
  assert.doesNotMatch(team, /🔒/);
  assert.match(app, /col-span-2/);
});
