import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../lib/api";

interface ApiResponse<T> { success: boolean; data: T; message?: string; }
interface Analytics {
  total_omzet: number;
  transaction_count: number;
  active_selling_tenants: number;
  tenant_count: number;
  by_tenant: Array<{ tenant_id: string; business_name: string; omzet: number; transaction_count: number }>;
  note: string;
}
interface Report {
  id: string; title: string; description: string; status: string; page_path: string | null;
  created_at: string; admin_notes: string | null; tenants?: { business_name?: string } | null;
  users?: { name?: string; email?: string; role?: string } | null;
}
interface SystemError {
  id: string; request_path: string; request_method: string; error_code: string | null;
  message: string; created_at: string; tenants?: { business_name?: string } | null;
}
const money = (value: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value);
const date = (value: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
const statusLabels: Record<string,string> = { NEW: "Baru", IN_PROGRESS: "Diproses", FIXED: "Diperbaiki", CLOSED: "Ditutup" };

export default function AdminInsights() {
  const [analytics,setAnalytics]=useState<Analytics|null>(null);
  const [reports,setReports]=useState<Report[]>([]);
  const [errors,setErrors]=useState<SystemError[]>([]);
  const [from,setFrom]=useState(()=>{const d=new Date();d.setDate(1);return d.toISOString().slice(0,10);});
  const [to,setTo]=useState(()=>new Date().toISOString().slice(0,10));
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [tab,setTab]=useState<"analytics"|"reports"|"errors">("analytics");
  const load=useCallback(async()=>{
    setBusy(true);setError("");
    try {
      const [a,r,e]=await Promise.all([
        apiFetch<ApiResponse<Analytics>>(`/api/superadmin/analytics?from=${encodeURIComponent(new Date(from+"T00:00:00+07:00").toISOString())}&to=${encodeURIComponent(new Date(to+"T23:59:59+07:00").toISOString())}`),
        apiFetch<ApiResponse<Report[]>>("/api/superadmin/reports"),
        apiFetch<ApiResponse<SystemError[]>>("/api/superadmin/errors")
      ]);
      if(!a.ok)throw new Error(a.data.message||"Gagal memuat analitik.");
      setAnalytics(a.data.data);
      if(r.ok)setReports(r.data.data??[]);
      if(e.ok)setErrors(e.data.data??[]);
    } catch(err){setError(err instanceof Error?err.message:"Gagal memuat data Control Panel.");}
    finally{setBusy(false);}
  },[from,to]);
  useEffect(()=>{void load();},[load]);
  async function updateReport(report:Report,status:string){
    const result=await apiFetch<ApiResponse<{id:string;status:string}>>(`/api/superadmin/reports/${report.id}`,{method:"PATCH",body:JSON.stringify({status})});
    if(!result.ok){setError(result.data.message||"Gagal memperbarui status laporan.");return;}
    setReports(current=>current.map(item=>item.id===report.id?{...item,status}:item));
  }
  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-lg font-bold text-slate-900">Operasional & kesehatan platform</h2><p className="text-sm text-slate-500">Analitik penjualan, laporan pelanggan, dan error API.</p></div>
      <button disabled={busy} onClick={()=>void load()} className="rounded-lg border bg-white px-3 py-2 text-sm font-medium disabled:opacity-50">{busy?"Memuat...":"Muat ulang"}</button>
    </div>
    {error&&<p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <button onClick={()=>setTab("analytics")} className={`rounded-lg px-3 py-2 text-sm font-semibold ${tab==="analytics"?"bg-[#102b5c] text-white":"border bg-white text-slate-700"}`}>Analitik omzet</button>
      <button onClick={()=>setTab("reports")} className={`rounded-lg px-3 py-2 text-sm font-semibold ${tab==="reports"?"bg-[#102b5c] text-white":"border bg-white text-slate-700"}`}>Laporan bug ({reports.length})</button>
      <button onClick={()=>setTab("errors")} className={`rounded-lg px-3 py-2 text-sm font-semibold ${tab==="errors"?"bg-[#102b5c] text-white":"border bg-white text-slate-700"}`}>Error API ({errors.length})</button>
    </div>
    {tab==="analytics"&&<div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 rounded-xl border bg-white p-4">
        <label className="space-y-1 text-xs font-semibold text-slate-600">Dari<input type="date" value={from} max={to} onChange={e=>setFrom(e.target.value)} className="block rounded-lg border px-3 py-2 text-sm"/></label>
        <label className="space-y-1 text-xs font-semibold text-slate-600">Sampai<input type="date" value={to} min={from} onChange={e=>setTo(e.target.value)} className="block rounded-lg border px-3 py-2 text-sm"/></label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <article className="rounded-xl border bg-white p-4"><p className="text-sm text-slate-500">Omzet tercatat</p><p className="mt-1 text-xl font-bold text-emerald-700">{money(analytics?.total_omzet??0)}</p></article>
        <article className="rounded-xl border bg-white p-4"><p className="text-sm text-slate-500">Transaksi</p><p className="mt-1 text-xl font-bold">{(analytics?.transaction_count??0).toLocaleString("id-ID")}</p></article>
        <article className="rounded-xl border bg-white p-4"><p className="text-sm text-slate-500">Usaha berjualan</p><p className="mt-1 text-xl font-bold">{analytics?.active_selling_tenants??0}</p></article>
        <article className="rounded-xl border bg-white p-4"><p className="text-sm text-slate-500">Total usaha</p><p className="mt-1 text-xl font-bold">{analytics?.tenant_count??0}</p></article>
      </div>
      <div className="overflow-hidden rounded-xl border bg-white">
        <div className="border-b px-4 py-3"><h3 className="font-semibold">Peringkat omzet usaha</h3></div>
        <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-4 py-3">Usaha</th><th className="px-4 py-3">Transaksi</th><th className="px-4 py-3 text-right">Omzet</th></tr></thead><tbody className="divide-y">{analytics?.by_tenant.map((tenant,index)=><tr key={tenant.tenant_id}><td className="px-4 py-3"><span className="mr-2 text-slate-400">{index+1}.</span><span className="font-medium">{tenant.business_name}</span></td><td className="px-4 py-3">{tenant.transaction_count}</td><td className="px-4 py-3 text-right font-semibold">{money(tenant.omzet)}</td></tr>)}</tbody></table></div>
      </div>
      <p className="text-xs text-amber-800">{analytics?.note}</p>
    </div>}
    {tab==="reports"&&<div className="space-y-3">{reports.length===0?<p className="rounded-xl border bg-white p-6 text-center text-sm text-slate-500">Belum ada laporan pelanggan.</p>:reports.map(report=><article key={report.id} className="space-y-3 rounded-xl border bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-semibold text-slate-900">{report.title}</h3><p className="text-xs text-slate-500">{report.tenants?.business_name??"Usaha"} · {report.users?.name??"Pengguna"} · {date(report.created_at)}</p></div><select aria-label="Status laporan" value={report.status} onChange={e=>void updateReport(report,e.target.value)} className="rounded-lg border px-2 py-2 text-xs">{Object.entries(statusLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></div>
      <p className="whitespace-pre-wrap text-sm text-slate-700">{report.description}</p><p className="text-xs text-slate-500">Halaman: {report.page_path??"-"}</p>
    </article>)}</div>}
    {tab==="errors"&&<div className="space-y-3">{errors.length===0?<p className="rounded-xl border bg-white p-6 text-center text-sm text-slate-500">Belum ada error API yang tercatat.</p>:errors.map(item=><article key={item.id} className="space-y-1 rounded-xl border bg-white p-4"><div className="flex flex-wrap justify-between gap-2"><strong className="text-sm">{item.request_method} {item.request_path}</strong><span className="text-xs text-slate-500">{date(item.created_at)}</span></div><p className="text-xs text-slate-500">{item.tenants?.business_name??"Tidak diketahui"} · {item.error_code??"API_ERROR"}</p><p className="text-sm text-red-700">{item.message}</p></article>)}</div>}
  </section>;
}
