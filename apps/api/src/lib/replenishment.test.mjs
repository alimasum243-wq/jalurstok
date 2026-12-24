import test from "node:test";
import assert from "node:assert/strict";
import { calculateReplenishmentSuggestion } from "./replenishment.mjs";

test("incoming purchase quantities reduce the replenishment gap", () => {
  assert.deepEqual(calculateReplenishmentSuggestion({
    minStock: 10, reorderQty: 30, totalStock: 4, incomingQty: 8, orderMultiple: null
  }), { stockPosition: 12, suggestedQty: 18 });
});

test("replenishment threshold uses total stock plus incoming stock", () => {
  const belowThreshold = calculateReplenishmentSuggestion({
    minStock: 10, reorderQty: null, totalStock: 3, incomingQty: 7, orderMultiple: 1
  });
  assert.equal(belowThreshold.stockPosition, 10);
  assert.equal(belowThreshold.suggestedQty, 10);
  assert.ok(belowThreshold.stockPosition <= 10);
  assert.equal(calculateReplenishmentSuggestion({
    minStock: 10, reorderQty: null, totalStock: 4, incomingQty: 7, orderMultiple: 1
  }).stockPosition <= 10, false);
});

test("order suggestion rounds up to an order_multiple and never returns zero", () => {
  assert.deepEqual(calculateReplenishmentSuggestion({
    minStock: 10, reorderQty: 30, totalStock: 12, incomingQty: 3, orderMultiple: 8
  }), { stockPosition: 15, suggestedQty: 16 });
  assert.equal(calculateReplenishmentSuggestion({
    minStock: 10, reorderQty: 20, totalStock: 20, incomingQty: 0, orderMultiple: 6
  }).suggestedQty, 6);
});

test("null reorder_qty falls back to twice min_stock", () => {
  assert.deepEqual(calculateReplenishmentSuggestion({
    minStock: 5, reorderQty: null, totalStock: 2, incomingQty: 1, orderMultiple: null
  }), { stockPosition: 3, suggestedQty: 7 });
});

test("legacy reorder_qty at or below min_stock subtracts incoming only", () => {
  assert.deepEqual(calculateReplenishmentSuggestion({
    minStock: 10, reorderQty: 8, totalStock: 2, incomingQty: 3, orderMultiple: null
  }), { stockPosition: 5, suggestedQty: 5 });
  assert.deepEqual(calculateReplenishmentSuggestion({
    minStock: 10, reorderQty: 10, totalStock: 2, incomingQty: 4, orderMultiple: null
  }), { stockPosition: 6, suggestedQty: 6 });
});

test("legacy reorder_qty suggestion still rounds up to order_multiple", () => {
  assert.deepEqual(calculateReplenishmentSuggestion({
    minStock: 10, reorderQty: 8, totalStock: 1, incomingQty: 3, orderMultiple: 6
  }), { stockPosition: 4, suggestedQty: 6 });
});
