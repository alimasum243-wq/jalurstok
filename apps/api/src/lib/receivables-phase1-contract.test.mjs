import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
const root=resolve(dirname(fileURLToPath(import.meta.url)),"../../../..");
const read=(path)=>readFileSync(resolve(root,path),"utf8");
const appSourcePaths = ["apps/web/src/App.tsx","apps/web/src/components/app/types.ts","apps/web/src/components/app/OfflineGuardView.tsx","apps/web/src/components/app/PasswordRecoveryView.tsx","apps/web/src/components/app/DesktopSidebar.tsx"];
const readAppSource = () => appSourcePaths.map(path => read(path)).join("\n");

test("receivables phase 1 schema is tenant scoped, RLS protected and atomic",()=>{
 const sql=read("supabase/migrations/20261224130000_customers_receivables_phase1.sql");
 for(const table of ["customers","customer_receivables","customer_receivable_payments"])assert.match(sql,new RegExp("CREATE TABLE IF NOT EXISTS public\\."+table));
 assert.equal((sql.match(/ENABLE ROW LEVEL SECURITY/g)||[]).length,3);
 assert.match(sql,/pg_advisory_xact_lock/);
 assert.match(sql,/REVOKE ALL ON FUNCTION public\.record_customer_receivable_payment_v1/);
 assert.match(sql,/RECEIVABLE_OVERPAYMENT/);
 assert.match(sql,/BEFORE UPDATE OR DELETE/);
 assert.ok(sql.includes("CREATE OR REPLACE FUNCTION public.customer_receivables_summary_v1"));
 assert.ok(sql.includes("REVOKE ALL ON FUNCTION public.customer_receivables_summary_v1(uuid,date)"));
 assert.ok(sql.includes("GRANT EXECUTE ON FUNCTION public.customer_receivables_summary_v1(uuid,date) TO service_role"));
});
test("receivables API enforces owner, paid plans, tenant scoping and idempotent payments",()=>{
 const api=read("apps/api/src/routes/receivables.ts");
 assert.ok(api.includes("function todayWib(): string"));
 assert.ok(api.includes('timeZone: "Asia/Jakarta"'));
 assert.match(api,/customer_receivables_summary_v1/);
 assert.ok(!api.includes("summaryRows")&&!api.includes(".limit(2000)")&&!api.includes("toISOString().slice(0,10)"));
 assert.match(api,/auth\.user\.role !== "OWNER"/);
 assert.match(api,/\["SALES_PRO", "WHOLESALE"\]\.includes\(auth\.subscription\.plan_id\)/);
 assert.match(api,/Fitur Buku Piutang tersedia di paket Bisnis & Sales Kanvas atau Grosir\./);
 assert.ok((api.match(/\.eq\("tenant_id", user\.tenant_id\)/g)||[]).length>=8);
 assert.match(api,/Idempotency-Key wajib diisi/);
 assert.match(api,/runIdempotent/);
 assert.doesNotMatch(api,/stock_ledgers|process_sale_checkout_v2/);
});
test("receivables UI remains owner entitlement gated without ACT navigation",()=>{
 const view=read("apps/web/src/components/ReceivablesView.tsx");
 assert.ok(view.includes('timeZone:"Asia/Jakarta"'));
 assert.ok(view.includes("todayWib()"));
 assert.ok(!view.includes("toISOString().slice(0,10)"));
 const app=readAppSource();
 assert.doesNotMatch(app,/teamActivitiesEnabled|team_activities|tab==="ACT"|ActivitiesView/);
 assert.match(app,/canAccess\(me\.subscription\?\.plan,role,"receivables"\)/);
 assert.match(app,/tab==="AR"&&receivablesEnabled/);
});
