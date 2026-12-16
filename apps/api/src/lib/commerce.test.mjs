import test from "node:test";
import assert from "node:assert/strict";

function sellingPrice(product, qty) {
  return product.wholesale_price != null && product.wholesale_min_qty != null && qty >= product.wholesale_min_qty
    ? Number(product.wholesale_price) : Number(product.retail_price);
}
function change(amount, paid) { return Math.max(0, Number(paid) - Number(amount)); }
test("harga grosir berlaku saat kuantitas mencapai minimum", () => {
  const p = { retail_price: 12000, wholesale_price: 10000, wholesale_min_qty: 5 };
  assert.equal(sellingPrice(p, 4), 12000);
  assert.equal(sellingPrice(p, 5), 10000);
});
test("harga ecer digunakan bila harga grosir tidak dikonfigurasi", () => {
  assert.equal(sellingPrice({ retail_price: 8500 }, 99), 8500);
});
test("kembalian tidak negatif", () => {
  assert.equal(change(25000, 30000), 5000);
  assert.equal(change(25000, 20000), 0);
});
