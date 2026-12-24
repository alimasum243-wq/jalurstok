export const ROLE_LABELS: Record<string, string> = {
  OWNER: "Pemilik",
  WAREHOUSE_ADMIN: "Admin Gudang",
  CASHIER: "Kasir",
  SALES: "Sales"
};
export const LOCATION_TYPE_LABELS: Record<string, string> = {
  WAREHOUSE: "Gudang",
  STORE: "Toko",
  SALES_AGENT: "Stok Sales"
};
export const PAYMENT_DESCRIPTION = "Pencatatan pembayaran non-tunai (diproses di luar aplikasi).";
export const PAYMENT_LABELS: Record<string, string> = {
  CASH: "Tunai",
  TRANSFER: "Transfer",
  QRIS: "QRIS",
  CREDIT: "Kredit / Tempo"
};
export const MOVEMENT_LABELS: Record<string, string> = {
  INBOUND: "Stok Masuk",
  PURCHASE_IN: "Pembelian Stok",
  CUSTOMER_RETURN: "Retur Pembeli",
  SALE_VOID: "Pembatalan Penjualan",
  SALE: "Penjualan",
  TRANSFER_OUT: "Transfer Keluar",
  TRANSFER_IN: "Transfer Masuk",
  TRANSFER: "Transfer Stok",
  STOCK_OPNAME: "Penyesuaian Stock Opname",
  SALES_RETURN_OUT: "Setoran Sisa Sales",
  SALES_RETURN_IN: "Sisa Sales Diterima",
  SALES_DAMAGED: "Barang Rusak Sales"
};
export const SUBSCRIPTION_LABELS: Record<string, string> = {
  TRIALING: "Masa Trial",
  ACTIVE: "Aktif"
};
export const PLAN_LABELS: Record<string, string> = {
  STARTER: "Starter Toko",
  SALES_PRO: "Bisnis & Sales Kanvas",
  WHOLESALE: "Grosir Multi-Gudang"
};
export const labelRole = (value?: string | null) => ROLE_LABELS[value ?? ""] ?? "Pengguna";
export const labelLocationType = (value?: string | null) => LOCATION_TYPE_LABELS[value ?? ""] ?? "Lokasi";
export const labelPayment = (value?: string | null) => PAYMENT_LABELS[value ?? ""] ?? "Lainnya";
export const labelMovement = (value?: string | null) => MOVEMENT_LABELS[value ?? ""] ?? "Mutasi Stok";
export const labelSubscription = (value?: string | null) => SUBSCRIPTION_LABELS[value ?? ""] ?? "Berakhir";
export const labelPlan = (value?: string | null) => PLAN_LABELS[value ?? ""] ?? "Paket";
export const movementTone = (value?: string | null) =>
  value === "INBOUND" || value === "PURCHASE_IN" || value === "CUSTOMER_RETURN" || value === "TRANSFER_IN" || value === "SALES_RETURN_IN" ? "emerald" :
  value === "TRANSFER_OUT" || value === "SALE" || value === "SALES_RETURN_OUT" || value === "SALES_DAMAGED" ? "rose" : "slate";
