export interface ProductDuplicateCandidate {
  id: string;
  sku: string;
  barcode?: string | null;
  name: string;
  brand?: string | null;
  base_unit: string;
  is_active?: boolean;
}
export interface ProductDuplicateIndex {
  bySku: Map<string, ProductDuplicateCandidate>;
  byBarcode: Map<string, ProductDuplicateCandidate>;
  byLikelyIdentity: Map<string, ProductDuplicateCandidate>;
  byTrigram: Map<string, ProductDuplicateCandidate[]>;
}
export function normalizeDuplicateText(value: unknown): string;
export function buildProductDuplicateIndex(products: ProductDuplicateCandidate[]): ProductDuplicateIndex;
export function findProductDuplicate(index: ProductDuplicateIndex, row: {
  sku: string; barcode?: string | null; name: string; brand?: string | null; base_unit: string;
}, threshold?: number): { type: "EXACT_SKU" | "EXACT_BARCODE" | "LIKELY_SAME" | "SIMILAR_NAME"; product: ProductDuplicateCandidate; score?: number } | null;
