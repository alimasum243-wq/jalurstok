import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
const root=resolve(dirname(fileURLToPath(import.meta.url)),"../../../..");
const read=(path)=>readFileSync(resolve(root,path),"utf8");
test("receivables phase 1 schema is tenant scoped, RLS protected and atomic",()=>{
 const sql=read("supabase/migrations/20261224130000_customers_receivables_phase1.sql");
 for(const table of ["customers","customer_receivables","customer_receivable_payments"])assert.match(sql,new RegExp("CREATE TABLE IF NOT EXISTS public\\."+table));
 assert.equal((sql.match(/ENABLE ROW LEVEL SECURITY/g)||[]).length,3);
 assert.match(sql,/pg_advisory_xact_lock/);
 assert.match(sql,/REVOKE ALL ON FUNCTION public\.record_customer_receivable_payment_v1/);
 assert.match(sql,/RECEIVABLE_OVERPAYMENT/);
 assert.match(sql,/BEFORE UPDATE OR DELETE/);
});
test("receivables API enforces owner, paid plans, tenant scoping and idempotent payments",()=>{
 const api=read("apps/api/src/routes/receivables.ts");
 assert.match(api,/auth\.user\.role !== "OWNER"/);
 assert.match(api,/\["SALES_PRO", "WHOLESALE"\]\.includes\(auth\.subscription\.plan_id\)/);
 assert.match(api,/Fitur Buku Piutang tersedia di paket Bisnis & Sales Kanvas atau Grosir\./);
 assert.ok((api.match(/\.eq\("tenant_id", user\.tenant_id\)/g)||[]).length>=8);
 assert.match(api,/Idempotency-Key wajib diisi/);
 assert.match(api,/runIdempotent/);
 assert.doesNotMatch(api,/stock_ledgers|process_sale_checkout_v2/);
});
test("receivables UI is owner entitlement gated and ACT is gated by team activities",()=>{
 const app=read("apps/web/src/App.tsx");
 assert.match(app,/\.\.\.\(teamActivitiesEnabled \? \[\{\s*id: "ACT" as const, label: "Aktivitas", icon: ClipboardList\s*\}\] : \[\]\)/);
 assert.ok((app.match(/\.\.\.\(teamActivitiesEnabled \? \[\{ id: "ACT" as const/g)||[]).length>=3);
 assert.match(app,/canAccess\(me\.subscription\?\.plan,role,"receivables"\)/);
 assert.match(app,/tab==="AR"&&receivablesEnabled/);
});
