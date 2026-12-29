import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = async path => {
  if (path === "apps/web/src/components/WarehouseView.tsx") {
    const parts = await Promise.all([
      "apps/web/src/components/WarehouseView.tsx",
      "apps/web/src/components/warehouse/ProductFormModal.tsx",
      "apps/web/src/components/warehouse/ProductListSection.tsx"
    ].map(file => readFile(join(root, file), "utf8")));
    return parts.join("\n");
  }
  return readFile(join(root, path), "utf8");
};

const appSourcePaths = ["apps/web/src/App.tsx","apps/web/src/components/app/types.ts","apps/web/src/components/app/OfflineGuardView.tsx","apps/web/src/components/app/PasswordRecoveryView.tsx","apps/web/src/components/app/DesktopSidebar.tsx"];
const readAppSource = async () => (await Promise.all(appSourcePaths.map(path => read(path)))).join("\n");
const readUi = async () => (await Promise.all(["apps/web/src/components/ui.tsx","apps/web/src/components/ui/button.tsx","apps/web/src/components/ui/data-table.tsx","apps/web/src/components/ui/feedback.tsx","apps/web/src/components/ui/filter.tsx","apps/web/src/components/ui/layout.tsx","apps/web/src/components/ui/overlay.tsx"].map(path => read(path)))).join("\n");

test("employee permanent deletion is owner-only, tenant-scoped and protected by operational history", async () => {
  const source = await read("apps/api/src/routes/users.ts");
  const route = source.slice(source.indexOf('routes.delete("/:id"'), source.indexOf('routes.patch("/:id"'));
  assert.ok(route.length > 0);
  assert.match(route, /auth\.user\.role !== "OWNER"[\s\S]*?403/);
  assert.match(route, /z\.string\(\)\.uuid\(\)/);
  assert.match(route, /userId === auth\.user\.id[\s\S]*?400/);
  assert.match(route, /target\.role === "OWNER"[\s\S]*?403/);
  assert.match(route, /\.eq\("tenant_id", auth\.user\.tenant_id\)/);
  for (const table of ["transactions", "stock_ledgers", "stock_transfers", "sales_stock_returns", "stock_opnames", "inventory_cost_adjustments", "stock_purchases", "cash_reconciliations", "operating_expenses", "sales_deposits", "transaction_returns", "product_import_batches", "inventory_idempotency_keys", "customer_returns", "team_activities", "tenant_audit_logs"]) assert.ok(route.includes(`admin.from("${table}")`), `${table} history must be checked`);
  assert.match(route, /Akun memiliki riwayat operasional sehingga tidak dapat dihapus permanen/);
  assert.match(route, /auth\.admin\.deleteUser\(userId\)/);
  assert.match(route, /action: "EMPLOYEE_DELETED"/);
  assert.match(route, /rollback/i);
});

test("mobile header uses real online state and has no static Online badge", async () => {
  const header = await read("apps/web/src/components/AppHeader.tsx");
  const app = await readAppSource();
  assert.doesNotMatch(header, /● Online|>Online</);
  assert.match(header, /!isOnline/);
  assert.match(app, /window\.addEventListener\("online"/);
  assert.match(app, /window\.addEventListener\("offline"/);
});

test("warehouse action bar is mounted and preserves the HPP privacy contract", async () => {
  const warehouse = await read("apps/web/src/components/WarehouseView.tsx");
  const trace = await read("apps/web/src/components/warehouse/ProductTraceabilityModal.tsx");
  const bar = await read("apps/web/src/components/WarehouseActionBar.tsx");
  assert.match(warehouse, /<WarehouseActionBar/);
  assert.match(trace, /HPP dan harga modal tidak ditampilkan/);
  assert.match(warehouse, /api\/inventory\/ledgers/);
  assert.match(bar, /Tambah Produk/);
  assert.match(bar, /Cetak Katalog PDF/);
  assert.match(bar, /Bagikan Katalog ke WA/);
});

test("audit history renders translated action names", async () => {
  const audit = await read("apps/web/src/components/AuditLogsView.tsx");
  assert.match(audit, /formatAuditAction/);
  assert.match(audit, /EMPLOYEE_DELETED/);
  assert.match(audit, /CUSTOMER_RETURN_CREATED/);
});


test("purchase and warehouse actions use the shared toast context and retain live feedback", async () => {
 const purchase = await read("apps/web/src/components/PurchaseView.tsx");
 const warehouse = await read("apps/web/src/components/WarehouseView.tsx");
 const ui = await readUi();
 const feedback = await read("apps/web/src/components/ActionFeedback.tsx");
 assert.match(ui, /export function useToast/);
 assert.match(purchase, /useToast/);
 assert.ok(purchase.includes('toast({title:"Berhasil",message,variant:"success"})'));
 assert.match(warehouse, /useToast/);
 assert.ok(warehouse.includes('toast({title:"Berhasil",message,variant:"success"})'));
 assert.match(warehouse, /role="alert"/);
 assert.match(feedback, /role="status"/);
 assert.match(feedback, /aria-live="polite"/);
});
