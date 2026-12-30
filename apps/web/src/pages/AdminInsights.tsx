import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch } from "../lib/api";

interface ApiResponse<T> { success: boolean; data: T; message?: string; }
interface Analytics {
  total_omzet: number; total_cogs: number; total_gross_profit: number; total_expenses: number; total_operating_profit: number; transaction_count: number; active_selling_tenants: number; tenant_count: number;
  active_tenants: number; trial_tenants: number;
  by_tenant: Array<{ tenant_id: string; business_name: string; omzet: number; cogs: number; gross_profit: number; operating_expenses: number; operating_profit: number; transaction_count: number }>;
  note?: string;
}
interface Report {
  id: string; category: "SUGGESTION" | "ISSUE" | "UI_UX" | "OTHER"; title: string; description: string;
  status: "NEW" | "IN_PROGRESS" | "FIXED" | "CLOSED"; page_path: string | null; created_at: string;
  admin_notes: string | null; tenants?: { business_name?: string } | null;
  users?: { name?: string; email?: string; role?: string } | null;
}
const money = (value: number) => "Rp" + Number(value || 0).toLocaleString("id-ID");
const jakartaDate = (value: Date) => new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Jakarta",year:"numeric",month:"2-digit",day:"2-digit"}).format(value);
const date = (value: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
const categoryLabels: Record<string,string> = { SUGGESTION:"Saran Fitur", ISSUE:"Kendala / Masalah", UI_UX:"Masukan Tampilan", OTHER:"Lainnya" };
const statusLabels: Record<string,string> = { NEW:"Baru", IN_PROGRESS:"Diproses", FIXED:"Diperbaiki", CLOSED:"Ditutup" };
const statusStyles: Record<string,string> = { NEW:"bg-sky-50 text-sky-700", IN_PROGRESS:"bg-amber-50 text-amber-800", FIXED:"bg-emerald-50 text-emerald-700", CLOSED:"bg-slate-100 text-slate-600" };
const categoryStyles: Record<string,string> = { SUGGESTION:"bg-violet-50 text-violet-700", ISSUE:"bg-rose-50 text-rose-700", UI_UX:"bg-teal-50 text-teal-700", OTHER:"bg-slate-100 text-slate-700" };

export default function AdminInsights({ activeTab, onNewCount }: { activeTab: "analytics" | "feedback"; onNewCount: (count: number) => void }) {
  const [analytics,setAnalytics]=useState<Analytics|null>(null);
  const [reports,setReports]=useState<Report[]>([]);
  const [from,setFrom]=useState(()=>{const d=new Date();d.setDate(1);return d.toISOString().slice(0,10);});
  const [to,setTo]=useState(()=>new Date().toISOString().slice(0,10));
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const [categoryFilter,setCategoryFilter]=useState("ALL");
  const [statusFilter,setStatusFilter]=useState("ALL");
  const [notes,setNotes]=useState<Record<string,string>>({});
  const [saving,setSaving]=useState<string|null>(null);
  const [notice,setNotice]=useState("");

  const loadAnalytics=useCallback(async()=>{
    setLoading(true);setError("");
    try{
      const start=new Date(from+"T00:00:00+07:00").toISOString();
      const end=new Date(to+"T23:59:59.999+07:00").toISOString();
      const result=await apiFetch<ApiResponse<Analytics>>("/api/superadmin/analytics?from="+encodeURIComponent(start)+"&to="+encodeURIComponent(end));
      if(!result.ok)throw new Error(result.data.message||"Gagal memuat ringkasan laba usaha.");
      setAnalytics(result.data.data);
    }catch(cause){setError(cause instanceof Error?cause.message:"Gagal memuat ringkasan laba usaha.");}
    finally{setLoading(false);}
  },[from,to]);

  const loadReports=useCallback(async()=>{
    setLoading(true);setError("");
    try{
      const result=await apiFetch<ApiResponse<Report[]>>("/api/superadmin/reports");
      if(!result.ok)throw new Error(result.data.message||"Gagal memuat masukan pengguna.");
      const rows=result.data.data??[];
      setReports(rows);
      onNewCount(rows.filter(row=>row.status==="NEW").length);
      setNotes(current=>Object.fromEntries(rows.map(row=>[row.id,current[row.id]??row.admin_notes??""])));
    }catch(cause){setError(cause instanceof Error?cause.message:"Gagal memuat masukan pengguna.");}
    finally{setLoading(false);}
  },[onNewCount]);

  useEffect(()=>{if(activeTab==="analytics")void loadAnalytics();else void loadReports();},[activeTab,loadAnalytics,loadReports]);

  async function updateReport(report:Report,patch:{status?:string;admin_notes?:string}){
    setSaving(report.id);setError("");setNotice("");
    try{
      const result=await apiFetch<ApiResponse<{id:string;status:Report["status"];admin_notes:string|null}>>("/api/superadmin/reports/"+report.id,{method:"PATCH",body:JSON.stringify(patch)});
      if(!result.ok)throw new Error(result.data.message||"Gagal menyimpan perubahan masukan.");
      setReports(rows=>rows.map(row=>row.id===report.id?{...row,...result.data.data}:row));
      if(patch.admin_notes!==undefined)setNotice("Catatan perbaikan berhasil disimpan.");
      if(patch.status!==undefined)onNewCount(reports.filter(row=>row.id===report.id?patch.status!=="NEW":row.status==="NEW").length);
    }catch(cause){setError(cause instanceof Error?cause.message:"Gagal menyimpan perubahan.");}
    finally{setSaving(null);}
  }

  const filteredReports=useMemo(()=>reports.filter(report=>(categoryFilter==="ALL"||report.category===categoryFilter)&&(statusFilter==="ALL"||report.status===statusFilter)),[reports,categoryFilter,statusFilter]);
  const newCount=reports.filter(report=>report.status==="NEW").length;

  if(loading)return <div className="animate-pulse space-y-4" aria-label="Memuat Control Panel"><div className="h-28 rounded-2xl bg-slate-200"/><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[0,1,2,3].map(item=><div key={item} className="h-24 rounded-2xl bg-slate-100"/> )}</div><div className="h-48 rounded-2xl bg-slate-100"/></div>;

  return <section className="space-y-4">
    {error&&<p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    {notice&&<p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    {activeTab==="analytics"&&<div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><p className="text-xs font-bold uppercase tracking-wide text-js-teal-ink">Performa platform</p><h2 className="text-xl font-bold text-js-navy">Ringkasan & Laba Usaha</h2><p className="text-sm text-slate-600">Rekap omzet, modal, dan pengeluaran seluruh usaha pada periode terpilih.</p></div>
        <button type="button" onClick={()=>void loadAnalytics()} className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-semibold text-slate-700">Muat ulang</button>
      </div>
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex flex-wrap gap-2"><button type="button" onClick={()=>{const today=jakartaDate(new Date());setFrom(today);setTo(today);}} className="min-h-10 rounded-lg border px-3 text-xs font-semibold">Hari ini</button><button type="button" onClick={()=>{const end=new Date();const start=new Date(end);start.setDate(start.getDate()-6);setFrom(jakartaDate(start));setTo(jakartaDate(end));}} className="min-h-10 rounded-lg border px-3 text-xs font-semibold">7 hari</button><button type="button" onClick={()=>{const today=jakartaDate(new Date());setFrom(today.slice(0,7)+"-01");setTo(today);}} className="min-h-10 rounded-lg border px-3 text-xs font-semibold">Bulan ini</button></div>
        <label className="space-y-1 text-xs font-semibold text-slate-600">Dari<input type="date" value={from} max={to} onChange={event=>setFrom(event.target.value)} className="block min-h-11 rounded-xl border border-slate-300 px-3 text-base sm:text-sm"/></label>
        <label className="space-y-1 text-xs font-semibold text-slate-600">Sampai<input type="date" value={to} min={from} onChange={event=>setTo(event.target.value)} className="block min-h-11 rounded-xl border border-slate-300 px-3 text-base sm:text-sm"/></label>
      </div>
      <article className="overflow-hidden rounded-2xl bg-gradient-to-br from-[#102b5c] to-[#1b477f] p-5 text-white shadow-sm sm:p-6">
        <p className="text-sm font-semibold text-blue-100">Total Laba Usaha</p><p className="mt-2 text-3xl font-bold tracking-tight tabular-nums sm:text-4xl">{money(analytics?.total_operating_profit??0)}</p><p className="mt-2 text-xs text-blue-100">Omzet − Modal (HPP) − Pengeluaran operasional.</p>
        <div className="mt-5 grid grid-cols-1 gap-3 border-t border-white/15 pt-4 sm:grid-cols-3 sm:gap-2">{[["Omzet",analytics?.total_omzet??0],["Modal (HPP)",analytics?.total_cogs??0],["Pengeluaran",analytics?.total_expenses??0]].map(([label,value])=><div key={String(label)} className="min-w-0"><p className="text-xs text-blue-100">{label}</p><p className="mt-1 break-words text-sm font-bold tabular-nums sm:text-base">{money(Number(value))}</p></div>)}</div>
      </article>
      <div className="grid grid-cols-2 gap-3">
        {[["Jumlah Transaksi",analytics?.transaction_count??0],["Usaha dengan Transaksi",analytics?.active_selling_tenants??0],["Total Usaha Terdaftar",analytics?.tenant_count??0],["Usaha Aktif / Trial",(analytics?.active_tenants??0)+" Aktif · "+(analytics?.trial_tenants??0)+" Trial"]].map(([label,value])=><article key={String(label)} className="rounded-2xl border border-slate-200/80 bg-white p-3 shadow-[var(--shadow-js-card)] sm:p-4"><p className="text-xs font-semibold text-slate-500">{label}</p><p className="mt-2 text-xl font-bold tabular-nums text-js-navy sm:text-2xl">{typeof value==="number"?value.toLocaleString("id-ID"):value}</p></article>)}
      </div>
      <section className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[var(--shadow-js-card)] sm:p-5">
        <div><h3 className="font-bold text-js-navy">Peringkat Laba Usaha</h3><p className="text-xs text-slate-500">Urutan berdasarkan laba usaha tertinggi pada periode ini.</p></div>
        <div className="space-y-2">{analytics?.by_tenant.map((tenant,index)=><article key={tenant.tenant_id} className="grid grid-cols-[2rem_minmax(0,1fr)] items-center gap-3 rounded-xl border border-slate-100 p-3 sm:grid-cols-[2rem_minmax(0,1fr)_auto]"><span className="grid h-8 w-8 place-items-center rounded-full bg-slate-100 text-xs font-bold text-slate-600">{index+1}</span><div className="min-w-0"><p className="truncate text-sm font-semibold text-slate-900">{tenant.business_name}</p><p className="text-xs text-slate-500">Omzet {money(tenant.omzet)} · {tenant.transaction_count.toLocaleString("id-ID")} transaksi</p></div><strong className="col-start-2 text-sm tabular-nums text-js-navy sm:col-auto">{money(tenant.operating_profit)}</strong></article>)}{!analytics?.by_tenant.length&&<p className="rounded-xl bg-slate-50 p-5 text-center text-sm text-slate-500">Belum ada laba usaha pada rentang tanggal ini.</p>}</div>
      </section>
    </div>}
    {activeTab==="feedback"&&<div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-wide text-js-teal-ink">Suara pengguna</p><h2 className="text-xl font-bold text-js-navy">Masukan & Saran {newCount>0&&<span className="ml-1 rounded-full bg-rose-50 px-2 py-1 text-sm text-rose-700">{newCount} baru</span>}</h2><p className="text-sm text-slate-600">Tindak lanjuti ide dan kendala yang dikirim pengguna.</p></div><button type="button" onClick={()=>void loadReports()} className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-semibold text-slate-700">Muat ulang</button></div>
      <div className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2"><label className="space-y-1 text-xs font-semibold text-slate-600">Kategori<select value={categoryFilter} onChange={event=>setCategoryFilter(event.target.value)} className="block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base sm:text-sm"><option value="ALL">Semua kategori</option><option value="SUGGESTION">Saran Fitur</option><option value="ISSUE">Kendala / Masalah</option><option value="UI_UX">Masukan Tampilan</option><option value="OTHER">Lainnya</option></select></label><label className="space-y-1 text-xs font-semibold text-slate-600">Status<select value={statusFilter} onChange={event=>setStatusFilter(event.target.value)} className="block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm"><option value="ALL">Semua status</option><option value="NEW">Baru</option><option value="IN_PROGRESS">Diproses</option><option value="FIXED">Diperbaiki</option><option value="CLOSED">Ditutup</option></select></label></div>
      <div className="space-y-3">{filteredReports.map(report=><article key={report.id} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><div className="mb-2 flex flex-wrap gap-2"><span className={"rounded-full px-2.5 py-1 text-xs font-bold "+(categoryStyles[report.category]??categoryStyles.OTHER)}>{categoryLabels[report.category]??"Lainnya"}</span><span className={"rounded-full px-2.5 py-1 text-xs font-bold "+statusStyles[report.status]}>{statusLabels[report.status]}</span></div><h3 className="font-bold text-slate-900">{report.title}</h3><p className="mt-1 text-xs text-slate-500">{report.tenants?.business_name??"Usaha"} · {report.users?.name??"Pengguna"} ({report.users?.email??"—"}) · {date(report.created_at)}</p></div><label className="space-y-1 text-xs font-semibold text-slate-600">Status<select aria-label={"Status masukan "+report.title} value={report.status} disabled={saving===report.id} onChange={event=>void updateReport(report,{status:event.target.value})} className="block min-h-11 rounded-xl border border-slate-300 px-3 text-sm"><option value="NEW">Baru</option><option value="IN_PROGRESS">Diproses</option><option value="FIXED">Diperbaiki</option><option value="CLOSED">Ditutup</option></select></label></div>
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,0.8fr)] xl:items-start">
          <div className="min-w-0 space-y-3">
            <p className="whitespace-pre-wrap break-words text-sm leading-6 text-slate-700">{report.description}</p>
            <p className="break-all text-xs text-slate-500">Halaman asal: <span className="font-medium text-slate-700">{report.page_path??"—"}</span></p>
          </div>
          <div className="min-w-0 space-y-2 rounded-xl border border-slate-200/80 bg-slate-50 p-3 shadow-[var(--shadow-js-card)]">
            <label className="block space-y-1 text-xs font-bold text-slate-700">Catatan Perbaikan<textarea rows={4} maxLength={2000} value={notes[report.id]??""} onChange={event=>setNotes(current=>({...current,[report.id]:event.target.value}))} placeholder="Catat analisis, keputusan, atau tindak lanjut untuk tim..." className="min-h-28 w-full resize-y rounded-xl border border-slate-300 bg-white px-3 py-3 text-base font-normal sm:text-sm"/></label>
            <div className="flex justify-end"><button type="button" disabled={saving===report.id} onClick={()=>void updateReport(report,{admin_notes:notes[report.id]??""})} className="min-h-11 w-full rounded-xl bg-js-navy px-4 text-sm font-semibold text-white disabled:opacity-50 sm:w-auto">{saving===report.id?"Menyimpan...":"Simpan Catatan Perbaikan"}</button></div>
          </div>
        </div>
      </article>)}{filteredReports.length===0&&<p className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">Belum ada masukan dari pengguna</p>}</div>
    </div>}
  </section>;
}
