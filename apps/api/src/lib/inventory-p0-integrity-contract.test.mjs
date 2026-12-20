import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root=fileURLToPath(new URL("../../../../",import.meta.url));
const read=path=>readFile(join(root,path),"utf8");
const migrationPath="supabase/migrations/20261220150000_inventory_p0_integrity_idempotency.sql";

test("idempotency table and RPCs are RLS protected and service-role only",async()=>{
 const sql=await read(migrationPath);
 assert.match(sql,/CREATE TABLE IF NOT EXISTS public\.inventory_idempotency_keys/);
 assert.match(sql,/PRIMARY KEY \(tenant_id, operation, idempotency_key\)/);
 assert.match(sql,/ALTER TABLE public\.inventory_idempotency_keys ENABLE ROW LEVEL SECURITY/);
 assert.match(sql,/REVOKE ALL ON TABLE public\.inventory_idempotency_keys FROM PUBLIC, anon, authenticated/);
 assert.match(sql,/GRANT ALL ON TABLE public\.inventory_idempotency_keys TO service_role/);
 for(const name of ["claim_inventory_idempotency","complete_inventory_idempotency","release_inventory_idempotency","inventory_integrity_audit_v1"]){
  assert.match(sql,new RegExp("FUNCTION public\\."+name+"[\\s\\S]*?SECURITY DEFINER[\\s\\S]*?SET search_path = ''"));
  assert.match(sql,new RegExp("REVOKE ALL ON FUNCTION public\\."+name));
  assert.match(sql,new RegExp("GRANT EXECUTE ON FUNCTION public\\."+name+"[\\s\\S]*?TO service_role"));
 }
 assert.match(sql,/pg_catalog\.length\(pg_catalog\.btrim\(idempotency_key\)\)/);
 assert.match(sql,/state','REPLAY/);
 assert.match(sql,/KEY_REUSED/);
 assert.match(sql,/IN_PROGRESS/);
 assert.doesNotMatch(sql,/\\\\d/);
});

