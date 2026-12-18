export function normalizeProductText(value) {
  return String(value ?? "").normalize("NFKC").toLocaleLowerCase("id-ID").replace(/[\\u0300-\\u036f]/g, "").replace(/[^\\p{L}\\p{N}]+/gu, " ").trim().replace(/\\s+/g, " ");
}

export function productNameSimilarity(left, right) {
  const a = normalizeProductText(left), b = normalizeProductText(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (Math.abs(a.length - b.length) > Math.max(a.length, b.length) * 0.35) return 0;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    previous = current;
  }
  return 1 - previous[b.length] / Math.max(a.length, b.length);
}

export function detectProductDuplicate(row, existing, seenSku = new Set(), seenBarcode = new Set()) {
  const sku = normalizeProductText(row.sku);
  const barcode = normalizeProductText(row.barcode);
  const bySku = existing.find(item => normalizeProductText(item.sku) === sku);
  if (bySku || seenSku.has(sku)) return {
    status: "DUPLICATE_SKU", product: bySku ?? null,
    reason: seenSku.has(sku) ? "SKU sudah digunakan pada baris lain dalam file." : "SKU sudah digunakan produk lain pada usaha ini, termasuk produk nonaktif."
  };
  const byBarcode = barcode ? existing.find(item => normalizeProductText(item.barcode) === barcode) : undefined;
  if (byBarcode || (barcode && seenBarcode.has(barcode))) return {
    status: "DUPLICATE_BARCODE", product: byBarcode ?? null,
    reason: seenBarcode.has(barcode) ? "Barcode sudah digunakan pada baris lain dalam file." : "Barcode sudah digunakan produk lain pada usaha ini."
  };
  const name = normalizeProductText(row.name), brand = normalizeProductText(row.brand), unit = normalizeProductText(row.base_unit);
  const exact = existing.find(item => normalizeProductText(item.name) === name && normalizeProductText(item.brand) === brand && normalizeProductText(item.base_unit) === unit);
  if (exact) return { status: "POSSIBLE_DUPLICATE", product: exact, reason: "Nama, merek, dan satuan sama dengan produk yang sudah ada." };
  const similar = existing.map(item => ({ item, score: productNameSimilarity(name, item.name) })).filter(item => item.score >= 0.88).sort((a, b) => b.score - a.score)[0];
  if (similar) return { status: "SIMILAR_NAME", product: similar.item, reason: "Nama produk sangat mirip dengan produk yang sudah ada." };
  return { status: "READY", product: null, reason: "" };
}
