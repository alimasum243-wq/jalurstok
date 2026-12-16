import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../lib/api";

type Summary = { revenue:number; cogs:number; gross_profit:number; transaction_count:number; operating_expenses:number|null; net_profit:number|null; net_profit_available:boolean };
const money=(value:number|null|undefined)=>value==null?"—":"Rp"+Number(value).toLocaleString("id-ID");
export default function OwnerDashboard({onNavigate}:{onNavigate:(tab:"WOPS"|"TX"|"TEAM")=>void}) {
 const today=new Date();const localDate=new Date(today.getTime()-today.getTimezoneOffset()*60000).toISOString().slice(0,10);
 const [from,setFrom]=useState(localDate);const [to,setTo]=useState(localDate);const [summary,setSummary]=useState<Summary|null>(null);const [error,setError]=useState("");const [loading,setLoading]=useState(false);
 const load=useCallback(async()=>{setLoading(true);setError("");try{const start=new Date(from+"T00:00:00+07:00").toISOString();const end=new Date(to+"T23:59:59.999+07:00").toISOString();const r=await apiFetch<{data:Summary;message?:string}>(`/api/operations/owner/summary?from=${encodeURIComponent(start)}&to=${encodeURIComponent(end)}`);if(!r.ok)throw new Error(r.data.message||"Ringkasan keuangan gagal dimuat.");setSummary(r.data.data);}catch(e){setError(e instanceof Error?e.message:"Gagal memuat dasbor.");}finally{setLoading(false);}},[from,to]);
 useEffect(()=>{void load();},[load]);
 return <section className="space-y-4">
  <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-blue-800">Ringkasan usaha</p><h1 className="text-2xl font-bold text-slate-950">Dasbor Laba Rugi</h1><p className="text-sm text-slate-600">Ringkasan penjualan dan HPP dari transaksi tercatat.</p></div><button onClick={()=>void load()} disabled={loading} className="rounded-lg border bg-white px-4 py-2 text-sm font-semibold disabled:opacity-50">{loading?"Memuat...":"Muat ulang"}</button></div>
  <div className="grid gap-2 rounded-xl border bg-white p-3 sm:grid-cols-2"><label className="space-y-1 text-xs font-semibold text-slate-600">Dari tanggal<input type="date" value={from} max={to} onChange={e=>setFrom(e.target.value)} className="block w-full rounded-lg border px-3 py-2 text-sm text-slate-900"/></label><label className="space-y-1 text-xs font-semibold text-slate-600">Sampai tanggal<input type="date" value={to} min={from} onChange={e=>setTo(e.target.value)} className="block w-full rounded-lg border px-3 py-2 text-sm text-slate-900"/></label></div>
  {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
   <article className="rounded-xl border bg-white p-4"><p className="text-sm text-slate-500">Omzet penjualan</p><p className="mt-2 text-xl font-bold text-slate-950">{money(summary?.revenue)}</p></article>
   <article className="rounded-xl border bg-white p-4"><p className="text-sm text-slate-500">Harga Pokok Penjualan</p><p className="mt-2 text-xl font-bold text-slate-950">{money(summary?.cogs)}</p></article>
   <article className="rounded-xl border bg-white p-4"><p className="text-sm text-slate-500">Laba kotor</p><p className="mt-2 text-xl font-bold text-emerald-700">{money(summary?.gross_profit)}</p></article>
   <article className="rounded-xl border bg-white p-4"><p className="text-sm text-slate-500">Jumlah transaksi</p><p className="mt-2 text-xl font-bold text-slate-950">{summary?.transaction_count??"—"}</p></article>
  </div>
  <div className="rounded-xl border border-amber-200 bg-amber-50 p-4"><h2 className="font-semibold text-amber-950">Laba bersih belum tersedia</h2><p className="mt-1 text-sm text-amber-900">Data beban operasional belum tercatat pada modul akuntansi yang tersedia. Angka laba kotor di atas bukan laba bersih dan tidak digunakan sebagai penggantinya.</p></div>
  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
   <button onClick={()=>onNavigate("WOPS")} className="rounded-xl border bg-white p-4 text-left hover:border-blue-300"><span className="text-sm font-semibold text-blue-800">01 · Semua Stok</span><h2 className="mt-1 text-lg font-bold">Gudang + Toko + Sales</h2><p className="mt-1 text-sm text-slate-600">Lihat total dan rincian stok setiap lokasi.</p></button>
   <button onClick={()=>onNavigate("TX")} className="rounded-xl border bg-white p-4 text-left hover:border-blue-300"><span className="text-sm font-semibold text-blue-800">02 · Laporan Penjualan</span><h2 className="mt-1 text-lg font-bold">Riwayat dan omzet</h2><p className="mt-1 text-sm text-slate-600">Telusuri transaksi dan metode pembayaran.</p></button>
   <button onClick={()=>onNavigate("TEAM")} className="rounded-xl border bg-white p-4 text-left hover:border-blue-300"><span className="text-sm font-semibold text-blue-800">03 · Kelola User</span><h2 className="mt-1 text-lg font-bold">Tim dan lokasi</h2><p className="mt-1 text-sm text-slate-600">Atur peran, akun, dan lokasi penugasan.</p></button>
  </div>
 </section>;
}