test("stock RPC rewrites preserve deterministic locks and ledger mathematics",async()=>{
 const sql=await read(migrationPath);
 assert.match(sql,/process_sale_transaction/);
 const saleSource=await read("supabase/migrations/20261218220000_reconcile_db_hardening_safe.sql");
 assert.match(saleSource,/ORDER BY x\.product_id/);
 assert.doesNotMatch(sql,/pg_catalog\.replace\(v_def,\s*'FOR SHARE;',\s*'FOR UPDATE;'\)/);
 assert.match(sql,/Match only the products lookup/);
 assert.match(sql,/FROM public\[\.\]products AS p\[[:space:]\]\+WHERE p\[\.\]id = v_item\[\.\]product_id/);
 assert.match(sql,/v_norm, 'FROM public\.products AS p WHERE p\.id = v_item\.product_id AND p\.tenant_id = p_tenant_id AND p\.is_active = TRUE FOR UPDATE;'/);
 assert.match(sql,/FROM public\.tenants AS t WHERE t\.id = p_tenant_id FOR SHARE;/);
 assert.match(sql,/FROM public\.users AS u WHERE u\.id = p_user_id AND u\.tenant_id = p_tenant_id AND u\.is_active = TRUE FOR SHARE;/);
 assert.match(sql,/FROM public\.locations AS l WHERE l\.id = p_location_id AND l\.tenant_id = p_tenant_id FOR SHARE;/);
 assert.match(sql,/process_sales_stock_return__pre_subscription_gate/);
 assert.match(sql,/ORDER BY l\.id FOR UPDATE/);
 assert.match(sql,/''SALES_RETURN_OUT'',v_return_id,-v_item\.qty_returned/);
 assert.match(sql,/''SALES_DAMAGED'',v_return_id,-v_item\.qty_damaged/);
 assert.match(sql,/void_sale_transaction/);
 assert.match(sql,/assert_active_subscription\(p_tenant_id,FALSE\)/);
 assert.match(sql,/IF v_locked THEN RAISE EXCEPTION/);
 assert.match(sql,/recalculate_weighted_avco/);
 assert.match(sql,/WHERE public\.location_stocks\.tenant_id = EXCLUDED\.tenant_id/);
 const voidSource=await read("supabase/migrations/20261219040000_short_invoice_cash_and_customer_returns.sql");
 assert.match(voidSource,/customer_returns cr/);
 assert.match(sql,/void_sale_transaction/);
 assert.match(sql,/process_bulk_stock_opname/);
 assert.match(sql,/'STOCK_OPNAME'/);
 assert.match(sql,/expected_qty/);
 const bulkStart=sql.indexOf("-- Bulk opname:");
 const bulkEnd=sql.indexOf("-- Two location locks",bulkStart);
 assert.ok(bulkStart>=0 && bulkEnd>bulkStart,"bulk opname rewrite block exists");
 const bulk=sql.slice(bulkStart,bulkEnd);
 const targetCheck=bulk.indexOf("pg_catalog.strpos(v_def, 'AS x(product_id UUID,counted_qty BIGINT)')");
 const firstReplace=bulk.indexOf("pg_catalog.replace(v_def,");
 assert.ok(targetCheck>=0 && firstReplace>targetCheck,"bulk opname target must be checked before any replace");
 assert.equal((bulk.match(/pg_catalog\.replace\(v_def,/g)||[]).length,5,"bulk opname fragments are replaced exactly once");
 assert.ok(bulk.indexOf("-- Verify the rewritten function")>firstReplace);
 assert.ok(bulk.indexOf("EXECUTE v_def;")>bulk.indexOf("-- Verify the rewritten function"));
 const bulkPreReplace=bulk.slice(bulk.indexOf("IF pg_catalog.strpos(v_def, 'AS x(product_id UUID,counted_qty BIGINT)')"),bulk.indexOf("-- Apply each original-fragment rewrite"));
 assert.ok(bulkPreReplace.includes("VALUES (p_tenant_id,''OPNAME'',"),"bulk pre-replace activity target uses original OPNAME text");
 assert.ok(!bulkPreReplace.includes("VALUES (p_tenant_id,''STOCK_OPNAME'',"),"bulk pre-replace target must not expect rewritten STOCK_OPNAME text");
 const voidStart=sql.indexOf("-- Sale void:");
 const voidEnd=sql.indexOf("-- Existing wrappers",voidStart);
 const voidBlock=sql.slice(voidStart,voidEnd);
 const avcoReplace=voidBlock.indexOf("v_def:=pg_catalog.replace(v_def,\n        '    INSERT INTO public.transaction_return_items'");
 const avcoAssert=voidBlock.indexOf("IF pg_catalog.strpos(v_def, 'recalculate_weighted_avco')=0");
 assert.ok(avcoReplace>=0 && avcoAssert>avcoReplace,"AVCO result assertion must follow the replace that inserts recalculate_weighted_avco");
 assert.match(voidBlock,/IF pg_catalog\.strpos\(v_def, 'SELECT l\.is_locked INTO v_locked FROM public\.locations l'\)=0/);
 assert.match(voidBlock,/IF pg_catalog\.strpos\(v_def, 'UPDATE public\.products SET cost_price=public\.recalculate_weighted_avco'\)=0/);

 const orderedRewriteBlocks=[
  ["-- Lock product rows exclusively","-- Bulk opname"],
  ["-- Two location locks","-- Sale void:"],
  ["-- Sale void:","-- Existing wrappers"]
 ];
 for (const [begin,end] of orderedRewriteBlocks) {
  const start=sql.indexOf(begin), stop=sql.indexOf(end,start+begin.length);
  assert.ok(start>=0 && stop>start,begin+" block exists");
  const section=sql.slice(start,stop);
  const firstReplaceCandidates=[
   section.indexOf("pg_catalog.replace(v_def"),
   section.indexOf("pg_catalog.regexp_replace(v_def")
  ].filter(index=>index>=0);
  const firstReplace=firstReplaceCandidates.length?Math.min(...firstReplaceCandidates):-1;
  const firstTargetCheck=section.indexOf("pg_catalog.strpos(");
  assert.ok(firstTargetCheck>=0 && firstReplace>firstTargetCheck,begin+" checks target before replacing");
 }

 assert.match(sql,/Stok berubah saat opname berlangsung/);
});

test("integrity audit is bounded, tenant-scoped and exposes required drift signals",async()=>{
 const sql=await read(migrationPath);
 const fn=sql.slice(sql.indexOf("FUNCTION public.inventory_integrity_audit_v1"));
 for(const field of ["checked_at","negative_stock_count","negative_cost_count","ledger_drift_count","ledger_drift_sample","duplicate_active_barcodes_count","duplicate_active_barcodes_sample","open_pos_over_7_days_count","legacy_zero_qty_damaged_ledger_count"])assert.ok(sql.includes(field),field);
 assert.match(fn,/WHERE s\.tenant_id=p_tenant_id/);
 assert.match(fn,/LIMIT 20/);
 assert.match(fn,/reference_type='SALES_DAMAGED' AND l\.qty_change=0/);
 assert.match(fn,/stock_purchases/);
 assert.match(fn,/GRANT EXECUTE ON FUNCTION public\.inventory_integrity_audit_v1\(UUID\) TO service_role/);
});

test("owner-only integrity endpoint ignores tenant query parameters",async()=>{
 const routes=await read("apps/api/src/routes/inventory.ts");
 const helper=await read("apps/api/src/lib/idempotency.ts");
 assert.match(routes,/get\("\/integrity-audit"/);
 const endpoint=routes.slice(routes.indexOf('get("/integrity-audit"'),routes.indexOf('get("/forecast"'));
 assert.match(endpoint,/user\.role !== "OWNER"/);
 assert.match(endpoint,/p_tenant_id: user\.tenant_id/);
 assert.doesNotMatch(endpoint,/c\.req\.query\(["']tenant_id/);
 assert.match(helper,/crypto\.subtle\.digest\("SHA-256"/);
 assert.match(helper,/Idempotency-Key/);
 assert.match(helper,/if \(completed\.error \|\| completed\.data !== true\) \{\s*return \{ status: 503/);
 const completeFailure=helper.slice(helper.indexOf("if (completed.error || completed.data !== true)"),helper.indexOf("return result;",helper.indexOf("if (completed.error || completed.data !== true)")));
 assert.doesNotMatch(completeFailure,/release_inventory_idempotency/);
 assert.match(helper,/release_inventory_idempotency/);
});

test("mutation routes pass idempotency through and bulk opname supports expected_qty",async()=>{
 const inventory=await read("apps/api/src/routes/inventory.ts");
 const purchases=await read("apps/api/src/routes/purchases.ts");
 const transactions=await read("apps/api/src/routes/transactions.ts");
 const bulk=await read("apps/api/src/routes/bulk-opname.ts");
 for(const route of [inventory,purchases,transactions,bulk])assert.match(route,/runIdempotent/);
 assert.match(bulk,/expected_qty/);
 assert.match(bulk,/Stok berubah saat opname berlangsung/);
 assert.match(inventory,/inventory\.inbound/);
 assert.match(inventory,/inventory\.transfer/);
 assert.match(purchases,/purchases\.orders/);
 assert.match(purchases,/purchases\.direct/);
 assert.match(purchases,/purchases\.receive/);
 assert.match(transactions,/transactions\.return/);
 assert.match(transactions,/transactions\.void/);
});
