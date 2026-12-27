import { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
import { SkeletonBlock } from "./ui";

const AUDIT_ACTION_LABELS: Record<string, string> = {
  EMPLOYEE_CREATED: "Karyawan ditambahkan", EMPLOYEE_UPDATED: "Data karyawan diperbarui", EMPLOYEE_DELETED: "Akun karyawan dihapus",
  BUSINESS_CONTACT_UPDATED: "Kontak usaha diperbarui", PRODUCT_CREATED: "Produk ditambahkan", PRODUCT_UPDATED: "Data produk diperbarui",
  LOCATION_UPDATED: "Lokasi diperbarui", LOCATION_DELETED: "Lokasi dihapus", LOCATION_SHIFT_LOCKED: "Lokasi dikunci sementara", LOCATION_SHIFT_UNLOCKED: "Kunci lokasi dibuka",
  CUSTOMER_RETURN_CREATED: "Retur pelanggan dicatat", CASH_RECONCILIATION_REVIEWED: "Tutup kasir diperiksa", CASH_RECONCILIATION_SUBMITTED: "Tutup kasir dicatat",
  TEAM_ACTIVITY_CREATED: "Aktivitas tim dibuat", TEAM_ACTIVITY_UPDATED: "Aktivitas tim diperbarui",
  EXPENSE_CREATED: "Pengeluaran dicatat", EXPENSE_UPDATED: "Pengeluaran diperbarui", EXPENSE_DELETED: "Pengeluaran dihapus",
  SALES_DEPOSIT_REVIEWED: "Setoran Sales diperiksa", SALES_DEPOSIT_SUBMITTED: "Setoran Sales dicatat", TRANSACTION_VOIDED: "Transaksi dibatalkan"
};

export function formatAuditAction(action: string): string {
  return AUDIT_ACTION_LABELS[action] ?? action.toLocaleLowerCase("id-ID").replace(/_/g, " ").replace(/\b\p{L}/gu, letter => letter.toLocaleUpperCase("id-ID"));
}

type AuditActor = { id: string; name: string; role: string };
type AuditRow = { id:string; action:string; entity_type:string; entity_id:string|null; summary:string; metadata:Record<string,unknown>; created_at:string; actor:AuditActor|null };
type AuditResponse = { data:AuditRow[]; actors?:AuditActor[]; has_more?:boolean; next_cursor?:string|null; message?:string };

export default function AuditLogsView({initialActionFilter="",onClearInitialActionFilter}:{initialActionFilter?:string;onClearInitialActionFilter?:()=>void}) {
  const [rows,setRows]=useState<AuditRow[]>([]);
  const [actors,setActors]=useState<AuditActor[]>([]);
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(true);
  const [loadingMore,setLoadingMore]=useState(false);
  const [actionFilter,setActionFilter]=useState(initialActionFilter);
  const [actorFilter,setActorFilter]=useState("");
  const [from,setFrom]=useState("");
  const [to,setTo]=useState("");
  const [hasMore,setHasMore]=useState(false);
  const [nextCursor,setNextCursor]=useState<string|null>(null);
  const visibleRows=rows;
  const hasFilters=!!(actionFilter||actorFilter||from||to);

  useEffect(()=>{
    let active=true;
    setLoading(true);
    setError("");
    setRows([]);
    setHasMore(false);
    setNextCursor(null);
    const params=new URLSearchParams({limit:"50"});
    if(actionFilter)params.set("action",actionFilter);
    if(actorFilter)params.set("actor_user_id",actorFilter);
    if(from)params.set("from",from);
    if(to)params.set("to",to);
    apiFetch<AuditResponse>("/api/operations/audit-logs?"+params.toString())
      .then(result=>{
        if(!active)return;
        if(!result.ok)throw new Error(result.data.message||"Riwayat audit gagal dimuat.");
        setRows(result.data.data??[]);
        setActors(result.data.actors??[]);
        setHasMore(!!result.data.has_more);
        setNextCursor(result.data.next_cursor??null);
      })
      .catch(e=>{if(active)setError(e instanceof Error?e.message:"Riwayat audit gagal dimuat.");})
      .finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[actionFilter,actorFilter,from,to]);

  async function loadMore(){
    if(!hasMore||!nextCursor||loadingMore)return;
    setLoadingMore(true);
    setError("");
    const params=new URLSearchParams({limit:"50",before:nextCursor});
    if(actionFilter)params.set("action",actionFilter);
    if(actorFilter)params.set("actor_user_id",actorFilter);
    if(from)params.set("from",from);
    if(to)params.set("to",to);
    try{
      const result=await apiFetch<AuditResponse>("/api/operations/audit-logs?"+params.toString());
      if(!result.ok)throw new Error(result.data.message||"Riwayat aktivitas berikutnya gagal dimuat.");
      setRows(current=>[...current,...(result.data.data??[])]);
      setActors(result.data.actors??actors);
      setHasMore(!!result.data.has_more);
      setNextCursor(result.data.next_cursor??null);
    }catch(e){
      setError(e instanceof Error?e.message:"Riwayat aktivitas berikutnya gagal dimuat.");
    }finally{
      setLoadingMore(false);
    }
  }

  function resetFilters(){
    setActionFilter("");
    setActorFilter("");
    setFrom("");
    setTo("");
    onClearInitialActionFilter?.();
  }

  return <section className="space-y-4">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-[#0D9488]">Kontrol pemilik</p>
        <h1 className="text-2xl font-bold text-[#102b5c]">Riwayat Aktivitas</h1>
        <p className="text-sm text-slate-600">Catatan aktivitas penting usaha. Gunakan filter untuk menelusuri riwayat.</p>
        {actionFilter&&<p className="mt-1 text-xs font-semibold text-amber-700">Filter aktif: {formatAuditAction(actionFilter)}</p>}
      </div>
      {actionFilter&&<button type="button" onClick={()=>{setActionFilter("");onClearInitialActionFilter?.();}} className="min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700">Tampilkan semua</button>}
    </header>

    <div className="hidden gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:grid lg:grid-cols-5">
      <label className="block space-y-1 text-xs font-semibold text-slate-600">
        <span>Jenis Aktivitas</span>
        <select value={actionFilter} onChange={e=>setActionFilter(e.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-normal text-slate-800">
          <option value="">Semua aktivitas</option>
          {Object.entries(AUDIT_ACTION_LABELS).map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label className="block space-y-1 text-xs font-semibold text-slate-600">
        <span>Pengguna</span>
        <select value={actorFilter} onChange={e=>setActorFilter(e.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-normal text-slate-800">
          <option value="">Semua pengguna</option>
          {actors.map(actor=><option key={actor.id} value={actor.id}>{actor.name} · {actor.role}</option>)}
        </select>
      </label>
      <label className="block space-y-1 text-xs font-semibold text-slate-600">
        <span>Tanggal Mulai</span>
        <input type="date" value={from} max={to||undefined} onChange={e=>setFrom(e.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm font-normal text-slate-800"/>
      </label>
      <label className="block space-y-1 text-xs font-semibold text-slate-600">
        <span>Tanggal Akhir</span>
        <input type="date" value={to} min={from||undefined} onChange={e=>setTo(e.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm font-normal text-slate-800"/>
      </label>
      <div className="flex items-end">
        <button type="button" disabled={!hasFilters} onClick={resetFilters} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm font-semibold text-slate-700 disabled:opacity-40">Reset</button>
      </div>
    </div>

    {loading&&<div className="animate-pulse space-y-3" aria-label="Memuat riwayat audit"><SkeletonBlock className="h-24 rounded-2xl"/><SkeletonBlock className="h-24 rounded-2xl"/><SkeletonBlock className="h-24 rounded-2xl"/></div>}
    {error&&<p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {!loading&&!error&&<div className="hidden overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm lg:block">
      <table className="w-full text-left text-sm">
        <thead className="bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-500">
          <tr><th className="px-4 py-3">Waktu</th><th className="px-4 py-3">Aktivitas</th><th className="px-4 py-3">Pengguna</th><th className="px-4 py-3">Aksi</th></tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {visibleRows.map(row=><tr key={row.id}>
            <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-500">{new Date(row.created_at).toLocaleString("id-ID",{timeZone:"Asia/Jakarta"})}</td>
            <td className="px-4 py-3 font-semibold text-slate-900">{row.summary}</td>
            <td className="px-4 py-3">{row.actor?.name??"Pengguna tidak tersedia"}<p className="text-xs text-slate-500">{row.actor?.role??"—"}</p></td>
            <td className="px-4 py-3 text-xs text-slate-500">{formatAuditAction(row.action)}</td>
          </tr>)}
        </tbody>
      </table>
    </div>}
    {!loading&&!error&&<div className="space-y-2 lg:hidden">
      {visibleRows.map(row=><article key={row.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="font-semibold text-slate-900">{row.summary}</p>
          <time className="text-xs text-slate-500">{new Date(row.created_at).toLocaleString("id-ID",{timeZone:"Asia/Jakarta"})}</time>
        </div>
        <p className="mt-1 text-xs text-slate-500">{row.actor?.name??"Pengguna tidak tersedia"} · {row.actor?.role??"—"} · {formatAuditAction(row.action)}</p>
      </article>)}
      {!visibleRows.length&&<p className="rounded-2xl border bg-white p-6 text-center text-sm text-slate-500">Belum ada aktivitas yang tercatat.</p>}
    </div>}
    {!loading&&!error&&hasMore&&<div className="flex justify-center"><button type="button" disabled={loadingMore} onClick={()=>void loadMore()} className="min-h-11 rounded-xl border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-700 disabled:opacity-50">{loadingMore?"Memuat...":"Muat lebih banyak"}</button></div>}
  </section>;
}
