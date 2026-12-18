import { labelPayment } from "./labels";
export function openWhatsAppReceipt(params: {
  phone?: string | null;
  invoice: string;
  businessName: string;
  items: { name: string; qty: number; price: number }[];
  total: number;
  payment: string;
  pendingSync?: boolean;
  status?: "LUNAS" | "DIBATALKAN";
  customerName?: string | null;
  locationName?: string | null;
  createdAt?: string | null;\n  isTrial?: boolean;
}) {
  const date = new Intl.DateTimeFormat("id-ID", {
    dateStyle: "long", timeStyle: "short", timeZone: "Asia/Jakarta"
  }).format(params.createdAt ? new Date(params.createdAt) : new Date()) + " WIB";
  const lines = [
    `*NOTA PENJUALAN | ${params.businessName.toUpperCase()}*`,
    "━━━━━━━━━━━━━━━━━━━━",
    `No. Nota: ${params.invoice}`,
    `Tanggal: ${date}`,
    params.locationName ? `Cabang: ${params.locationName}` : null,
    params.customerName ? `Pelanggan: ${params.customerName}` : null,
    "━━━━━━━━━━━━━━━━━━━━",
    "*RINCIAN PEMBELIAN*",
    ...params.items.map((item) => `${item.name}\n${item.qty} × Rp${item.price.toLocaleString("id-ID")} = *Rp${(item.qty * item.price).toLocaleString("id-ID")}*`),
    "━━━━━━━━━━━━━━━━━━━━",
    `Metode pembayaran: ${labelPayment(params.payment)}`,
    params.pendingSync ? "*Status: MENUNGGU SINKRONISASI*" : params.status === "DIBATALKAN" ? "*Status: DIBATALKAN*" : "*Status: LUNAS*",
    `*TOTAL AKHIR: Rp${params.total.toLocaleString("id-ID")}*`,
    "",
    `Terima kasih atas kepercayaan Anda kepada ${params.businessName}.`,\n    params.isTrial ? "Dibuat dengan JalurStok · jalurstok.my.id" : null
  ].filter(Boolean).join("\n");
  const clean = (params.phone || "").replace(/\D/g, "").replace(/^0/, "62");
  window.open(`https://wa.me/${clean}?text=${encodeURIComponent(lines)}`, "_blank", "noopener,noreferrer");
}

export function openWhatsAppRenewal(params: {
  businessName: string;
  ownerEmail: string;
  plan: string;
  status: string;
  remainingDays: number | null;
}) {
  const remaining = params.remainingDays == null
    ? "belum diketahui"
    : params.remainingDays <= 0
      ? "sudah berakhir"
      : params.remainingDays + " hari lagi";
  const message = [
    "*Permohonan Perpanjangan / Aktivasi JalurStok*",
    "Nama usaha: " + params.businessName,
    "Email pemilik: " + params.ownerEmail,
    "Paket saat ini: " + params.plan,
    "Status langganan: " + params.status,
    "Sisa masa aktif: " + remaining,
    "",
    "Mohon informasi pembayaran dan bantuan aktivasi/perpanjangan."
  ].join("\n");
  window.open("https://wa.me/6285777792792?text=" + encodeURIComponent(message), "_blank", "noopener,noreferrer");
}
