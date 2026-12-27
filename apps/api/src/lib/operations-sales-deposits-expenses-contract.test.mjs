import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");

const readOwnerDashboard = async () => {
  const paths = ["apps/web/src/components/OwnerDashboard.tsx","apps/web/src/components/owner-dashboard/types.ts","apps/web/src/components/owner-dashboard/CashInAndDepositsSection.tsx","apps/web/src/components/owner-dashboard/SalesPerformanceSection.tsx","apps/web/src/components/owner-dashboard/TrendSevenDaysSection.tsx","apps/web/src/components/owner-dashboard/TopProductsSection.tsx","apps/web/src/components/owner-dashboard/RecentExpensesSection.tsx"];
  return (await Promise.all(paths.map(path => read(path)))).join("\n");
};
test("Sales deposits use the atomic database RPC with trusted tenant and Sales identity", async () => {
  const source = await read("apps/api/src/routes/operations.ts");
  const start = source.indexOf('routes.post("/sales-deposits"');
  const end = source.indexOf('routes.patch("/sales-deposits/:id/review"', start);
  const route = source.slice(start, end);
  assert.match(route, /user\.role !== "SALES"/);
  assert.match(route, /!user\.assigned_location_id/);
  assert.match(route, /rpc\("submit_sales_deposit_v1"/);
  for (const argument of ["p_tenant_id: user.tenant_id", "p_user_id: user.id", "p_location_id: user.assigned_location_id", "p_deposit_amount: parsed.data.deposit_amount", "p_notes: parsed.data.notes ?? null"]) {
    assert.ok(route.includes(argument), "missing RPC argument: " + argument);
  }
  assert.doesNotMatch(route, /from\("(transactions|customer_returns|sales_deposits)"\)/);
  assert.doesNotMatch(route, /grossCash|grossNonCash|cashRefunds|nonCashRefunds/);
  assert.match(route, /Setoran hari ini sudah dikirim[\s\S]*?}, 409\)/);
  assert.match(route, /melebihi penerimaan tunai hari ini[\s\S]*?}, 400\)/);
  assert.match(route, /return c\.json\(\{ success: true, data \}, 201\)/);
});

test("owner expense correction routes validate data, scope mutations to tenant, and audit updates/deletions", async () => {
  const source = await read("apps/api/src/routes/operations.ts");
  const patchStart = source.indexOf('routes.patch("/owner/expenses/:id"');
  const deleteStart = source.indexOf('routes.delete("/owner/expenses/:id"');
  const salesStockStart = source.indexOf('routes.get("/sales-stock"', deleteStart);
  assert.ok(patchStart >= 0 && deleteStart > patchStart && salesStockStart > deleteStart);
  const patch = source.slice(patchStart, deleteStart);
  const remove = source.slice(deleteStart, salesStockStart);
  for (const route of [patch, remove]) {
    assert.match(route, /canAccess\(subscription\.plan, user\.role, "owner_expenses"\)/);
    assert.match(route, /\.eq\("id", c\.req\.param\("id"\)\)\.eq\("tenant_id", user\.tenant_id\)/);
    assert.match(route, /writeTenantAuditLog/);
    assert.match(route, /tenantId: user\.tenant_id/);
    assert.match(route, /actorUserId: user\.id/);
  }
  for (const field of ["expense_date", "category", "description", "amount", "payment_method"]) assert.ok(patch.includes(field));
  assert.match(patch, /action: "EXPENSE_UPDATED"/);
  assert.match(remove, /action: "EXPENSE_DELETED"/);
  assert.match(remove, /\.delete\(\)/);
});

test("owner dashboard exposes edit and confirmed delete actions for recent expenses", async () => {
  const source = await readOwnerDashboard();
  assert.match(source, /onClick=\{\(\)=>editExpense\(expense\)\}/);
  assert.match(source, /onClick=\{\(\)=>setExpenseDeleteTarget\(expense\)\}/);
  assert.match(source, /method: expenseEditingId \? "PATCH" : "POST"/);
  assert.match(source, /method: "DELETE"/);
  assert.match(source, /<Modal open=\{Boolean\(expenseDeleteTarget\)\}/);
  assert.match(source, /variant="danger"/);
});


test("Sales deposit form makes full Rupiah units explicit and previews the exact submitted amount", async () => {
  const source = await read("apps/web/src/components/RoleOperationsView.tsx");
  assert.match(source, /Jumlah uang tunai disetorkan \(Rupiah\)/);
  assert.match(source, /placeholder="Contoh: 163000"/);
  assert.match(source, /Rp163\.000 diisi 163000, bukan 163/);
  assert.match(source, /Nominal yang akan dikirim:/);
  assert.match(source, /deposit_amount:Number\(depositAmount\)/);
});
