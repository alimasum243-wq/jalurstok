import type { createAdminClient } from "./supabase";

export const importFieldLabels: Record<string, string> = {
  sku: "SKU", barcode: "Barcode", nama_produk: "Nama produk", merek: "Merek",
  satuan_dasar: "Satuan dasar", satuan_beli: "Satuan beli",
  isi_per_satuan_beli: "Isi per satuan beli", harga_modal: "Harga modal",
  harga_ecer: "Harga ecer", harga_grosir: "Harga grosir",
  min_qty_grosir: "Minimal jumlah grosir", aktif: "Status aktif"
};

export function importIssueReason(issue: { path: PropertyKey[]; code: string; message?: string }): string {
  const field = String(issue.path[0] ?? "");
  const label = importFieldLabels[field] ?? "Data";
  if (issue.code === "invalid_type") return label + " wajib diisi atau menggunakan format yang benar.";
  if (issue.code === "too_small") return label + " belum memenuhi nilai minimum.";
  if (issue.code === "too_big") return label + " melebihi batas yang diizinkan.";
  if (issue.code === "invalid_value") return label + " memiliki pilihan yang tidak dikenali.";
  if (issue.code === "custom" && issue.message) return issue.message;
  return label + " tidak valid. Periksa kembali nilainya.";
}

export async function loadTenantProducts(admin: ReturnType<typeof createAdminClient>, tenantId: string) {
  const products: Array<{ id: string; sku: string; barcode: string | null; name: string; brand: string | null; base_unit: string; is_active: boolean }> = [];
  const pageSize = 1000;
  const maxRows = 100000;
  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const { data, error } = await admin.from("products")
      .select("id,sku,barcode,name,brand,base_unit,is_active")
      .eq("tenant_id", tenantId)
      .order("id")
      .range(offset, offset + pageSize - 1);
    if (error) return { data: [], error };
    const page = data ?? [];
    products.push(...page);
    if (page.length < pageSize) return { data: products, error: null };
  }
  return { data: [], error: new Error("Katalog terlalu besar untuk diperiksa sekaligus. Gunakan pencarian atau hubungi dukungan.") };
}
