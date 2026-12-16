import { labelPayment } from "./labels";
export function openWhatsAppReceipt(params: {
  phone?: string | null;
  invoice: string;
  businessName: string;
  items: { name: string; qty: number; price: number }[];
  total: number;
  payment: string;
  pendingSync?: boolean;
}) {
  const lines = [
    `*NOTA ${params.businessName.toUpperCase()}*`,
    `No: ${params.invoice}`,
    `Bayar: ${labelPayment(params.payment)}`,
    params.pendingSync ? "*Status: MENUNGGU SINKRONISASI*" : "*Status: LUNAS*",
    "----------------",
    ...params.items.map((i) => `${i.name} (${i.qty}x) = Rp${(i.qty * i.price).toLocaleString("id-ID")}`),
    "----------------",
    `*TOTAL: Rp${params.total.toLocaleString("id-ID")}*`
  ].join("\n");
  const clean = (params.phone || "").replace(/\D/g, "").replace(/^0/, "62");
  window.open(`https://wa.me/${clean}?text=${encodeURIComponent(lines)}`, "_blank", "noopener,noreferrer");
}
