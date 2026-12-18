export type ProductImportDuplicateRecord = {
  id: string; sku: string; barcode: string | null; name: string; brand: string | null;
  base_unit: string; is_active: boolean;
};
export type ProductImportDuplicateInput = { sku: string; barcode?: string | null; name: string; brand?: string | null; base_unit: string };
export type ProductImportDuplicateResult = {
  status: "READY" | "DUPLICATE_SKU" | "DUPLICATE_BARCODE" | "POSSIBLE_DUPLICATE" | "SIMILAR_NAME";
  product: ProductImportDuplicateRecord | null; reason: string;
};
export function normalizeProductText(value: string | null | undefined): string;
export function productNameSimilarity(left: string, right: string): number;
export function detectProductDuplicate(row: ProductImportDuplicateInput, existing: ProductImportDuplicateRecord[], seenSku?: Set<string>, seenBarcode?: Set<string>): ProductImportDuplicateResult;
