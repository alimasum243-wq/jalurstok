import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const root=fileURLToPath(new URL("../../../../",import.meta.url));
const read=path=>readFile(join(root,path),"utf8");

const readOwnerDashboard = async () => {
  const paths = ["apps/web/src/components/OwnerDashboard.tsx","apps/web/src/components/owner-dashboard/types.ts","apps/web/src/components/owner-dashboard/CashInAndDepositsSection.tsx","apps/web/src/components/owner-dashboard/SalesPerformanceSection.tsx","apps/web/src/components/owner-dashboard/TrendSevenDaysSection.tsx","apps/web/src/components/owner-dashboard/TopProductsSection.tsx","apps/web/src/components/owner-dashboard/RecentExpensesSection.tsx"];
  return (await Promise.all(paths.map(path => read(path)))).join("\n");
};
const appSourcePaths = ["apps/web/src/App.tsx","apps/web/src/components/app/types.ts","apps/web/src/components/app/OfflineGuardView.tsx","apps/web/src/components/app/PasswordRecoveryView.tsx","apps/web/src/components/app/DesktopSidebar.tsx"];
const readAppSource = async () => (await Promise.all(appSourcePaths.map(path => read(path)))).join("\n");

test("Owner dashboard avoids full product and inventory requests and uses server stock summary",async()=>{
 const [dashboard,operations]=await Promise.all([readOwnerDashboard(),read("apps/api/src/routes/operations.ts")]);
 assert.doesNotMatch(dashboard,/\/api\/products\?limit=1000|\/api\/inventory\/balances/);
 assert.match(dashboard,/summary\?\.has_any_stock === true/);
 assert.match(operations,/summary\.has_any_stock = hasAnyStock/);
});
test("Owner dashboard requests four recent expenses and uses summary total",async()=>{
 const [dashboard,operations]=await Promise.all([readOwnerDashboard(),read("apps/api/src/routes/operations.ts")]);
 assert.match(dashboard,/&limit=4/);assert.match(dashboard,/Number\(summary\?\.operating_expenses \?\? 0\)/);
 assert.match(operations,/Math\.min\(requestedLimit, 100\)/);
});
test("Owner dashboard fetches only open Sales deposits",async()=>{
 const [dashboard,operations]=await Promise.all([readOwnerDashboard(),read("apps/api/src/routes/operations.ts")]);
 assert.match(dashboard,/sales-deposits\?status=open/);
 assert.match(operations,/query\("status"\) === "open"[\s\S]*?PENDING[\s\S]*?NEEDS_CORRECTION/);
});
test("summary-only receivable/payable requests skip list queries",async()=>{
 const [dashboard,receivables,payables]=await Promise.all([readOwnerDashboard(),read("apps/api/src/routes/receivables.ts"),read("apps/api/src/routes/payables.ts")]);
 assert.match(dashboard,/\/api\/receivables\?summary_only=true/);assert.match(dashboard,/\/api\/payables\?summary_only=true/);
 assert.match(receivables,/summaryOnly \? Promise\.resolve\(\{ data: \[\], error: null \}\) : query/);
 assert.match(payables,/summaryOnly\?Promise\.resolve\(\{data:\[\],error:null\}\):query/);
});
test("Owner navigation preserves supported tabs and removes the retired ACT tab",async()=>{
 const app=await readAppSource();
 assert.match(app,/type Tab = [^;]*"ANALYTICS"/);assert.match(app,/type Tab = [^;]*"AUDIT"/);assert.doesNotMatch(app,/type Tab = [^;]*"ACT"/);
 assert.match(app,/id:"TX" as const,label:"Riwayat"/);
 assert.doesNotMatch(app.match(/const nav:[\s\S]*?\];/)?.[0]??"",/id:"ANALYTICS"/);
 assert.match(app,/setTab\("ANALYTICS"\)[\s\S]*?Analisis Bisnis/);
 assert.match(app,/setTab\("AUDIT"\)[\s\S]*?Riwayat Aktivitas/);
 assert.match(app,/navigateDashboard/);
});
test("transaction list uses explicit fields for receipt and return frontend",async()=>{
 const route=await read("apps/api/src/routes/transactions.ts");
 assert.match(route,/\.select\("id,location_id,user_id,invoice_number,customer_name,customer_phone,total_amount,payment_method,created_at,verification_token,cash_received,change_amount,voided_at,void_reason,voided_by,transaction_items\(id,product_id,selling_price,qty,subtotal\),customer_returns\(id,reason,settlement_type,total_refund,created_at,customer_return_items\(transaction_item_id,qty,refund_subtotal\)\)"\)/);
 assert.doesNotMatch(route,/\.select\("\*, transaction_items\(\*\)/);
});
