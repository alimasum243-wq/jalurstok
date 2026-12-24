import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const root=fileURLToPath(new URL("../../../../",import.meta.url));
const read=path=>readFile(join(root,path),"utf8");

test("Owner dashboard avoids full product and inventory requests and uses server stock summary",async()=>{
 const [dashboard,operations]=await Promise.all([read("apps/web/src/components/OwnerDashboard.tsx"),read("apps/api/src/routes/operations.ts")]);
 assert.doesNotMatch(dashboard,/\/api\/products\?limit=1000|\/api\/inventory\/balances/);
 assert.match(dashboard,/summary\?\.has_any_stock === true/);
 assert.match(operations,/summary\.has_any_stock = \[\.\.\.totals\.values\(\)\]\.some\(quantity => quantity > 0\)/);
});
test("Owner dashboard requests four recent expenses and uses summary total",async()=>{
 const [dashboard,operations]=await Promise.all([read("apps/web/src/components/OwnerDashboard.tsx"),read("apps/api/src/routes/operations.ts")]);
 assert.match(dashboard,/&limit=4/);assert.match(dashboard,/Number\(summary\?\.operating_expenses \?\? 0\)/);
 assert.match(operations,/Math\.min\(requestedLimit, 100\)/);
});
test("Owner dashboard fetches only open Sales deposits",async()=>{
 const [dashboard,operations]=await Promise.all([read("apps/web/src/components/OwnerDashboard.tsx"),read("apps/api/src/routes/operations.ts")]);
 assert.match(dashboard,/sales-deposits\?status=open/);
 assert.match(operations,/query\("status"\) === "open"[\s\S]*?PENDING[\s\S]*?NEEDS_CORRECTION/);
});
test("summary-only receivable/payable requests skip list queries",async()=>{
 const [dashboard,receivables,payables]=await Promise.all([read("apps/web/src/components/OwnerDashboard.tsx"),read("apps/api/src/routes/receivables.ts"),read("apps/api/src/routes/payables.ts")]);
 assert.match(dashboard,/\/api\/receivables\?summary_only=true/);assert.match(dashboard,/\/api\/payables\?summary_only=true/);
 assert.match(receivables,/summaryOnly \? Promise\.resolve\(\{ data: \[\], error: null \}\) : query/);
 assert.match(payables,/summaryOnly\?Promise\.resolve\(\{data:\[\],error:null\}\):query/);
});
test("Owner navigation preserves all tab identifiers and moves analytics/audit into secondary menu",async()=>{
 const app=await read("apps/web/src/App.tsx");
 assert.match(app,/type Tab = [^;]*"ANALYTICS"/);assert.match(app,/type Tab = [^;]*"AUDIT"/);assert.match(app,/type Tab = [^;]*"ACT"/);
 assert.match(app,/id:"TX" as const,label:"Laporan"/);
 assert.doesNotMatch(app.match(/const nav:[\s\S]*?\];/)?.[0]??"",/id:"ANALYTICS"/);
 assert.match(app,/setTab\("ANALYTICS"\)[\s\S]*?Analisis Bisnis/);
 assert.match(app,/setTab\("AUDIT"\)[\s\S]*?Audit Logs/);
 assert.match(app,/navigateDashboard/);
});
test("transaction list uses explicit fields for receipt and return frontend",async()=>{
 const route=await read("apps/api/src/routes/transactions.ts");
 assert.match(route,/\.select\("id,location_id,user_id,invoice_number,customer_name,customer_phone,total_amount,payment_method,created_at,verification_token,cash_received,change_amount,voided_at,void_reason,voided_by,transaction_items\(id,transaction_id,product_id,cost_price_snapshot,selling_price,qty,subtotal\),customer_returns\(id,transaction_id,reason,settlement_type,total_refund,created_at,customer_return_items\(id,return_id,transaction_item_id,product_id,qty,selling_price_snapshot,cost_price_snapshot,refund_subtotal,item_condition\)\)"/);
 assert.doesNotMatch(route,/\.select\("\*, transaction_items\(\*\)/);
});
