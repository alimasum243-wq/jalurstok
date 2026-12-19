import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");

test("Sales deposits subtract same-day cash and non-cash customer refunds by originating transaction scope", async () => {
  const source = await read("apps/api/src/routes/operations.ts");
  const start = source.indexOf('routes.post("/sales-deposits"');
  const end = source.indexOf('routes.patch("/sales-deposits/:id/review"', start);
  const route = source.slice(start, end);
  assert.match(route, /from\("customer_returns"\)/);
  assert.match(route, /transaction:transactions!customer_returns_transaction_id_fkey!inner/);
  for (const scope of ["tenant_id", "location_id", "user_id"]) {
    assert.match(route, new RegExp('eq\\("transaction\\.' + scope + '", user\\.'));
  }
  assert.match(route, /is\("transaction\.voided_at", null\)/);
  assert.match(route, /gte\("created_at", start\)\.lt\("created_at", todayEnd\)/);
  assert.match(route, /settlement_type === "CASH_REFUND"/);
  assert.match(route, /settlement_type === "NON_CASH_REFUND"/);
  assert.match(route, /Math\.max\(0, grossCash - cashRefunds\)/);
  assert.match(route, /Math\.max\(0, grossNonCash - nonCashRefunds\)/);
  assert.match(route, /sales_total: cash \+ nonCash/);
  assert.doesNotMatch(route, /customer_returns[\s\S]{0,500}created_by/);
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
    assert.match(route, /user\.role !== "OWNER"/);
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
  const source = await read("apps/web/src/components/OwnerDashboard.tsx");
  assert.match(source, /onClick=\{\(\)=>editExpense\(expense\)\}/);
  assert.match(source, /onClick=\{\(\)=>setExpenseDeleteTarget\(expense\)\}/);
  assert.match(source, /method: expenseEditingId \? "PATCH" : "POST"/);
  assert.match(source, /method: "DELETE"/);
  assert.match(source, /<Modal open=\{Boolean\(expenseDeleteTarget\)\}/);
  assert.match(source, /variant="danger"/);
});
