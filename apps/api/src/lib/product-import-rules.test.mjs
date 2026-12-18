import test from "node:test";
import assert from "node:assert/strict";
import { buildProductDuplicateIndex, findProductDuplicate } from "./product-import-rules.mjs";

const existing = [
  { id: "inactive-1", sku: "SKU-OLD", barcode: "8990001", name: "Oli Mesin Motor 10W40", brand: "Yamaha", base_unit: "BOTOL", is_active: false },
  { id: "active-2", sku: "BUSI-02", barcode: null, name: "Busi NGK Iridium", brand: "NGK", base_unit: "PCS", is_active: true },
  { id: "active-3", sku: "KAMPAS-03", barcode: null, name: "Kampas Rem Depan Honda", brand: "Honda", base_unit: "PCS", is_active: true }
];
const index = buildProductDuplicateIndex(existing);

test("detects exact SKU case-insensitively, including inactive products", () => {
  const match = findProductDuplicate(index, { sku: " sku-old ", name: "Oli lain", base_unit: "PCS" });
  assert.equal(match?.type, "EXACT_SKU");
  assert.equal(match?.product.id, "inactive-1");
});

test("detects exact barcode", () => {
  const match = findProductDuplicate(index, { sku: "SKU-NEW", barcode: "8990001", name: "Oli lain", base_unit: "PCS" });
  assert.equal(match?.type, "EXACT_BARCODE");
});

test("detects likely same name, brand, and base unit", () => {
  const match = findProductDuplicate(index, { sku: "SKU-NEW", name: "Busi NGK Iridium", brand: "NGK", base_unit: "PCS" });
  assert.equal(match?.type, "LIKELY_SAME");
  assert.equal(match?.product.id, "active-2");
});

test("detects very similar names for user review", () => {
  const match = findProductDuplicate(index, { sku: "SKU-NEW", name: "Kampas Rem Depan Hondaa", brand: "Honda", base_unit: "PCS" });
  assert.equal(match?.type, "SIMILAR_NAME");
  assert.equal(match?.product.id, "active-3");
});

test("does not classify unrelated products as duplicates", () => {
  const match = findProductDuplicate(index, { sku: "SKU-NEW", name: "Lampu Sein LED", brand: "Universal", base_unit: "PCS" });
  assert.equal(match, null);
});
