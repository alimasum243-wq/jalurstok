import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = filePath => readFile(path.join(root, filePath), "utf8");

const readOwnerDashboard = async () => {
  const paths = ["apps/web/src/components/OwnerDashboard.tsx","apps/web/src/components/owner-dashboard/types.ts","apps/web/src/components/owner-dashboard/CashInAndDepositsSection.tsx","apps/web/src/components/owner-dashboard/SalesPerformanceSection.tsx","apps/web/src/components/owner-dashboard/TrendSevenDaysSection.tsx","apps/web/src/components/owner-dashboard/TopProductsSection.tsx","apps/web/src/components/owner-dashboard/RecentExpensesSection.tsx"];
  return (await Promise.all(paths.map(path => read(path)))).join("\n");
};
const appSourcePaths = ["apps/web/src/App.tsx","apps/web/src/components/app/types.ts","apps/web/src/components/app/OfflineGuardView.tsx","apps/web/src/components/app/PasswordRecoveryView.tsx","apps/web/src/components/app/DesktopSidebar.tsx"];
const readAppSource = async () => (await Promise.all(appSourcePaths.map(path => read(path)))).join("\n");

test("Owner expenses GET is available on Starter without changing Sales stock-transfer guards", async () => {
  const source = await read("apps/api/src/routes/operations.ts");
  const expenses = source.match(/routes\.get\("\/owner\/expenses",[\s\S]*?\n\}\);/)?.[0] ?? "";
  assert.ok(expenses, "GET /owner/expenses route must exist");
  assert.match(expenses, /const \{ user, subscription \} = c\.get\("auth"\)/);
  assert.match(expenses, /canAccess\(subscription\.plan, user\.role, "owner_expenses"\)/);
  assert.match(source, /routes\.get\("\/sales-stock",[\s\S]*?canAccess\(subscription\.plan, user\.role, "sales_module"\)/);
  assert.match(source, /routes\.get\("\/sales-deposits",[\s\S]*?canAccess\(subscription\.plan, user\.role, "sales_module"\)/);
});

test("Owner dashboard loads summary and expenses independently and never invents zero transaction counts", async () => {
  const source = await readOwnerDashboard();
  assert.match(source, /if \(summaryResponse\.ok\) setSummary\(summaryResponse\.data\.data\)/);
  assert.match(source, /if \(expenseResponse\.ok\) setExpenses\(expenseResponse\.data\.data \?\? \[\]\)/);
  assert.match(source, /const loadErrors: string\[\] = \[\]/);
  assert.match(source, /summary != null && <span className="text-xs text-white\/80">\{summary\.transaction_count\} transaksi<\/span>/);
  assert.match(source, /summary != null && <p className="text-xs text-slate-500">\{payments\.count\} transaksi<\/p>/);
});

test("team activity navigation and lazy UI are removed", async () => {
  const source = await readAppSource();
  assert.doesNotMatch(source, /ActivitiesView|team_activities|tab==="ACT"|setTab\("ACT"/);
});

test("Activities form hides technical entity IDs and Starter-only Sales deposit category", async () => {
  const source = await read("apps/web/src/components/ActivitiesView.tsx");
  assert.match(source, /salesFeaturesEnabled\?:boolean/);
  assert.match(source, /Kategori \(opsional\)/);
  assert.match(source, /salesFeaturesEnabled&&<option value="SALES_DEPOSIT">Setoran Sales<\/option>/);
  assert.match(source, /entity_id:null/);
  assert.doesNotMatch(source, /UUID referensi|ID entitas \(opsional\)/);
});

test("Reconciliation keeps cash close inputs and only shows subtle positive amount previews", async () => {
  const source = await read("apps/web/src/components/ReconciliationView.tsx");
  assert.match(source, /Rekonsiliasi Kas/);
  assert.match(source, /Number\(opening\)>0\?money\(Number\(opening\)\):null/);
  assert.match(source, /Number\(actualCash\)>0\?money\(Number\(actualCash\)\):null/);
  assert.match(source, /Number\(actualNonCash\)>0\?money\(Number\(actualNonCash\)\):null/);
  assert.doesNotMatch(source, /text-sm font-bold tabular-nums text-slate-900">\{money\(Number\(/);
});
