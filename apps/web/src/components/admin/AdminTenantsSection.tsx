import type { Dispatch, SetStateAction } from "react";
import { buildWhatsAppContactUrl } from "../../lib/whatsapp";
import { labelPlan, labelSubscription } from "../../lib/labels";
import { MessageCircleIcon } from "./MessageCircleIcon";
import type { AdminTenant, DashboardData, TenantStatusFilter } from "./types";
import { formatDate, money, statusStyle, TENANT_PAGE_SIZE, tenantStatusGroup } from "./types";

type Props = {
 loading:boolean; loadTenants:(offset?:number)=>Promise<void>; setError:Dispatch<SetStateAction<string>>;
 dashboardData:DashboardData|null; tenantStatusFilter:TenantStatusFilter;
 setTenantStatusFilter:Dispatch<SetStateAction<TenantStatusFilter>>; expiringTrials:AdminTenant[];
 deviceCounts:{HP:number;TABLET:number;PC:number}; tenantCounts:{total:number;trial:number;active:number;other:number};
 tenants:AdminTenant[]; tenantOffset:number; tenantHasMore:boolean; visibleTenants:AdminTenant[];
 openManage:(tenant:AdminTenant)=>void; tenantQuery:string; setTenantQuery:Dispatch<SetStateAction<string>>;
};
const filters:[TenantStatusFilter,string][]=[["ALL","Semua"],["TRIAL","Trial"],["ACTIVE","Aktif"],["EXPIRED","Kedaluwarsa"],["SUSPENDED","Ditangguhkan"]];
function statusLabel(tenant:AdminTenant){
 const group=tenantStatusGroup(tenant);
 return group==="TRIAL"?"Trial":group==="ACTIVE"?"Aktif":group==="EXPIRED"?"Kedaluwarsa":"Ditangguhkan";
}
function statusClass(tenant:AdminTenant){
 const group=tenantStatusGroup(tenant);
 if(group==="ACTIVE")return "bg-emerald-50 text-emerald-800 ring-emerald-200";
 if(group==="TRIAL")return "bg-sky-50 text-sky-800 ring-sky-200";
 if(group==="EXPIRED")return "bg-amber-50 text-amber-800 ring-amber-200";
 return "bg-rose-50 text-rose-800 ring-rose-200";
}
function daysRemaining(endDate?:string){
 if(!endDate)return null;
 const end=new Date(endDate);
 if(!Number.isFinite(end.getTime()))return null;
 return Math.ceil((end.getTime()-Date.now())/86400000);
}
function TenantContact({tenant}:{tenant:AdminTenant}){
 const phone=tenant.phone??tenant.owner?.phone;
 const url=buildWhatsAppContactUrl(phone, `Halo pemilik ${tenant.business_name}, saya dari tim JalurStok.`);
 return url?<a href={url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-xl bg-js-teal-ink px-3 text-sm font-bold text-white hover:bg-[#115E59]"><MessageCircleIcon size={16}/>Hubungi WhatsApp</a>:<p className="mt-2 text-xs text-slate-500">Nomor telepon belum diisi</p>;
}
export default function AdminTenantsSection(props:Props){
 const {loading,loadTenants,setError,dashboardData,tenantStatusFilter,setTenantStatusFilter,expiringTrials,deviceCounts,tenantCounts,tenants,tenantOffset,tenantHasMore,visibleTenants,openManage,tenantQuery,setTenantQuery}=props;
 return <section className="space-y-4">
  <header className="flex flex-wrap items-end justify-between gap-3">
   <div><p className="text-xs font-bold uppercase tracking-wide text-js-teal-ink">Administrasi Usaha</p><h2 className="text-xl font-bold text-js-navy">Daftar Usaha</h2><p className="text-sm text-slate-600">Kelola paket, masa aktif, akses, dan akun staf per Usaha.</p></div>
   <button type="button" disabled={loading} onClick={()=>void loadTenants().catch(cause=>setError(cause instanceof Error?cause.message:"Gagal memuat usaha."))} className="min-h-11 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 disabled:opacity-50">Muat ulang</button>
  </header>
  <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-3 sm:p-4" aria-label="Pencarian dan filter status usaha">
   <label className="block space-y-1"><span className="text-xs font-semibold text-slate-600">Cari Usaha atau pemilik</span><input value={tenantQuery} onChange={event=>setTenantQuery(event.target.value)} placeholder="Nama Usaha, pemilik, atau email..." className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-js-teal-ink focus:ring-2 focus:ring-teal-100 sm:text-sm"/></label>
   <div className="flex flex-wrap gap-2" aria-label="Filter status langganan">{filters.map(([value,label])=><button key={value} type="button" aria-pressed={tenantStatusFilter===value} onClick={()=>setTenantStatusFilter(value)} className={"min-h-11 rounded-full border px-3 text-xs font-bold transition "+(tenantStatusFilter===value?"border-js-navy bg-js-navy text-white":"border-slate-200 bg-white text-slate-600 hover:bg-slate-50")}>{label}</button>)}</div>
  </div>
  <details className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
   <summary className="min-h-8 cursor-pointer text-sm font-semibold text-js-navy">Ringkasan statistik usaha</summary>
   <div className="mt-3 grid gap-3 sm:grid-cols-3">
    <article className="rounded-xl border border-slate-200 p-4"><p className="text-xs font-semibold text-slate-500">Estimasi MRR · halaman ini</p><p className="mt-1 text-xl font-extrabold tabular-nums text-js-navy">{money(dashboardData?.estimated_mrr??0)}</p></article>
    <button type="button" onClick={()=>setTenantStatusFilter("TRIAL_EXPIRING")} className="min-h-11 rounded-xl border border-amber-200 bg-amber-50 p-4 text-left"><p className="text-xs font-semibold text-amber-800">Trial Segera Habis</p><p className="mt-1 text-xl font-extrabold tabular-nums text-amber-900">{expiringTrials.length}</p><span className="text-xs text-amber-800">Filter follow-up</span></button>
    <article className="rounded-xl border border-slate-200 p-4"><p className="text-xs font-semibold text-slate-500">Perangkat Owner · halaman ini</p><p className="mt-1 text-sm font-bold text-js-navy">HP {deviceCounts.HP} · Tablet {deviceCounts.TABLET} · PC {deviceCounts.PC}</p></article>
   </div>
   <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
    <article className="rounded-xl border border-slate-200 p-3"><p className="text-xs font-semibold text-slate-500">Total Usaha</p><p className="mt-1 text-2xl font-bold tabular-nums text-js-navy">{tenantCounts.total.toLocaleString("id-ID")}</p></article>
    <article className="rounded-xl border border-slate-200 p-3"><p className="text-xs font-semibold text-slate-500">Trial</p><p className="mt-1 text-2xl font-bold tabular-nums text-sky-700">{tenantCounts.trial.toLocaleString("id-ID")}</p></article>
    <article className="rounded-xl border border-slate-200 p-3"><p className="text-xs font-semibold text-slate-500">Aktif</p><p className="mt-1 text-2xl font-bold tabular-nums text-emerald-700">{tenantCounts.active.toLocaleString("id-ID")}</p></article>
    <article className="rounded-xl border border-slate-200 p-3"><p className="text-xs font-semibold text-slate-500">Kedaluwarsa / Ditangguhkan</p><p className="mt-1 text-2xl font-bold tabular-nums text-slate-700">{tenantCounts.other.toLocaleString("id-ID")}</p></article>
   </div>
  </details>
  <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-slate-500">Halaman {Math.floor(tenantOffset/TENANT_PAGE_SIZE)+1} · {tenants.length} usaha dimuat</p>{(tenantOffset>0||tenantHasMore)&&<div className="flex gap-2"><button type="button" disabled={tenantOffset===0} onClick={()=>void loadTenants(Math.max(0,tenantOffset-TENANT_PAGE_SIZE))} className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold disabled:opacity-40">Sebelumnya</button><button type="button" disabled={!tenantHasMore} onClick={()=>void loadTenants(tenantOffset+TENANT_PAGE_SIZE)} className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold disabled:opacity-40">Berikutnya</button></div>}</div>
  <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm md:block">
   <table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3">Nama Usaha & Pemilik</th><th className="px-4 py-3">Paket</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Masa Aktif</th><th className="px-4 py-3">Staf</th><th className="px-4 py-3">Akses</th><th className="px-4 py-3 text-right">Aksi</th></tr></thead>
    <tbody className="divide-y divide-slate-100">{visibleTenants.map(tenant=>{const sub=tenant.tenant_subscriptions?.[0];return <tr key={tenant.id} className="hover:bg-slate-50/70"><td className="px-4 py-3"><p className="font-bold text-js-navy">{tenant.business_name}</p><p className="text-xs text-slate-500">{tenant.owner?.name??"Pemilik belum tersedia"} · {tenant.owner?.email??"—"}</p><p className="text-xs text-slate-500">Perangkat: {tenant.owner?.last_device_type??"Belum tercatat"}</p><TenantContact tenant={tenant}/></td><td className="px-4 py-3 font-medium text-slate-700">{labelPlan(sub?.plan_id)}</td><td className="px-4 py-3"><span className={"rounded-full px-2.5 py-1 text-xs font-bold "+statusClass(tenant)}>{statusLabel(tenant)}</span></td><td className="px-4 py-3 tabular-nums text-slate-600">{formatDate(sub?.current_period_end)}</td><td className="px-4 py-3 tabular-nums text-slate-700">{tenant.active_users_count}/{tenant.users_count} aktif</td><td className="px-4 py-3"><span className={"rounded-full px-2.5 py-1 text-xs font-bold "+(tenant.is_suspended?"bg-rose-50 text-rose-700":"bg-slate-100 text-slate-700")}>{tenant.is_suspended?"Ditangguhkan":"Akses aktif"}</span></td><td className="px-4 py-3 text-right"><button type="button" onClick={()=>void openManage(tenant)} className="min-h-11 rounded-xl bg-js-navy px-4 text-xs font-bold text-white">Kelola</button></td></tr>;})}</tbody>
   </table>{visibleTenants.length===0&&<p className="p-8 text-center text-sm text-slate-500">Usaha tidak ditemukan.</p>}
  </div>
  <div className="space-y-3 md:hidden">
   {visibleTenants.map(tenant=>{const sub=tenant.tenant_subscriptions?.[0];const days=daysRemaining(sub?.current_period_end);return <article key={tenant.id} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
    <div className="flex items-start justify-between gap-3"><div className="min-w-0 flex-1"><h3 className="line-clamp-2 text-base font-bold text-js-navy">{tenant.business_name}</h3><p className="mt-1 text-sm font-semibold text-slate-700">{tenant.owner?.name??"Pemilik belum tersedia"}</p><p className="break-all text-xs text-slate-500">{tenant.owner?.email??"Email pemilik belum tersedia"}</p></div><span className={"shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ring-1 "+statusClass(tenant)}>{statusLabel(tenant)}</span></div>
    <div className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3"><div><p className="text-xs text-slate-500">Paket</p><p className="mt-1 text-sm font-bold text-slate-800">{labelPlan(sub?.plan_id)}</p></div><div><p className="text-xs text-slate-500">Masa berlaku</p><p className="mt-1 text-sm font-bold tabular-nums text-slate-800">{formatDate(sub?.current_period_end)}</p>{days!==null&&<p className={"mt-0.5 text-xs font-semibold tabular-nums "+(days<0?"text-rose-700":days<=7?"text-amber-700":"text-slate-500")}>{days<0?"Lewat "+Math.abs(days)+" hari":days===0?"Berakhir hari ini":days+" hari tersisa"}</p>}</div><div><p className="text-xs text-slate-500">Pengguna aktif</p><p className="mt-1 text-sm font-bold tabular-nums text-slate-800">{tenant.active_users_count}/{tenant.users_count}</p></div><div><p className="text-xs text-slate-500">Perangkat pemilik</p><p className="mt-1 text-sm font-bold text-slate-800">{tenant.owner?.last_device_type??"Belum tercatat"}</p></div></div>
    <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-slate-500">Status langganan: <strong className="text-slate-700">{sub?.status?labelSubscription(sub.status):"Belum ada"}</strong></span><TenantContact tenant={tenant}/></div>
    <button type="button" onClick={()=>void openManage(tenant)} className="min-h-11 w-full rounded-xl bg-js-navy px-4 text-sm font-bold text-white shadow-sm hover:bg-[#183D78]">Kelola</button>
   </article>;})}
   {visibleTenants.length===0&&<p className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">Usaha tidak ditemukan.</p>}
  </div>
 </section>;
}
