export function openWhatsAppRenewal(params: {
  businessName: string;
  ownerEmail: string;
  plan: string;
  status: string;
  remainingDays: number | null;
  supportWhatsapp?: string | null;
  billingCycle?: "MONTHLY" | "YEARLY";
  amount?: number;
  paymentMethod?: string;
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
    ...(params.billingCycle ? ["Siklus pembayaran: " + (params.billingCycle === "YEARLY" ? "Tahunan" : "Bulanan")] : []),
    ...(params.amount != null ? ["Nominal: Rp" + params.amount.toLocaleString("id-ID")] : []),
    ...(params.paymentMethod ? ["Metode pembayaran: " + params.paymentMethod] : []),
    "",
    "Mohon informasi pembayaran dan bantuan aktivasi/perpanjangan."
  ].join("\n");
  const url = buildWhatsAppContactUrl(params.supportWhatsapp ?? "6285777792792", message);
  if (url) window.open(url, "_blank", "noopener,noreferrer");
}

export function normalizeIndonesiaWhatsApp(phone?: string | null): string | null {
  if (typeof phone !== "string") return null;
  let digits = phone.replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("0")) digits = "62" + digits.slice(1);
  else if (digits.startsWith("8")) digits = "62" + digits;
  return digits.length >= 9 && digits.length <= 15 ? digits : null;
}

export function buildWhatsAppContactUrl(phone?: string | null, message?: string): string | null {
  const digits = normalizeIndonesiaWhatsApp(phone);
  if (!digits) return null;
  const text = message?.trim();
  return "https://wa.me/" + digits + (text ? "?text=" + encodeURIComponent(text) : "");
}
