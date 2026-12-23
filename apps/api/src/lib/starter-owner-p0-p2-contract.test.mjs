import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = filePath => readFile(path.join(root, filePath), "utf8");

test("Owner expenses GET is available on Starter without changing Sales stock-transfer guards", async () => {
  const source = await read("apps/api/src/routes/operations.ts");
  const expenses = source.match(/routes\.get\("\/owner\/expenses",[\s\S]*?\n\}\);/)?.[0] ?? "";
  assert.ok(expenses, "GET /owner/expenses route must exist");
  assert.match(expenses, /const \{ user \} = c\.get\("auth"\)/);
  assert.doesNotMatch(expenses, /subscription|allow_stock_transfer/);
  assert.match(source, /routes\.get\("\/sales-stock",[\s\S]*?subscription\.plan\?\.allow_stock_transfer !== true/);
  assert.match(source, /routes\.get\("\/sales-deposits",[\s\S]*?subscription\.plan\?\.allow_stock_transfer !== true/);
});

test("Owner dashboard loads summary and expenses independently and never invents zero transaction counts", async () => {
  const source = await read("apps/web/src/components/OwnerDashboard.tsx");
  assert.match(source, /if \(summaryResponse\.ok\) setSummary\(summaryResponse\.data\.data\)/);
  assert.match(source, /if \(expenseResponse\.ok\) setExpenses\(expenseResponse\.data\.data \?\? \[\]\)/);
  assert.match(source, /const loadErrors: string\[\] = \[\]/);
  assert.match(source, /summary != null && <span className="text-xs text-blue-100">\{summary\.transaction_count\} transaksi<\/span>/);
  assert.match(source, /summary != null && <p className="text-xs text-slate-500">\{payments\.count\} transaksi<\/p>/);
});

test("Starter solo hides team activity navigation and direct ACT links fall back safely", async () => {
  const source = await read("apps/web/src/App.tsx");
  assert.match(source, /starterSoloOwner\s*=\s*result\.data\.data\.user\.role === "OWNER" && \(!salesFeaturesEnabled \|\| result\.data\.data\.subscription\?\.plan\?\.max_staff === 0\)/);
  assert.match(source, /if \(starterSoloOwner && savedTab === "ACT"\) setTab\("HOME"\)/);
  assert.match(source, /\{!starterSoloOwner&&<button type="button" role="menuitem"[\s\S]*?Aktivitas<\/button>\}/);
  assert.match(source, /tab==="ACT"&&starterSoloOwner[\s\S]*?Upgrade via WhatsApp/);
  assert.match(source, /salesFeaturesEnabled=\{salesFeaturesEnabled\}/);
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
  assert.match(source, /Tutup Kasir & Rekonsiliasi/);
  assert.match(source, /Number\(opening\)>0\?money\(Number\(opening\)\):null/);
  assert.match(source, /Number\(actualCash\)>0\?money\(Number\(actualCash\)\):null/);
  assert.match(source, /Number\(actualNonCash\)>0\?money\(Number\(actualNonCash\)\):null/);
  assert.doesNotMatch(source, /text-sm font-bold tabular-nums text-slate-900">\{money\(Number\(/);
});
