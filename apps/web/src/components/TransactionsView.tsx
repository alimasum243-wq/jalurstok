import { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
import { openWhatsAppReceipt } from "../lib/whatsapp";
import { labelPayment } from "../lib/labels";

interface TxItem { id: string; product_id: string; qty: number; selling_price: number; subtotal: number; product?: { name: string; sku: string } | null; }
interface TxLocation { id:string; name:string; }
interface Tx { id: string; invoice_number: string; total_amount: number; payment_method: string; customer_name?: string | null; customer_phone?: string | null; created_at: string; location?: { name: string } | null; cashier?: { name: string } | null; transaction_items: TxItem[]; }
const money = (v: number) => "Rp" + Number(v || 0).toLocaleString("id-ID");
export default function TransactionsView({ businessName, role = "CASHIER" }: { businessName: string; role?: string }) {
  const [rows, setRows] = useState<Tx[]>([]);
  const [dailyTotal, setDailyTotal] = useState(0);
  const [dailyCount,setDailyCount]=useState(0);
  const [error, setError] = useState("");
  const [query,setQuery]=useState("");
  const [paymentFilter,setPaymentFilter]=useState("ALL");
  const [phoneDrafts,setPhoneDrafts]=useState<Record<string,string>>({});
  const [locations,setLocations]=useState<TxLocation[]>([]);
  const [locationFilter,setLocationFilter]=useState("ALL");
  const load = async () => { try { const [r, summary] = await Promise.all([apiFetch<{ data: Tx[]; message?: string }>("/api/transactions"), apiFetch<{ data: { total: number; count: number }; message?: string }>("/api/transactions/summary")]); if (r.ok) { setRows(r.data.data ?? []); setError(""); } else setError(r.data.message ?? "Gagal memuat transaksi."); if (summary.ok) { setDailyTotal(summary.data.data.total ?? 0); setDailyCount(summary.data.data.count ?? 0); } else if (r.ok) setError(summary.data.message ?? "Gagal memuat ringkasan omzet."); } catch { setError("Koneksi gagal. Riwayat transaksi belum dapat dimuat."); } };
  useEffect(() => { void load(); if(role==="OWNER"||role==="WAREHOUSE_ADMIN") apiFetch<{data:TxLocation[]}>("/api/locations").then(r=>{if(r.ok)setLocations(r.data.data??[]);}).catch(()=>undefined); }, [role]);
  const filteredRows=rows.filter((tx)=>[tx.invoice_number,tx.customer_name??"",tx.cashier?.name??""].some((v)=>v.toLocaleLowerCase("id-ID").includes(query.toLocaleLowerCase("id-ID")))&&(paymentFilter==="ALL"||tx.payment_method===paymentFilter)&&(locationFilter==="ALL"||tx.location?.name===locations.find(l=>l.id===locationFilter)?.name));
  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white p-4">
      <div><p className="text-sm text-slate-500">Omzet hari ini</p><p className="text-2xl font-bold tabular-nums text-slate-900">{money(dailyTotal)}</p></div>
      <div className="flex items-center gap-3"><div><p className="text-xs text-slate-500">Jumlah transaksi</p><p className="text-xl font-bold">{dailyCount}</p></div><button onClick={() => void load()} className="rounded-lg border px-3 py-2 text-sm">Muat Ulang</button></div>
    </div>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    <div className="grid gap-2 rounded-xl border bg-white p-3 sm:grid-cols-2 lg:grid-cols-3"><label className="block space-y-1"><span className="text-xs font-semibold text-slate-600">Cari invoice, pembeli, atau kasir</span><input value={query} onChange={e=>setQuery(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm"/></label><label className="block space-y-1"><span className="text-xs font-semibold text-slate-600">Metode pembayaran</span><select value={paymentFilter} onChange={e=>setPaymentFilter(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm"><option value="ALL">Semua metode</option><option value="CASH">Tunai</option><option value="TRANSFER">Transfer Bank</option><option value="QRIS">QRIS</option></select></label></div>
    <div className="space-y-3">{filteredRows.map((tx) => <article key={tx.id} className="rounded-xl border bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-semibold">{tx.invoice_number}</p><p className="text-xs text-slate-500">{new Date(tx.created_at).toLocaleString("id-ID")} · {tx.location?.name ?? "Lokasi"} · {tx.cashier?.name ?? "Kasir"}</p></div><strong className="tabular-nums">{money(Number(tx.total_amount))}</strong></div>
      <div className="my-3 space-y-1 border-y py-2 text-sm">{tx.transaction_items.map((item) => <div key={item.id} className="flex justify-between gap-3"><span>{item.product?.name ?? item.product_id} ({item.product?.sku ?? "-"}) × {item.qty}</span><span className="tabular-nums">{money(Number(item.subtotal))}</span></div>)}</div>
      <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-slate-500">{labelPayment(tx.payment_method)}{tx.customer_name ? " · " + tx.customer_name : ""}</span>{tx.customer_phone||phoneDrafts[tx.id]?<button onClick={() => openWhatsAppReceipt({ phone: tx.customer_phone||phoneDrafts[tx.id], invoice: tx.invoice_number, businessName, items: tx.transaction_items.map((i) => ({ name: i.product?.name ?? i.product_id, qty: i.qty, price: Number(i.selling_price) })), total: Number(tx.total_amount), payment: tx.payment_method })} className="rounded-lg border border-emerald-200 px-3 py-1.5 text-xs font-semibold text-emerald-700">Kirim Ulang Nota WA</button>:<div className="flex gap-2"><input aria-label="Nomor WhatsApp tujuan" placeholder="Nomor WhatsApp tujuan" value={phoneDrafts[tx.id]??""} onChange={e=>setPhoneDrafts(v=>({...v,[tx.id]:e.target.value}))} className="w-36 rounded-lg border px-2 py-1 text-xs"/><button disabled={!(phoneDrafts[tx.id]??"").trim()} onClick={()=>openWhatsAppReceipt({ phone:phoneDrafts[tx.id], invoice: tx.invoice_number, businessName, items: tx.transaction_items.map((i) => ({ name: i.product?.name ?? i.product_id, qty: i.qty, price: Number(i.selling_price) })), total: Number(tx.total_amount), payment: tx.payment_method })} className="rounded-lg border border-emerald-200 px-3 py-1.5 text-xs font-semibold text-emerald-700 disabled:opacity-50">Kirim Nota WA</button></div>}</div>
    </article>)}{filteredRows.length === 0 && !error && <p className="rounded-xl border bg-white p-6 text-center text-sm text-slate-500">Belum ada transaksi.</p>}</div>
  </section>;
}
