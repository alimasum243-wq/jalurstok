import { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
import { labelPayment } from "../lib/labels";
import { exportCsv } from "../lib/csv";


interface TxItem { id: string; product_id: string; qty: number; selling_price: number; subtotal: number; product?: { name: string; sku: string } | null; }
interface ReturnItem { transaction_item_id: string; qty: number; refund_subtotal: number; }
interface CustomerReturn { id: string; reason: string; settlement_type: "CASH_REFUND" | "NON_CASH_REFUND" | "EXCHANGE"; total_refund: number; created_at: string; customer_return_items: ReturnItem[]; }
interface TxLocation { id:string; name:string; }
interface Tx { id: string; verification_token?: string | null; invoice_number: string; total_amount: number; cash_received?: number | null; change_amount?: number | null; payment_method: string; customer_name?: string | null; customer_phone?: string | null; created_at: string; voided_at?: string | null; void_reason?: string | null; voided_by?: string | null; location?: { id?: string; name: string } | null; cashier?: { name: string } | null; transaction_items: TxItem[]; customer_returns?: CustomerReturn[]; }
const money = (v: number) => "Rp" + Number(v || 0).toLocaleString("id-ID");
export default function TransactionsView({ businessName, businessLogoUrl = null, businessPhone = null, businessAddress = null, subscriptionStatus = "", role = "CASHIER" }: { businessName: string; businessLogoUrl?: string | null; businessPhone?: string | null; businessAddress?: string | null; subscriptionStatus?: string; role?: string }) {
  const [rows, setRows] = useState<Tx[]>([]);
  const [dailyTotal, setDailyTotal] = useState(0);
  const [dailyCount,setDailyCount]=useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [query,setQuery]=useState("");
  const [paymentFilter,setPaymentFilter]=useState("ALL");
  const [locations,setLocations]=useState<TxLocation[]>([]);
  const [locationFilter,setLocationFilter]=useState("ALL");
  const [voidingId,setVoidingId]=useState<string|null>(null);
  const [voidReason,setVoidReason]=useState("");
  const [voidBusy,setVoidBusy]=useState(false);
  const [actionMessage,setActionMessage]=useState("");
  const [returningId,setReturningId]=useState<string|null>(null);
  const [returnReason,setReturnReason]=useState("");
  const [returnLocationId,setReturnLocationId]=useState("");
  const [returnSettlement,setReturnSettlement]=useState<"CASH_REFUND"|"NON_CASH_REFUND"|"EXCHANGE">("CASH_REFUND");
  const [refundMethod,setRefundMethod]=useState<"TRANSFER"|"QRIS">("TRANSFER");
  const [returnQty,setReturnQty]=useState<Record<string,number>>({});
  const [returnBusy,setReturnBusy]=useState(false);
  const load = async () => { setLoading(true); try { const [r, summary] = await Promise.all([apiFetch<{ data: Tx[]; message?: string }>("/api/transactions"), apiFetch<{ data: { total: number; count: number }; message?: string }>("/api/transactions/summary")]); if (r.ok) { setRows(r.data.data ?? []); setError(""); } else setError(r.data.message ?? "Gagal memuat transaksi."); if (summary.ok) { setDailyTotal(summary.data.data.total ?? 0); setDailyCount(summary.data.data.count ?? 0); } else if (r.ok) setError(summary.data.message ?? "Gagal memuat ringkasan omzet."); } catch { setError("Koneksi gagal. Riwayat transaksi belum dapat dimuat."); } finally { setLoading(false); } };
  useEffect(() => { void load(); apiFetch<{data:TxLocation[]}>("/api/locations").then(r=>{if(r.ok)setLocations(r.data.data??[]);}).catch(()=>undefined); }, [role]);
  const remainingQty = (tx: Tx, item: TxItem) => {
    const returned = (tx.customer_returns ?? []).flatMap(r => r.customer_return_items ?? []).filter(r => r.transaction_item_id === item.id).reduce((sum, r) => sum + Number(r.qty), 0);
    return Math.max(0, Number(item.qty) - returned);
  };
  async function submitReturn(tx: Tx) {
    if (!returnReason.trim() || returnBusy) return;
    const items = tx.transaction_items.map(item => ({ transaction_item_id: item.id, qty: Number(returnQty[item.id] ?? 0) })).filter(item => item.qty > 0);
    if (!items.length || !returnLocationId) { setActionMessage("Pilih barang yang diretur dan lokasi penerimaan."); return; }
    setReturnBusy(true); setActionMessage("");
    try {
      const result = await apiFetch<{message?:string}>("/api/transactions/" + tx.id + "/returns", { method: "POST", body: JSON.stringify({ return_location_id: returnLocationId, reason: returnReason.trim(), settlement_type: returnSettlement, refund_payment_method: returnSettlement === "CASH_REFUND" ? "CASH" : returnSettlement === "NON_CASH_REFUND" ? refundMethod : null, items }) });
      if (!result.ok) throw new Error(result.data.message || "Retur gagal disimpan.");
      setReturningId(null); setReturnReason(""); setReturnQty({}); setReturnLocationId(""); setActionMessage("Retur pembeli berhasil dicatat."); await load();
    } catch (error) { setActionMessage(error instanceof Error ? error.message : "Retur gagal disimpan."); }
    finally { setReturnBusy(false); }
  }
  async function voidTransaction(id:string) {
    if (!voidReason.trim() || voidBusy) return;
    setVoidBusy(true); setActionMessage("");
    try {
      const result = await apiFetch<{message?:string}>(`/api/transactions/${id}/void`, { method: "POST", body: JSON.stringify({ reason: voidReason.trim() }) });
      if (!result.ok) throw new Error(result.data.message || "Pembatalan transaksi gagal.");
      setRows(current => current.map(row => row.id === id ? { ...row, voided_at: new Date().toISOString(), void_reason: voidReason.trim() } : row));
      setVoidingId(null); setVoidReason(""); setActionMessage("Transaksi dibatalkan dan stok dikembalikan.");
      await load();
    } catch (error) { setActionMessage(error instanceof Error ? error.message : "Pembatalan transaksi gagal."); }
    finally { setVoidBusy(false); }
  }
  if (loading && !rows.length) return <section className="animate-pulse space-y-4" aria-label="Memuat transaksi"><div className="h-9 w-56 rounded-xl bg-slate-200"/><div className="h-28 rounded-2xl bg-slate-200"/><div className="h-20 rounded-2xl bg-slate-100"/><div className="h-32 rounded-2xl bg-slate-100"/></section>;
  const filteredRows=rows.filter((tx)=>[tx.invoice_number,tx.customer_name??"",tx.cashier?.name??""].some((v)=>v.toLocaleLowerCase("id-ID").includes(query.toLocaleLowerCase("id-ID")))&&(paymentFilter==="ALL"||(paymentFilter==="NON_CASH"?tx.payment_method==="TRANSFER"||tx.payment_method==="QRIS":tx.payment_method==="CASH"))&&(locationFilter==="ALL"||(tx.location?.id?tx.location.id===locationFilter:tx.location?.name===locations.find(l=>l.id===locationFilter)?.name)));
  return <section className="space-y-4">
    <header className="space-y-1"><p className="text-xs font-semibold uppercase tracking-wide text-[#0D9488]">Aktivitas penjualan</p><h1 className="text-2xl font-bold text-slate-950">Laporan Transaksi</h1><p className="text-sm text-slate-600">Telusuri nota, metode pembayaran, dan lokasi transaksi.</p></header><button type="button" onClick={()=>exportCsv("jalurstok-transaksi",["Invoice","Tanggal","Lokasi","Kasir","Pembeli","Metode","Total Rp","Status","Alasan pembatalan"],filteredRows.map(tx=>[tx.invoice_number,new Date(tx.created_at).toLocaleString("id-ID"),tx.location?.name??"",tx.cashier?.name??"",tx.customer_name??"",labelPayment(tx.payment_method),Number(tx.total_amount),tx.voided_at?"DIBATALKAN":"AKTIF",tx.void_reason??""]))} className="min-h-11 rounded-xl border border-[#102b5c] px-4 text-sm font-semibold text-[#102b5c]">Ekspor CSV ({filteredRows.length})</button>
    <div className="flex flex-wrap items-center justify-between gap-3 overflow-hidden rounded-2xl border border-slate-200 bg-gradient-to-r from-[#102b5c] to-[#1a3f7a] p-4 text-white shadow-sm sm:p-5">
      <div><p className="text-sm font-medium text-blue-100">Omzet Hari Ini</p><p className="text-2xl font-bold tabular-nums text-white">{money(dailyTotal)}</p></div>
      <div className="flex items-center gap-3"><div><p className="text-xs text-blue-100">Jumlah transaksi</p><p className="text-xl font-bold text-white">{dailyCount}</p></div><button type="button" onClick={() => void load()} className="min-h-11 rounded-xl border border-white/30 px-3 py-2 text-sm font-semibold text-white hover:bg-white/10">Muat Ulang</button></div>
    </div>
    {actionMessage&&<p role="status" className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700">{actionMessage}</p>}{error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    <div className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-3"><label className="block space-y-1"><span className="text-xs font-semibold text-slate-600">Cari invoice, pembeli, atau kasir</span><input value={query} onChange={e=>setQuery(e.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"/></label><label className="block space-y-1"><span className="text-xs font-semibold text-slate-600">Metode pembayaran</span><select value={paymentFilter} onChange={e=>setPaymentFilter(e.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"><option value="ALL">Semua metode</option><option value="CASH">Tunai</option><option value="NON_CASH">Non-Tunai</option></select></label>{(role==="OWNER"||role==="WAREHOUSE_ADMIN")&&<label className="block space-y-1"><span className="text-xs font-semibold text-slate-600">Lokasi</span><select value={locationFilter} onChange={e=>setLocationFilter(e.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"><option value="ALL">Semua lokasi</option>{locations.map(location=><option key={location.id} value={location.id}>{location.name}</option>)}</select></label>}</div>
    <div className="space-y-3">{filteredRows.map((tx) => <article key={tx.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-semibold">{tx.invoice_number}</p><p className="text-xs text-slate-500">{new Date(tx.created_at).toLocaleString("id-ID")} · {tx.location?.name ?? "Lokasi"} · {tx.cashier?.name ?? "Kasir"}</p></div><div className="flex flex-col items-end gap-1"><strong className="tabular-nums">{money(Number(tx.total_amount))}</strong>{tx.voided_at&&<span className="rounded-full bg-rose-100 px-2.5 py-1 text-xs font-bold text-rose-800">DIBATALKAN</span>}</div></div>
      <div className="my-3 space-y-1 border-y py-2 text-sm">{tx.transaction_items.map((item) => <div key={item.id} className="flex justify-between gap-3"><span>{item.product?.name ?? item.product_id} ({item.product?.sku ?? "-"}) × {item.qty}</span><span className="tabular-nums">{money(Number(item.subtotal))}</span></div>)}</div>
      <div className="flex flex-wrap items-center justify-between gap-2"><span className="inline-flex rounded-full bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-800">{labelPayment(tx.payment_method)}{tx.customer_name ? " · " + tx.customer_name : ""}</span><div className="flex flex-wrap gap-2"><button type="button" onClick={async()=>{const {generateReceiptPdf,downloadReceiptPdf}=await import("../lib/receipt");const file=await generateReceiptPdf({businessName,businessLogoUrl,businessPhone,businessAddress,verificationToken:tx.verification_token,invoice:tx.invoice_number,createdAt:tx.created_at,customerName:tx.customer_name,items:tx.transaction_items.map(i=>({name:i.product?.name??i.product_id,qty:Number(i.qty),price:Number(i.selling_price)})),total:Number(tx.total_amount),payment:tx.payment_method,status:tx.voided_at?"DIBATALKAN":"LUNAS",isTrial:subscriptionStatus==="TRIALING"});downloadReceiptPdf(file);}} className="rounded-lg border border-[#102b5c] px-3 py-1.5 text-xs font-semibold text-[#102b5c]">Unduh PDF</button><button type="button" onClick={async()=>{const popup=window.open("","_blank","width=420,height=720");if(!popup)return;const {printReceipt}=await import("../lib/receipt");await printReceipt({businessName,businessLogoUrl,businessPhone,businessAddress,verificationToken:tx.verification_token,invoice:tx.invoice_number,createdAt:tx.created_at,customerName:tx.customer_name,items:tx.transaction_items.map(i=>({name:i.product?.name??i.product_id,qty:Number(i.qty),price:Number(i.selling_price)})),total:Number(tx.total_amount),payment:tx.payment_method,status:tx.voided_at?"DIBATALKAN":"LUNAS",isTrial:subscriptionStatus==="TRIALING"},popup);}} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700">Cetak Struk</button><button type="button" onClick={async()=>{const {generateReceiptPdf,shareReceiptPdf}=await import("../lib/receipt");const file=await generateReceiptPdf({businessName,businessLogoUrl,businessPhone,businessAddress,verificationToken:tx.verification_token,invoice:tx.invoice_number,createdAt:tx.created_at,customerName:tx.customer_name,items:tx.transaction_items.map(i=>({name:i.product?.name??i.product_id,qty:Number(i.qty),price:Number(i.selling_price)})),total:Number(tx.total_amount),payment:tx.payment_method,status:tx.voided_at?"DIBATALKAN":"LUNAS",isTrial:subscriptionStatus==="TRIALING"});await shareReceiptPdf(file,()=>setActionMessage("PDF nota berhasil diunduh. Lampirkan file PDF tersebut ke WhatsApp pembeli."),"Halo, terlampir nota resmi dari "+businessName+". Terima kasih.");}} className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white">Bagikan PDF ke WA</button></div></div>
      {tx.voided_at&&<p className="mt-2 rounded-xl bg-rose-50 p-2 text-xs text-rose-800">Dibatalkan pada {new Date(tx.voided_at).toLocaleString("id-ID")}. Alasan: {tx.void_reason||"—"}</p>}
      {role==="OWNER"&&!tx.voided_at&&<div className="mt-3 border-t border-slate-100 pt-3">{voidingId===tx.id?<div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 p-3"><label className="block space-y-1 text-xs font-semibold text-rose-900">Alasan pembatalan wajib diisi<textarea required minLength={1} maxLength={500} value={voidReason} onChange={e=>setVoidReason(e.target.value)} className="min-h-20 w-full rounded-xl border border-rose-200 bg-white p-3 text-sm text-slate-900" placeholder="Contoh: transaksi salah input dan barang dikembalikan."/></label><div className="flex flex-wrap gap-2"><button type="button" disabled={voidBusy||!voidReason.trim()} onClick={()=>void voidTransaction(tx.id)} className="min-h-11 rounded-xl bg-rose-700 px-4 text-sm font-semibold text-white disabled:opacity-50">{voidBusy?"Memproses...":"Konfirmasi Pembatalan"}</button><button type="button" disabled={voidBusy} onClick={()=>{setVoidingId(null);setVoidReason("");}} className="min-h-11 rounded-xl border bg-white px-4 text-sm font-semibold">Kembali</button></div></div>:<button type="button" onClick={()=>{setVoidingId(tx.id);setVoidReason("");setActionMessage("");}} className="min-h-11 rounded-xl border border-rose-300 px-4 text-sm font-semibold text-rose-700">Batalkan Transaksi</button>}</div>}
    </article>)}{filteredRows.length === 0 && !error && <p className="rounded-xl border bg-white p-6 text-center text-sm text-slate-500">Belum ada transaksi.</p>}</div>
  </section>;
}
