import { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
import { SkeletonBlock } from "./ui";

export function formatAuditAction(action: string): string {
  const labels: Record<string, string> = {
    EMPLOYEE_CREATED: "Karyawan ditambahkan", EMPLOYEE_UPDATED: "Data karyawan diperbarui", EMPLOYEE_DELETED: "Akun karyawan dihapus",
    BUSINESS_CONTACT_UPDATED: "Kontak usaha diperbarui", PRODUCT_CREATED: "Produk ditambahkan", PRODUCT_UPDATED: "Data produk diperbarui",
    LOCATION_UPDATED: "Lokasi diperbarui", LOCATION_DELETED: "Lokasi dihapus", LOCATION_SHIFT_LOCKED: "Lokasi dikunci sementara", LOCATION_SHIFT_UNLOCKED: "Kunci lokasi dibuka",
    CUSTOMER_RETURN_CREATED: "Retur pelanggan dicatat", CASH_RECONCILIATION_REVIEWED: "Tutup kasir diperiksa", CASH_RECONCILIATION_SUBMITTED: "Tutup kasir dicatat",
    TEAM_ACTIVITY_CREATED: "Aktivitas tim dibuat", TEAM_ACTIVITY_UPDATED: "Aktivitas tim diperbarui",
    EXPENSE_CREATED: "Pengeluaran dicatat", EXPENSE_UPDATED: "Pengeluaran diperbarui", EXPENSE_DELETED: "Pengeluaran dihapus",
    SALES_DEPOSIT_REVIEWED: "Setoran Sales diperiksa", SALES_DEPOSIT_SUBMITTED: "Setoran Sales dicatat", TRANSACTION_VOIDED: "Transaksi dibatalkan"
  };
  return labels[action] ?? action.toLocaleLowerCase("id-ID").replace(/_/g, " ").replace(/\b\p{L}/gu, letter => letter.toLocaleUpperCase("id-ID"));
}

type AuditRow = { id:string; action:string; entity_type:string; entity_id:string|null; summary:string; metadata:Record<string,unknown>; created_at:string; actor:{name:string;role:string}|null };
export default function AuditLogsView({initialActionFilter="",onClearInitialActionFilter}:{initialActionFilter?:string;onClearInitialActionFilter?:()=>void}) {
  const [rows,setRows]=useState<AuditRow[]>([]);
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(true);
  const [actionFilter,setActionFilter]=useState(initialActionFilter);
  const visibleRows=rows;
  useEffect(()=>{let active=true;setLoading(true);setError("");const query=actionFilter?"?action="+encodeURIComponent(actionFilter):"";apiFetch<{data:AuditRow[];message?:string}>("/api/operations/audit-logs"+query).then(r=>{if(!active)return;if(!r.ok)throw new Error(r.data.message||"Riwayat audit gagal dimuat.");setRows(r.data.data??[]);}).catch(e=>{if(active)setError(e instanceof Error?e.message:"Riwayat audit gagal dimuat.");}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[actionFilter]);
  return <section className="space-y-4"><header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-[#0D9488]">Kontrol pemilik</p><h1 className="text-2xl font-bold text-[#102b5c]">Riwayat Aktivitas</h1><p className="text-sm text-slate-600">Catatan aktivitas penting usaha, maksimal 100 aktivitas terbaru.</p>{actionFilter&&<p className="mt-1 text-xs font-semibold text-amber-700">Filter aktif: {formatAuditAction(actionFilter)}</p>}</div>{actionFilter&&<button type="button" onClick={()=>{setActionFilter("");onClearInitialActionFilter?.();}} className="min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700">Tampilkan semua</button>}</header>{loading&&<div className="animate-pulse space-y-3" aria-label="Memuat riwayat audit"><SkeletonBlock className="h-24 rounded-2xl"/><SkeletonBlock className="h-24 rounded-2xl"/><SkeletonBlock className="h-24 rounded-2xl"/></div>}{error&&<p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}{!loading&&!error&&<div className="hidden overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm lg:block"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3">Waktu</th><th className="px-4 py-3">Aktivitas</th><th className="px-4 py-3">Pelaku</th><th className="px-4 py-3">Aksi</th></tr></thead><tbody className="divide-y divide-slate-100">{visibleRows.map(row=><tr key={row.id}><td className="whitespace-nowrap px-4 py-3 text-xs text-slate-500">{new Date(row.created_at).toLocaleString("id-ID")}</td><td className="px-4 py-3 font-semibold text-slate-900">{row.summary}</td><td className="px-4 py-3">{row.actor?.name??"Pengguna tidak tersedia"}<p className="text-xs text-slate-500">{row.actor?.role??"—"}</p></td><td className="px-4 py-3 text-xs text-slate-500">{formatAuditAction(row.action)}</td></tr>)}</tbody></table></div>}<div className="space-y-2 lg:hidden">{rows.map(row=><article key={row.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex flex-wrap items-start justify-between gap-2"><p className="font-semibold text-slate-900">{row.summary}</p><time className="text-xs text-slate-500">{new Date(row.created_at).toLocaleString("id-ID")}</time></div><p className="mt-1 text-xs text-slate-500">{row.actor?.name??"Pengguna tidak tersedia"} · {row.actor?.role??"—"} · {formatAuditAction(row.action)}</p></article>)}{!loading&&!error&&!visibleRows.length&&<p className="rounded-2xl border bg-white p-6 text-center text-sm text-slate-500">Belum ada aktivitas yang tercatat.</p>}</div></section>;
}
