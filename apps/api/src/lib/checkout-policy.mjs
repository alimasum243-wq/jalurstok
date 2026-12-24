export function shouldValidateCurrentPrice(isOfflineSync, offlineSyncId) {
  const validOfflineId = typeof offlineSyncId === "string"
    && offlineSyncId.trim().length > 0
    && offlineSyncId.trim().length <= 64;
  return !(isOfflineSync === true && validOfflineId);
}

export function mapCheckoutRpcError(message) {
  const detail = typeof message === "string" ? message : "";
  if (/langganan|subscription|paket langganan|Transaksi kredit tersedia pada paket/i.test(detail)) {
    return { status: 403, code: "SUBSCRIPTION_INACTIVE", message: detail || "Langganan usaha tidak aktif atau telah berakhir." };
  }
  if (/stok tidak mencukupi|sedang dikunci|shift lock|sudah berubah|ID sinkronisasi sudah digunakan oleh transaksi lain/i.test(detail)) {
    return { status: 409, code: "TRANSACTION_CONFLICT", message: detail };
  }
  if (/data transaksi|jumlah atau harga|harga produk|produk tidak ditemukan|lokasi transaksi|pengguna tidak berhak|usaha tidak ditemukan|uang diterima|Pelanggan tidak ditemukan atau tidak aktif/i.test(detail)) {
    return { status: 400, code: "TRANSACTION_INVALID", message: detail };
  }
  return { status: 500, code: "TRANSACTION_FAILED", message: "Transaksi gagal diproses." };
}


export function mapVoidRpcError(message) {
  const detail = typeof message === "string" ? message : "";
  if (detail.includes("CREDIT_RECEIVABLE_HAS_PAYMENT")) {
    return { status: 409, code: "CREDIT_RECEIVABLE_HAS_PAYMENT", message: "Nota kredit tidak dapat dibatalkan karena piutang sudah memiliki pembayaran. Periksa riwayat cicilan atau pelunasan terlebih dahulu." };
  }
  return { status: 400, message: /tidak ditemukan|sudah pernah|alasan|Owner|usaha|item/i.test(detail) ? detail : "Pembatalan transaksi gagal diproses." };
}

export function mapCustomerReturnRpcError(message) {
  const detail = typeof message === "string" ? message : "";
  if (detail.includes("CREDIT_RETURN_REFUND_NOT_ALLOWED")) {
    return { status: 400, code: "CREDIT_RETURN_REFUND_NOT_ALLOWED", message: "Retur nota kredit tidak dapat menggunakan pengembalian dana. Gunakan Tukar Barang, atau Batalkan Nota jika piutang belum dibayar." };
  }
  return { status: 400, message: "Retur gagal diproses." };
}
