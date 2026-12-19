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

export function normalizeIndonesiaWhatsApp(phone?: string | null): string | null {
  if (typeof phone !== "string") return null;
  let digits = phone.replace(/\\D/g, "");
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
