export function shouldValidateCurrentPrice(isOfflineSync, offlineSyncId) {
  const validOfflineId = typeof offlineSyncId === "string"
    && offlineSyncId.trim().length > 0
    && offlineSyncId.trim().length <= 64;
  return !(isOfflineSync === true && validOfflineId);
}

export function mapCheckoutRpcError(message) {
  const detail = typeof message === "string" ? message : "";
  if (/langganan|subscription|paket langganan/i.test(detail)) {
    return { status: 403, code: "SUBSCRIPTION_INACTIVE", message: detail || "Langganan usaha tidak aktif atau telah berakhir." };
  }
  if (/stok tidak mencukupi|sedang dikunci|shift lock|sudah berubah/i.test(detail)) {
    return { status: 409, code: "TRANSACTION_CONFLICT", message: detail };
  }
  if (/data transaksi|jumlah atau harga|harga produk|produk tidak ditemukan|lokasi transaksi|pengguna tidak berhak|usaha tidak ditemukan|uang diterima/i.test(detail)) {
    return { status: 400, code: "TRANSACTION_INVALID", message: detail };
  }
  return { status: 500, code: "TRANSACTION_FAILED", message: "Transaksi gagal diproses." };
}
