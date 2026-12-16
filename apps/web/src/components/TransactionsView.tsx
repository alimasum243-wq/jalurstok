import { useEffect, useMemo, useState } from "react";
import { apiFetch } from "../lib/api";
import { openWhatsAppReceipt } from "../lib/whatsapp";

interface TxItem { id: string; product_id: string; qty: number; selling_price: number; subtotal: number; product?: { name: string; sku: string } | null; }
interface Tx { id: string; invoice_number: string; total_amount: number; payment_method: string; customer_name?: string | null; customer_phone?: string | null; created_at: string; location?: { name: string } | null; cashier?: { name: string } | null; transaction_items: TxItem[]; }
const money = (v: number) => "Rp" + Number(v || 0).toLocaleString("id-ID");
export default function TransactionsView({ businessName }: { businessName: string }) {
  const [rows, setRows] = useState<Tx[]>([]);
  const [error, setError] = useState("");
  const load = async () => { const r = await apiFetch<{ data: Tx[]; message?: string }>("/api/transactions"); if (r.ok) { setRows(r.data.data ?? []); setError(""); } else setError(r.data.message ?? "Gagal memuat transaksi."); };
  useEffect(() => { void load(); }, []);
  const todayTotal = useMemo(() => { const today = new Date().toDateString(); return rows.filter((r) => new Date(r.created_at).toDateString() === today).reduce((s, r) => s + Number(r.total_amount), 0); }, [rows]);
  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white p-4">
      <div><p className="text-sm text-slate-500">Omzet hari ini</p><p className="text-2xl font-bold text-slate-900">{money(todayTotal)}</p></div>
      <button onClick={() => void load()} className="rounded-lg border px-3 py-2 text-sm">Muat ulang</button>
    </div>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    <div className="space-y-3">{rows.map((tx) => <article key={tx.id} className="rounded-xl border bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-semibold">{tx.invoice_number}</p><p className="text-xs text-slate-500">{new Date(tx.created_at).toLocaleString("id-ID")} · {tx.location?.name ?? "Lokasi"} · {tx.cashier?.name ?? "Kasir"}</p></div><strong>{money(Number(tx.total_amount))}</strong></div>
      <div className="my-3 space-y-1 border-y py-2 text-sm">{tx.transaction_items.map((item) => <div key={item.id} className="flex justify-between gap-3"><span>{item.product?.name ?? item.product_id} ({item.product?.sku ?? "-"}) × {item.qty}</span><span>{money(Number(item.subtotal))}</span></div>)}</div>
      <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-slate-500">{tx.payment_method}{tx.customer_name ? " · " + tx.customer_name : ""}</span><button onClick={() => openWhatsAppReceipt({ phone: tx.customer_phone, invoice: tx.invoice_number, businessName, items: tx.transaction_items.map((i) => ({ name: i.product?.name ?? i.product_id, qty: i.qty, price: Number(i.selling_price) })), total: Number(tx.total_amount), payment: tx.payment_method })} className="rounded-lg border border-emerald-200 px-3 py-1.5 text-xs font-semibold text-emerald-700">Kirim Ulang Nota WA</button></div>
    </article>)}{rows.length === 0 && !error && <p className="rounded-xl border bg-white p-6 text-center text-sm text-slate-500">Belum ada transaksi.</p>}</div>
  </section>;
}
