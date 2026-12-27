import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const root=fileURLToPath(new URL("../../../../",import.meta.url));const read = async path => {
  if (path === "apps/web/src/components/WarehouseView.tsx") {
    const parts = await Promise.all([
      "apps/web/src/components/WarehouseView.tsx",
      "apps/web/src/components/warehouse/ProductFormModal.tsx",
      "apps/web/src/components/warehouse/ProductListSection.tsx"
    ].map(file => readFile(join(root, file), "utf8")));
    return parts.join("\n");
  }
  return readFile(join(root, path), "utf8");
};
test("P1-B migration secures 8-arg return RPC and isolates DAMAGED branch",async()=>{const sql=await read("supabase/migrations/20261220200000_inventory_p1b_customer_return_condition.sql");assert.match(sql,/item_condition VARCHAR\(16\) NOT NULL DEFAULT 'SELLABLE'/);assert.match(sql,/CHECK \(item_condition IN \('SELLABLE','DAMAGED'\)\)/);assert.match(sql,/SECURITY DEFINER SET search_path = ''/);assert.match(sql,/process_customer_return\(UUID, UUID, UUID, UUID, TEXT, JSONB, TEXT, TEXT\)/);assert.match(sql,/REVOKE ALL ON FUNCTION public\.process_customer_return[\s\S]*?FROM PUBLIC, anon, authenticated/);assert.match(sql,/GRANT EXECUTE ON FUNCTION public\.process_customer_return[\s\S]*?TO service_role/);assert.match(sql,/item_condition\)\s*VALUES[\s\S]*?v_condition/);const damaged=sql.slice(sql.indexOf("IF v_condition = 'DAMAGED'"),sql.indexOf('ELSE',sql.indexOf("IF v_condition = 'DAMAGED'")));assert.doesNotMatch(damaged,/location_stocks|recalculate_weighted_avco|stock_ledgers/);assert.match(sql,/INSERT INTO public\.team_activities[\s\S]*?'RETURN'[\s\S]*?v_damaged_units/);assert.match(sql,/unit_cost_snapshot, notes/);assert.equal((sql.match(/\$function\$;/g)||[]).length,1);});
test("customer return API accepts item_condition",async()=>{const s=await read("apps/api/src/routes/transactions.ts");assert.match(s,/item_condition: z\.enum\(\["SELLABLE", "DAMAGED"\]\)\.default\("SELLABLE"\)/);});
test("damaged customer returns are tenant-scoped and cost-free",async()=>{const s=await read("apps/api/src/routes/operations.ts");const e=s.slice(s.indexOf('routes.get("/damaged-goods"'));assert.ok(e.includes("customer_return_damaged"));assert.ok(e.includes('from("customer_return_items")'));assert.ok(e.includes('.eq("item_condition", "DAMAGED")'));assert.ok(e.includes('.eq("customer_return.tenant_id", user.tenant_id)'));assert.doesNotMatch(e,/customer_return_items[\s\S]*?cost_price_snapshot/);assert.ok(e.includes("customer_returns!inner(id,tenant_id,transaction_id,created_at)"));assert.ok(!e.includes("select(\"id,qty,created_at"));assert.ok(e.includes("referencedTable: \"customer_returns\""));assert.ok(e.includes(".gte(\"customer_return.created_at\", from)"));assert.ok(e.includes(".lte(\"customer_return.created_at\", to)"));assert.match(e,/\.sort\(\(a, b\) => \{[\s\S]*?return bTime - aTime;/);});
test("HPP correction UI is OWNER-only, idempotent and keeps traceability privacy",async()=>{const view=await read("apps/web/src/components/WarehouseView.tsx");const modal=await read("apps/web/src/components/warehouse/CostCorrectionModal.tsx");assert.match(view,/<CostCorrectionModal[^>]*role=\{role\}/);assert.match(modal,/open=\{role === "OWNER" && Boolean\(costProduct\)\}/);const s=view+"\n"+modal;const trace=await read("apps/web/src/components/warehouse/ProductTraceabilityModal.tsx");assert.match(s,/role === "OWNER"[\s\S]*?Koreksi HPP/);assert.ok(s.includes('headers:{"Idempotency-Key":costKey}'));assert.ok(s.includes("/api/inventory/cost-history?product_id="));assert.ok(s.includes("unit_cost_snapshot"));assert.ok(s.includes("value_change"));assert.ok(trace.includes("HPP dan harga modal tidak ditampilkan"));assert.ok(s.includes("new_cost:Number(costValue)"));assert.ok(!s.includes("new_cost_price:Number(costValue)"));});
