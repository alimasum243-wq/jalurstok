import { useState, type Dispatch, type SetStateAction } from "react";
import type { AuditLog } from "./types";
import { formatDate } from "./types";

type Props = { auditLoading:boolean; loadAuditLogs:(offset?:number,action?:string)=>Promise<void>; auditOffset:number; auditAction:string; setAuditAction:Dispatch<SetStateAction<string>>; auditRows:AuditLog[]; auditTotal:number };
const actionLabels:Record<string,string> = {
  CREATE_TENANT:"Membuat usaha",UPDATE_TENANT:"Mengubah usaha",DELETE_TENANT:"Menghapus usaha",
  UPDATE_SUBSCRIPTION:"Mengubah langganan",SUSPEND_TENANT:"Menangguhkan usaha",UNSUSPEND_TENANT:"Mengaktifkan usaha",
  UPDATE_PLAN:"Mengubah paket",CREATE_INVOICE:"Membuat tagihan",UPDATE_INVOICE:"Mengubah tagihan",
  UPDATE_SETTINGS:"Mengubah pengaturan platform",CREATE_ANNOUNCEMENT:"Membuat pengumuman",
  UPDATE_ANNOUNCEMENT:"Mengubah pengumuman",DELETE_ANNOUNCEMENT:"Menghapus pengumuman",
  LOGIN:"Masuk",LOGOUT:"Keluar",VIEW:"Melihat data",READ:"Membaca data",ACCESS:"Mengakses data"
};
const humanAction=(action:string)=>actionLabels[action.toUpperCase()]??action.toLowerCase().replace(/_/g," ").replace(/\b\w/g,char=>char.toUpperCase());
const isAccessAction=(action:string)=>/(^|_)(VIEW|READ|ACCESS)(_|$)/i.test(action);
const dateTime=(value:string)=>new Intl.DateTimeFormat("id-ID",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Jakarta"}).format(new Date(value));
export default function AdminAuditSection({auditLoading,loadAuditLogs,auditOffset,auditAction,setAuditAction,auditRows,auditTotal}:Props){
 const [showAccess,setShowAccess]=useState(false);
 const actionOptions=Array.from(new Set(auditRows.map(row=>row.action))).sort();
 const visibleRows=auditRows.filter(row=>showAccess||!isAccessAction(row.action));
 return <section className="space-y-4">
  <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-wide text-js-teal-ink">Jejak aktivitas platform</p><h2 className="text-xl font-bold text-js-navy">Riwayat Aktivitas</h2><p className="text-sm text-slate-600">Catatan perubahan administrator. Akses lihat disembunyikan secara default.</p></div><button type="button" disabled={auditLoading} onClick={()=>void loadAuditLogs(auditOffset)} className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold">Muat ulang</button></div>
  <form className="flex flex-col gap-2 rounded-2xl border border-slate-200/80 bg-white p-3 shadow-[var(--shadow-js-card)] sm:flex-row sm:items-end" onSubmit={event=>{event.preventDefault();void loadAuditLogs(0,auditAction);}}>
   <label className="min-w-0 flex-1 space-y-1 text-xs font-semibold text-slate-600">Jenis aktivitas<select value={auditAction} onChange={event=>setAuditAction(event.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base sm:text-sm"><option value="">Semua aktivitas</option>{actionOptions.map(action=><option key={action} value={action}>{humanAction(action)}</option>)}</select></label>
   <button disabled={auditLoading} className="min-h-11 rounded-xl bg-js-navy px-5 text-sm font-bold text-white">Terapkan</button>
   <label className="flex min-h-11 items-center gap-2 px-2 text-sm font-semibold text-slate-700"><input type="checkbox" checked={showAccess} onChange={event=>setShowAccess(event.target.checked)} className="h-4 w-4 accent-js-teal-ink"/>Tampilkan akses lihat</label>
  </form>
  {auditLoading?<p role="status" className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-500">Memuat audit log...</p>:<div className="space-y-2">{visibleRows.map(row=>{
    const metadata=row.metadata??{};
    const actor=String(metadata.admin_name??metadata.actor_name??metadata.admin_email??metadata.actor_email??"");
    return <article key={row.id} className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><strong className="min-w-0 break-words text-sm text-js-navy">{humanAction(row.action)}</strong><time className="shrink-0 text-xs text-slate-500">{dateTime(row.created_at)}</time></div>
      {actor&&<p className="text-xs text-slate-600">Administrator: <strong>{actor}</strong></p>}
      <p className="text-xs text-slate-500">Usaha terkait: {row.target_tenant_id??"—"}</p>
      {Object.keys(metadata).length>0&&<details className="rounded-lg bg-slate-50 px-3 py-2"><summary className="cursor-pointer text-xs font-semibold text-slate-700">Detail</summary><pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words text-xs text-slate-600">{JSON.stringify(metadata,null,2)}</pre></details>}
    </article>;
  })}{visibleRows.length===0&&<p className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">Tidak ada perubahan administrator untuk filter ini.</p>}</div>}
  <div className="flex items-center justify-between gap-3"><span className="text-xs text-slate-500">{auditTotal.toLocaleString("id-ID")} catatan · halaman {Math.floor(auditOffset/25)+1}</span><div className="flex gap-2"><button type="button" disabled={auditLoading||auditOffset===0} onClick={()=>void loadAuditLogs(Math.max(0,auditOffset-25))} className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold disabled:opacity-40">Sebelumnya</button><button type="button" disabled={auditLoading||auditOffset+25>=auditTotal} onClick={()=>void loadAuditLogs(auditOffset+25)} className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold disabled:opacity-40">Berikutnya</button></div></div>
 </section>;
}
