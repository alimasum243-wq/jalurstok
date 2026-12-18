import { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";

type AuditRow = { id:string; action:string; entity_type:string; entity_id:string|null; summary:string; metadata:Record<string,unknown>; created_at:string; actor:{name:string;role:string}|null };
export default function AuditLogsView() {
  const [rows,setRows]=useState<AuditRow[]>([]);
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(true);
  useEffect(()=>{let active=true;apiFetch<{data:AuditRow[];message?:string}>("/api/operations/audit-logs").then(r=>{if(!active)return;if(!r.ok)throw new Error(r.data.message||"Riwayat audit gagal dimuat.");setRows(r.data.data??[]);}).catch(e=>{if(active)setError(e instanceof Error?e.message:"Riwayat audit gagal dimuat.");}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[]);
  return <section className="space-y-4"><header><p className="text-xs font-semibold uppercase tracking-wide text-[#0D9488]">Kontrol pemilik</p><h1 className="text-2xl font-bold text-[#102b5c]">Riwayat Audit</h1><p className="text-sm text-slate-600">Catatan aktivitas penting usaha, maksimal 100 aktivitas terbaru.</p></header>{loading&&<div className="animate-pulse space-y-3" aria-label="Memuat riwayat audit"><div className="h-24 rounded-2xl bg-slate-100"/><div className="h-24 rounded-2xl bg-slate-100"/><div className="h-24 rounded-2xl bg-slate-100"/></div>}{error&&<p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}<div className="space-y-2">{rows.map(row=><article key={row.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex flex-wrap items-start justify-between gap-2"><p className="font-semibold text-slate-900">{row.summary}</p><time className="text-xs text-slate-500">{new Date(row.created_at).toLocaleString("id-ID")}</time></div><p className="mt-1 text-xs text-slate-500">{row.actor?.name??"Pengguna tidak tersedia"} · {row.actor?.role??"—"} · {row.action}</p></article>)}{!loading&&!error&&!rows.length&&<p className="rounded-2xl border bg-white p-6 text-center text-sm text-slate-500">Belum ada aktivitas yang tercatat.</p>}</div></section>;
}
