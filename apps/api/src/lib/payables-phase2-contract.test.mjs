import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {dirname,resolve} from "node:path";
const root=resolve(dirname(fileURLToPath(import.meta.url)),"../../../..");
const read=p=>readFileSync(resolve(root,p),"utf8");
const readOwnerDashboard = () => {
  const paths = ["apps/web/src/components/OwnerDashboard.tsx","apps/web/src/components/owner-dashboard/types.ts","apps/web/src/components/owner-dashboard/CashInAndDepositsSection.tsx","apps/web/src/components/owner-dashboard/SalesPerformanceSection.tsx","apps/web/src/components/owner-dashboard/TrendSevenDaysSection.tsx","apps/web/src/components/owner-dashboard/TopProductsSection.tsx","apps/web/src/components/owner-dashboard/RecentExpensesSection.tsx"];
  return paths.map(path => read(path)).join("\n");
};
const appSourcePaths = ["apps/web/src/App.tsx","apps/web/src/components/app/types.ts","apps/web/src/components/app/OfflineGuardView.tsx","apps/web/src/components/app/PasswordRecoveryView.tsx","apps/web/src/components/app/DesktopSidebar.tsx"];
const readAppSource = () => appSourcePaths.map(path => read(path)).join("\n");

test("supplier payables phase 2 schema is tenant scoped, RLS protected and atomic",()=>{
 const sql=read("supabase/migrations/20261224140000_supplier_payables_phase2.sql");
 for(const table of ["supplier_payables","supplier_payable_payments"])assert.match(sql,new RegExp("CREATE TABLE IF NOT EXISTS public\\."+table));
 assert.match(sql,/REFERENCES public\.suppliers\(id\)/);assert.match(sql,/REFERENCES public\.stock_purchases\(id\)/);
 assert.equal((sql.match(/ENABLE ROW LEVEL SECURITY/g)||[]).length,2);
 assert.match(sql,/supplier_payable_payments_append_only/);assert.match(sql,/pg_trigger_depth\(\) > 1/);
 for(const fn of ["record_supplier_payable_payment_v1","supplier_payables_summary_v1"]){assert.ok(sql.includes("CREATE OR REPLACE FUNCTION public."+fn));assert.match(sql,/SECURITY DEFINER/);assert.match(sql,/SET search_path = ''/);assert.ok(sql.includes("REVOKE ALL ON FUNCTION public."+fn));}
 assert.match(sql,/PAYABLE_OVERPAYMENT/);assert.match(sql,/pg_advisory_xact_lock/);
});
test("payables API enforces owner, paid plans, tenant scope, idempotency and WIB date",()=>{
 const api=read("apps/api/src/routes/payables.ts");
 assert.match(api,/auth\.user\.role!==?"OWNER"/);assert.match(api,/SALES_PRO/);assert.match(api,/WHOLESALE/);assert.match(api,/Fitur Buku Utang Supplier tersedia/);
 assert.match(api,/\.eq\("tenant_id",user\.tenant_id\)/);assert.match(api,/Idempotency-Key wajib diisi/);assert.match(api,/runIdempotent/);assert.match(api,/todayWib/);assert.doesNotMatch(api,/stock_ledgers|process_sale_checkout_v2|avco/i);
});
test("payables UI and navigation remain entitlement gated and use modal confirmation",()=>{
 const view=read("apps/web/src/components/PayablesView.tsx");assert.ok(view.includes("todayWib"));assert.ok(view.includes("Lunasi Penuh"));assert.ok(view.includes("supplier_id"));assert.ok(!view.includes("window.confirm"));
 const app=readAppSource();assert.ok(app.includes('canAccess(me.subscription?.plan,role,"payables")'));assert.ok(app.includes('tab==="AP"&&payablesEnabled'));assert.ok(app.includes('"AR", "AP"'));assert.match(app,/return validTabs\.filter\(tab => tab !== "AR" && tab !== "AP"\)/);
 const dash=readOwnerDashboard();assert.ok(dash.includes("Total Piutang Pelanggan"));assert.ok(dash.includes("Total Utang ke Supplier"));
});
