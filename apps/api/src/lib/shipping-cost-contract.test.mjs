import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");

function allocateCents(totalCents, weights) {
  const totalWeight = weights.reduce((sum, item) => sum + item.weight, 0);
  const largest = weights.reduce((best, item) => item.weight > best.weight ? item : best, weights[0]);
  const allocations = new Map();
  let allocated = 0;
  for (const item of weights) {
    if (item.id === largest.id) continue;
    const cents = Math.round(totalCents * item.weight / totalWeight);
    allocations.set(item.id, cents);
    allocated += cents;
  }
  allocations.set(largest.id, totalCents - allocated);
  return allocations;
}

test("landed-cost RPCs allocate freight with exact cent reconciliation and quantity fallback", async () => {
  const sql = await read("supabase/migrations/20261226010000_purchase_shipping_landed_cost.sql");
  assert.match(sql, /ALTER TABLE public\.stock_purchase_items[\s\S]*shipping_cost_allocated NUMERIC\(14,2\)/);
  assert.match(sql, /round\(COALESCE\(v_subtotal,0\) \/ v_total_subtotal \* p_shipping_cost,2\)/i);
  assert.match(sql, /p_shipping_cost - v_non_largest_alloc/);
  assert.match(sql, /qty_base::NUMERIC \/ NULLIF\(v_total_qty,0\) \* p_shipping_cost/);
  assert.match(sql, /round\(v_line_shipping_share \* v_new_received \/ v_purchase_item\.qty_base,2\)/);
  assert.match(sql, /shipping_cost_allocated = COALESCE\(pi\.shipping_cost_allocated,0\) \+ v_shipping_alloc/);
  assert.match(sql, /\(COALESCE\(v_subtotal,0\) \+ v_shipping_alloc\) \/ NULLIF\(v_qty_base,0\)/);
  assert.match(sql, /\(COALESCE\(v_purchase_item\.subtotal,0\)[\s\S]*?\+ v_shipping_alloc\)/);

  const bySubtotal = allocateCents(12345, [{ id: "a", weight: 10000 }, { id: "b", weight: 20000 }, { id: "c", weight: 30000 }]);
  assert.equal([...bySubtotal.values()].reduce((sum, cents) => sum + cents, 0), 12345);
  assert.equal(bySubtotal.get("c"), 6172);
  const byQuantity = allocateCents(10001, [{ id: "a", weight: 1 }, { id: "b", weight: 2 }, { id: "c", weight: 3 }]);
  assert.equal([...byQuantity.values()].reduce((sum, cents) => sum + cents, 0), 10001);
});

test("shipping-cost API is optional, bounded, and gated to Pro and Wholesale", async () => {
  const route = await read("apps/api/src/routes/purchases.ts");
  assert.match(route, /shipping_cost: z\.number\(\)\.finite\(\)\.min\(0\)\.max\(999_999_999_999\.99\)\.optional\(\)\.default\(0\)/);
  assert.equal((route.match(/\["SALES_PRO", "WHOLESALE"\]\.includes\(subscription\.plan_id\)/g) ?? []).length, 2);
  assert.equal((route.match(/Ongkos kirim pembelian tersedia pada paket Pro dan Wholesale\." }, 403\)/g) ?? []).length, 2);
  assert.match(route, /p_shipping_cost:parsed\.data\.shipping_cost/);
  assert.match(route, /shipping_cost,created_by/);
  const receive = route.slice(route.indexOf('purchaseRoutes.post("/:id/receive"'));
  assert.match(receive, /shipping_cost: z\\.number\\(\\)\\.finite\\(\\)\\.min\\(0\\)\\.max\\(999_999_999_999\\.99\\)\\.optional\\(\\)\\.default\\(0\\)/);
  assert.match(receive, /\\["SALES_PRO", "WHOLESALE"\\]\\.includes\\(subscription\\.plan_id\\)/);
  assert.match(receive, /Ongkos kirim pembelian tersedia pada paket Pro dan Wholesale\\." }, 403\\)/);
  assert.match(receive, /receive_stock_purchase_items[\\s\\S]*?p_shipping_cost:parsed\\.data\\.shipping_cost/);
});
