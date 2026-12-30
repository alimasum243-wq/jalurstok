import { useState, type Dispatch, type SetStateAction } from "react";
import { buildWhatsAppContactUrl } from "../../lib/whatsapp";
import { AlertDialog, Modal } from "../ui";
import IntegrityAuditSummary from "../IntegrityAuditSummary";
import { MessageCircleIcon } from "./MessageCircleIcon";
import type { AdminTenant, AdminTenantUser, SubscriptionDraft } from "./types";

type Props = { selectedTenant:AdminTenant|null; setManageTenantId:Dispatch<SetStateAction<string|null>>; error:string; notice:string; integrityAudit:Record<string,unknown>|null; integrityAuditLoading:boolean; runTenantIntegrityAudit:()=>void; draft:SubscriptionDraft; setDraft:Dispatch<SetStateAction<SubscriptionDraft>>; loading:boolean; saveSubscription:(extra?:{extend_days?:number;current_period_end?:string})=>Promise<void>; toggleSuspend:()=>Promise<void>; confirmDeleteName:string; setConfirmDeleteName:Dispatch<SetStateAction<string>>; deleteTenantPermanently:()=>Promise<void>; usersLoading:boolean; tenantUsers:AdminTenantUser[] };
export default function ManageTenantModal(props:Props){
 const {selectedTenant,setManageTenantId,error,notice,integrityAudit,integrityAuditLoading,runTenantIntegrityAudit,draft,setDraft,loading,saveSubscription,toggleSuspend,confirmDeleteName,setConfirmDeleteName,deleteTenantPermanently,usersLoading,tenantUsers}=props;
 const [suspendConfirmOpen,setSuspendConfirmOpen]=useState(false);
 if(!selectedTenant)return null;
 const suspended=selectedTenant.is_suspended;
 return <>
  <Modal open={!!selectedTenant} onClose={()=>setManageTenantId(null)} title="Kelola Usaha" className="max-w-2xl">
   <div className="space-y-5">
    <header className="space-y-2 border-b border-slate-100 pb-4">
     <p className="text-xs font-bold uppercase tracking-wide text-js-teal-ink">Pengaturan Usaha</p>
     <h2 id="manage-tenant-title" className="text-xl font-bold text-js-navy">{selectedTenant.business_name}</h2>
     <p className="text-sm text-slate-600">{selectedTenant.owner?.name??"Pemilik belum tersedia"} · {selectedTenant.owner?.email??"—"}</p>
     {error&&<p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
     {notice&&<p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
     <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs font-semibold text-slate-500">Nomor telepon usaha</p>
      {buildWhatsAppContactUrl(selectedTenant.phone??selectedTenant.owner?.phone)?<><p className="mt-1 text-sm font-semibold text-slate-800">{selectedTenant.phone??selectedTenant.owner?.phone}</p><a href={buildWhatsAppContactUrl(selectedTenant.phone??selectedTenant.owner?.phone,`Halo pemilik ${selectedTenant.business_name}, saya dari tim JalurStok.`)!} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-lg bg-js-teal-ink px-3 text-sm font-bold text-white hover:bg-[#115E59]"><MessageCircleIcon size={16}/>Hubungi via WhatsApp</a></>:<p className="mt-1 text-xs text-slate-500">Nomor telepon belum diisi</p>}
     </div>
    </header>
    <section className="space-y-3">
     <div><p className="text-xs font-bold uppercase tracking-wide text-js-teal-ink">Ringkasan Usaha</p><h3 className="mt-1 text-base font-bold text-js-navy">Kontak dan status akses</h3></div>
     <div className="grid grid-cols-2 gap-3">
      <div className="rounded-xl border border-slate-200 p-3"><p className="text-xs text-slate-500">Pengguna aktif</p><p className="mt-1 text-lg font-bold tabular-nums text-js-navy">{selectedTenant.active_users_count}/{selectedTenant.users_count}</p></div>
      <div className="rounded-xl border border-slate-200 p-3"><p className="text-xs text-slate-500">Akses</p><p className={"mt-1 text-sm font-bold "+(suspended?"text-rose-700":"text-emerald-700")}>{suspended?"Ditangguhkan":"Aktif"}</p></div>
     </div>
    </section>
    <section className="space-y-3 border-t border-slate-100 pt-4">
     <div><p className="text-xs font-bold uppercase tracking-wide text-js-teal-ink">Langganan</p><h3 className="mt-1 text-base font-bold text-js-navy">Paket dan masa aktif</h3></div>
     <div className="grid gap-3 sm:grid-cols-2">
      <label className="space-y-1 text-xs font-bold text-slate-600">Paket<select value={draft.plan_id} onChange={event=>setDraft(current=>({...current,plan_id:event.target.value}))} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base sm:text-sm"><option value="STARTER">Starter</option><option value="SALES_PRO">Sales Pro</option><option value="WHOLESALE">Wholesale</option></select></label>
      <label className="space-y-1 text-xs font-bold text-slate-600">Status Langganan<select value={draft.status} onChange={event=>setDraft(current=>({...current,status:event.target.value}))} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base sm:text-sm"><option value="TRIALING">Trial</option><option value="ACTIVE">Aktif</option><option value="PAST_DUE">Tertunggak</option><option value="CANCELED">Dibatalkan</option></select></label>
      <label className="space-y-1 text-xs font-bold text-slate-600">Siklus Tagihan<select value={draft.billing_cycle} onChange={event=>setDraft(current=>({...current,billing_cycle:event.target.value}))} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base sm:text-sm"><option value="MONTHLY">Bulanan</option><option value="YEARLY">Tahunan</option></select></label>
      <label className="space-y-1 text-xs font-bold text-slate-600">Tanggal Berakhir<input type="date" value={draft.end_date} onChange={event=>setDraft(current=>({...current,end_date:event.target.value}))} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base sm:text-sm"/></label>
     </div>
     <button type="button" disabled={loading} onClick={()=>void saveSubscription(draft.end_date?{current_period_end:new Date(draft.end_date+"T23:59:59+07:00").toISOString()}: {})} className="min-h-11 w-full rounded-xl bg-js-navy px-4 text-sm font-bold text-white disabled:opacity-50">Simpan Paket & Status</button>
     <div className="space-y-2"><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Perpanjangan Cepat</p><div className="grid grid-cols-3 gap-2">{[14,30,365].map(days=><button key={days} type="button" disabled={loading} onClick={()=>void saveSubscription({extend_days:days})} className="min-h-11 rounded-xl border border-slate-200 px-2 text-sm font-bold text-js-navy hover:bg-slate-50">+{days} hari</button>)}</div></div>
    </section>
    <section className="space-y-3 border-t border-slate-100 pt-4">
     <div><p className="text-xs font-bold uppercase tracking-wide text-js-teal-ink">Audit Integritas</p><h3 className="mt-1 text-base font-bold text-js-navy">Pemeriksaan persediaan</h3><p className="mt-1 text-sm text-slate-500">Pemeriksaan dijalankan hanya saat diminta.</p></div>
     <button type="button" disabled={integrityAuditLoading} onClick={()=>void runTenantIntegrityAudit()} className="min-h-11 w-full rounded-xl bg-js-navy px-3 text-sm font-bold text-white disabled:opacity-50">{integrityAuditLoading?"Memeriksa...":"Cek Integritas Stok"}</button>
     {integrityAudit&&<IntegrityAuditSummary result={integrityAudit} className="grid gap-2 sm:grid-cols-2" itemClassName="rounded-lg border border-slate-200 bg-white p-3"/>}
    </section>
    <section className="space-y-3 border-t border-slate-100 pt-4">
     <div className="flex items-center justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-wide text-js-teal-ink">Tim Pengguna</p><h3 className="mt-1 text-base font-bold text-js-navy">Akun Staf Usaha</h3></div><span className="text-xs tabular-nums text-slate-500">{selectedTenant.active_users_count}/{selectedTenant.users_count} aktif</span></div>
     {usersLoading?<div className="animate-pulse space-y-2"><div className="h-14 rounded-xl bg-slate-100"/><div className="h-14 rounded-xl bg-slate-100"/></div>:<div className="space-y-2">{tenantUsers.map(user=><article key={user.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3"><div className="min-w-0"><p className="truncate text-sm font-semibold text-slate-800">{user.name}</p><p className="break-all text-xs text-slate-500">{user.email}</p></div><div className="shrink-0 text-right"><p className="text-xs font-semibold text-slate-700">{user.role}</p><span className={"text-xs font-semibold "+(user.is_active?"text-emerald-700":"text-slate-500")}>{user.is_active?"Aktif":"Nonaktif"}</span></div></article>)}{tenantUsers.length===0&&<p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-500">Belum ada akun staf.</p>}</div>}
    </section>
    <section className="space-y-3 border-t border-rose-200 pt-4">
     <div><p className="text-xs font-bold uppercase tracking-wide text-rose-700">Zona Bahaya</p><h3 className="mt-1 text-base font-bold text-rose-800">{suspended?"Aktifkan kembali atau hapus Usaha":"Tangguhkan atau hapus Usaha"}</h3><p className="mt-1 text-sm leading-6 text-rose-700">{suspended?"Mengaktifkan kembali Usaha akan memulihkan akses pengguna sesuai status akun masing-masing.":"Penangguhan menghentikan sementara akses pengguna Usaha. Data dan riwayat tetap tersimpan."}</p></div>
     <button type="button" disabled={loading} onClick={()=>setSuspendConfirmOpen(true)} className={"min-h-11 w-full rounded-xl border px-3 text-sm font-bold "+(suspended?"border-emerald-200 bg-emerald-50 text-emerald-800":"border-rose-200 bg-rose-50 text-rose-800")}>{suspended?"Aktifkan kembali Usaha":"Tangguhkan Usaha"}</button>
     <label className="block space-y-1 text-xs font-semibold text-slate-700">Ketik ulang nama usaha persis: <strong>{selectedTenant.business_name}</strong><input value={confirmDeleteName} onChange={event=>setConfirmDeleteName(event.target.value)} autoComplete="off" placeholder="Nama usaha sesuai judul" className="min-h-11 w-full rounded-xl border border-rose-200 bg-white px-3 text-base font-normal text-slate-900 sm:text-sm"/></label>
     <button type="button" disabled={loading||confirmDeleteName.trim()!==selectedTenant.business_name.trim()} onClick={()=>void deleteTenantPermanently()} className="min-h-11 w-full rounded-xl bg-rose-700 px-4 text-sm font-bold text-white hover:bg-rose-800 disabled:cursor-not-allowed disabled:opacity-40">{loading?"Menghapus...":"Hapus Usaha Permanen"}</button>
    </section>
   </div>
  </Modal>
  <AlertDialog open={suspendConfirmOpen} onOpenChange={setSuspendConfirmOpen} title={suspended?"Aktifkan kembali Usaha?":"Tangguhkan Usaha?"} description={suspended?"Akses pengguna Usaha akan dipulihkan sesuai status akun masing-masing. Pastikan penangguhan memang perlu dicabut.":"Pengguna Usaha akan kehilangan akses sementara. Data, transaksi, dan riwayat tetap tersimpan dan dapat diakses kembali setelah Usaha diaktifkan."} confirmLabel={suspended?"Aktifkan kembali":"Tangguhkan Usaha"} destructive={!suspended} onConfirm={()=>void toggleSuspend()}/>
 </>;
}
