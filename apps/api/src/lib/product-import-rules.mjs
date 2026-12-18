export function normalizeDuplicateText(value) {
  return String(value ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("id-ID").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function nameSimilarity(left, right) {
  if (left === right) return 1;
  if (left.length < 3 || right.length < 3) return 0;
  const grams = (value) => {
    const result = new Set();
    for (let index = 0; index < value.length - 1; index += 1) result.add(value.slice(index, index + 2));
    return result;
  };
  const a = grams(left);
  const b = grams(right);
  let common = 0;
  for (const gram of a) if (b.has(gram)) common += 1;
  return (2 * common) / (a.size + b.size);
}

function trigrams(value) {
  const all = [];
  for (let index = 0; index <= value.length - 3; index += 1) all.push(value.slice(index, index + 3));
  if (all.length <= 8) return new Set(all);
  const selected = new Set();
  for (let index = 0; index < 8; index += 1) {
    selected.add(all[Math.round(index * (all.length - 1) / 7)]);
  }
  return selected;
}

export function buildProductDuplicateIndex(products) {
  const bySku = new Map();
  const byBarcode = new Map();
  const byLikelyIdentity = new Map();
  const byTrigram = new Map();

  for (const product of products) {
    const sku = normalizeDuplicateText(product.sku);
    const barcode = normalizeDuplicateText(product.barcode);
    const name = normalizeDuplicateText(product.name);
    const brand = normalizeDuplicateText(product.brand);
    const unit = normalizeDuplicateText(product.base_unit);
    if (sku && !bySku.has(sku)) bySku.set(sku, product);
    if (barcode && !byBarcode.has(barcode)) byBarcode.set(barcode, product);
    const identity = [name, brand, unit].join("|");
    if (name && !byLikelyIdentity.has(identity)) byLikelyIdentity.set(identity, product);
    for (const gram of trigrams(name)) {
      const bucket = byTrigram.get(gram) ?? [];
      bucket.push(product);
      byTrigram.set(gram, bucket);
    }
  }

  return { bySku, byBarcode, byLikelyIdentity, byTrigram };
}

export function findProductDuplicate(index, row, threshold = 0.88) {
  const sku = normalizeDuplicateText(row.sku);
  const barcode = normalizeDuplicateText(row.barcode);
  const name = normalizeDuplicateText(row.name);
  const brand = normalizeDuplicateText(row.brand);
  const unit = normalizeDuplicateText(row.base_unit);

  const skuMatch = sku ? index.bySku.get(sku) : undefined;
  if (skuMatch) return { type: "EXACT_SKU", product: skuMatch };

  const barcodeMatch = barcode ? index.byBarcode.get(barcode) : undefined;
  if (barcodeMatch) return { type: "EXACT_BARCODE", product: barcodeMatch };

  const likelyMatch = index.byLikelyIdentity.get([name, brand, unit].join("|"));
  if (likelyMatch) return { type: "LIKELY_SAME", product: likelyMatch };

  if (name.length < 3) return null;
  const candidates = new Set();
  for (const gram of trigrams(name)) {
    for (const product of index.byTrigram.get(gram) ?? []) candidates.add(product);
  }
  let best = null;
  let bestScore = threshold;
  for (const product of candidates) {
    const score = nameSimilarity(name, normalizeDuplicateText(product.name));
    if (score >= bestScore) {
      best = product;
      bestScore = score;
    }
  }
  return best ? { type: "SIMILAR_NAME", product: best, score: bestScore } : null;
}
