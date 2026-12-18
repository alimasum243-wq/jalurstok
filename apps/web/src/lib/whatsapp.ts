import { labelPayment } from "./labels";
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
