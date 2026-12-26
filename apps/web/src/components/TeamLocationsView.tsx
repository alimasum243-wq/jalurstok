import { useEffect, useState, type FormEvent } from "react";
import { fieldClass as field, Modal, SegmentedTabs, EmptyState, SkeletonBlock, useToast } from "./ui";
import { Eye, EyeOff, Lock } from "lucide-react";
import { apiFetch } from "../lib/api";
import { labelRole, labelLocationType } from "../lib/labels";
import BusinessBrandingSettings from "./BusinessBrandingSettings";
import { openWhatsAppRenewal } from "../lib/whatsapp";
type Location = { id: string; name: string; type: "WAREHOUSE" | "STORE" | "SALES_AGENT"; is_locked: boolean };
type Employee = { id: string; name: string; email: string; role: "OWNER" | "WAREHOUSE_ADMIN" | "CASHIER" | "SALES"; assigned_location_id: string | null; is_active: boolean; location?: Location | null };
type ApiMessage = { message?: string };
type EmployeeEdit = { id: string; name: string; email: string; role: "WAREHOUSE_ADMIN" | "CASHIER" | "SALES"; assigned_location_id: string; is_active: boolean; password: string };
type AuditRow = { id:string; action:string; summary:string; created_at:string; actor:{name:string;role:string}|null };
export default function TeamLocationsView({ readOnly, ownerEmail = "", subscriptionPlan = "STARTER", subscriptionStatus = "", remainingDays = null, salesFeaturesEnabled = true, maxStaff = null, maxWarehouses = null, maxSalesOrStores = null, extraSalesSlots = 0, businessName, logoUrl, phone, address, qrisImageUrl, qrisPayload, paymentAccounts, paymentNote, onPaymentInfoSaved, onNameSaved, onLogoSaved, onContactSaved, onQrisSaved, onOpenSubscriptionPayment, supportWhatsapp }: { readOnly: boolean; ownerEmail?: string; subscriptionPlan?: string; subscriptionStatus?: string; remainingDays?: number | null; salesFeaturesEnabled?: boolean; maxStaff?: number | null; maxWarehouses?: number | null; maxSalesOrStores?: number | null; extraSalesSlots?: number; businessName: string; logoUrl: string | null; phone: string | null; address: string | null; qrisImageUrl: string | null; qrisPayload: string | null; paymentAccounts: Array<{id:string;type:"BANK"|"EWALLET";provider:string;account_number:string;account_name:string;active:boolean}>; paymentNote: string | null; onPaymentInfoSaved: (value:{payment_accounts:Array<{id:string;type:"BANK"|"EWALLET";provider:string;account_number:string;account_name:string;active:boolean}>;payment_note:string|null})=>void; onNameSaved: (name: string) => void; onLogoSaved: (url: string | null) => void; onContactSaved: (contact: {phone:string|null;address:string|null}) => void; onQrisSaved: (qris: {qris_image_url:string|null;qris_payload:string|null}) => void; onOpenSubscriptionPayment?: () => void; supportWhatsapp?: string | null }) {
const [locations,setLocations]=useState<Location[]>([]); const [users,setUsers]=useState<Employee[]>([]);
const {toast}=useToast();
    const nonOwnerUsers = users.filter(u => u.role !== "OWNER");
    const isStarterPlan = subscriptionPlan === "STARTER";
    const noStaffAllowed = maxStaff === 0;
    const effectiveSalesQuota = maxSalesOrStores == null ? null : maxSalesOrStores + Math.max(0, extraSalesSlots);
    const warehouseCount = locations.filter(location => location.type === "WAREHOUSE").length;
    const salesStoreCount = locations.filter(location => location.type === "STORE" || location.type === "SALES_AGENT").length;
    const activeStaffCount = nonOwnerUsers.filter(u => u.is_active).length;
    const staffQuotaFull = maxStaff != null && activeStaffCount >= maxStaff;
    const staffOverQuota = maxStaff != null && activeStaffCount > maxStaff;
    const warehouseOverQuota = maxWarehouses != null && warehouseCount > maxWarehouses;
    const salesOverQuota = effectiveSalesQuota != null && salesStoreCount > effectiveSalesQuota;
    const [teamTab,setTeamTab]=useState<"team"|"locations"|"profile">(()=>noStaffAllowed ? "profile" : "team");
    const [deletingUser,setDeletingUser]=useState<Employee|null>(null); const [deactivateUser,setDeactivateUser]=useState<Employee|null>(null); const [deleteConflict,setDeleteConflict]=useState("");
        const [name,setName]=useState(""); const [type,setType]=useState<Location["type"]>("STORE");
          const locationQuotaFull = type === "WAREHOUSE" ? maxWarehouses != null && warehouseCount >= maxWarehouses : effectiveSalesQuota != null && salesStoreCount >= effectiveSalesQuota;
          const locationTypeHelp = salesFeaturesEnabled ? "Gudang = penyimpanan utama · Toko = tempat kasir · Stok Sales = stok yang dibawa tim Sales." : "Gudang = penyimpanan utama · Toko = tempat kasir.";
          const [editingLocation,setEditingLocation]=useState<{id:string;name:string;type:Location["type"];is_locked:boolean}|null>(null); const [deletingLocation,setDeletingLocation]=useState<Location|null>(null);
            const [employee,setEmployee]=useState({name:"",email:"",password:"",role:"CASHIER" as "WAREHOUSE_ADMIN"|"CASHIER"|"SALES",assigned_location_id:""});
            const [showPassword,setShowPassword]=useState(false); const [editingUser,setEditingUser]=useState<EmployeeEdit|null>(null); const [showEditPassword,setShowEditPassword]=useState(false); const [auditLogs,setAuditLogs]=useState<AuditRow[]>([]); const [error,setError]=useState(""); const [success,setSuccess]=useState(""); const [busy,setBusy]=useState(false); const [loading,setLoading]=useState(false);
                const load=async()=>{setLoading(true);try{const [l,u]=await Promise.all([apiFetch<{data:Location[];message?:string}>("/api/locations"),apiFetch<{data:Employee[];message?:string}>("/api/users")]);if(!l.ok)throw new Error(l.data.message||"Gagal memuat lokasi.");if(!u.ok)throw new Error(u.data.message||"Gagal memuat akun karyawan.");const nextLocations=l.data.data??[];setLocations(nextLocations);setUsers(u.data.data??[]);const storeLocations=nextLocations.filter(location=>location.type==="STORE");if(storeLocations.length===1)setEmployee(current=>current.assigned_location_id?current:{...current,assigned_location_id:storeLocations[0].id});const a=await apiFetch<{data:AuditRow[]}>("/api/operations/audit-logs");if(a.ok)setAuditLogs(a.data.data??[]);setError("");}catch(e){setError(e instanceof Error?e.message:"Gagal memuat data tim dan lokasi.");}finally{setLoading(false);}};
                useEffect(()=>{void load();},[]);
                async function addLocation(e:FormEvent){e.preventDefault();if(readOnly||busy||locationQuotaFull||(type==="SALES_AGENT"&&!salesFeaturesEnabled))return;setBusy(true);setError("");setSuccess("");try{const r=await apiFetch<ApiMessage>("/api/locations",{method:"POST",body:JSON.stringify({name,type})});if(!r.ok)throw new Error(r.data.message||"Gagal menambah lokasi.");setName("");toast({title:"Lokasi berhasil ditambahkan",variant:"success"});await load();}catch(e){const detail=e instanceof Error?e.message:"Koneksi gagal. Lokasi belum ditambahkan.";setError(detail);toast({title:"Lokasi gagal ditambahkan",message:detail,variant:"error"});}finally{setBusy(false);}}
                  async function addUser(e:FormEvent){e.preventDefault();if(readOnly||busy||staffQuotaFull)return;setBusy(true);setError("");setSuccess("");try{const r=await apiFetch<ApiMessage>("/api/users",{method:"POST",body:JSON.stringify({...employee,assigned_location_id:employee.assigned_location_id||null})});if(!r.ok)throw new Error(r.data.message||"Gagal membuat akun karyawan.");setEmployee({name:"",email:"",password:"",role:"CASHIER",assigned_location_id:locations.filter(location=>location.type==="STORE").length===1?locations.find(location=>location.type==="STORE")!.id:""});toast({title:"Akun karyawan berhasil dibuat",variant:"success"});await load();}catch(e){const detail=e instanceof Error?e.message:"Koneksi gagal. Akun karyawan belum dibuat.";setError(detail);toast({title:"Akun karyawan gagal dibuat",message:detail,variant:"error"});}finally{setBusy(false);}}
                    async function patchUser(id:string,body:Partial<Employee>&{password?:string}){if(busy)return false;setBusy(true);setError("");setSuccess("");try{const r=await apiFetch<ApiMessage>("/api/users/"+id,{method:"PATCH",body:JSON.stringify(body)});if(!r.ok)throw new Error(r.data.message||"Gagal memperbarui akun.");toast({title:"Akun karyawan berhasil diperbarui",variant:"success"});await load();return true;}catch(e){const detail=e instanceof Error?e.message:"Koneksi gagal. Perubahan akun gagal disimpan.";setError(detail);toast({title:"Perubahan akun gagal disimpan",message:detail,variant:"error"});return false;}finally{setBusy(false);}}
                        async function deleteEmployee(){
                        if(!deletingUser||readOnly||busy)return;
                        setBusy(true);setError("");setDeleteConflict("");
                        try{
                        const response=await apiFetch<ApiMessage>("/api/users/"+deletingUser.id,{method:"DELETE"});
                          if(!response.ok){
                          const message=response.data.message||"Akun karyawan gagal dihapus.";
                          if(response.status===409){setDeleteConflict(message);return;}
                          throw new Error(message);
                          }
                          setUsers(current=>current.filter(user=>user.id!==deletingUser.id));
                          toast({title:"Akun karyawan berhasil dihapus",variant:"success"});setDeletingUser(null);
                          }catch(error){const detail=error instanceof Error?error.message:"Koneksi gagal. Akun tidak dihapus.";setError(detail);toast({title:"Akun gagal dihapus",message:detail,variant:"error"});}
                          finally{setBusy(false);}
                          }
                          function beginEditUser(user:Employee){setEditingUser({id:user.id,name:user.name,email:user.email,role:user.role==="OWNER"?"CASHIER":user.role,assigned_location_id:user.assigned_location_id??"",is_active:user.is_active,password:""});setShowEditPassword(false);setError("");setSuccess("");}
                          async function saveEditedUser(e:FormEvent){e.preventDefault();if(!editingUser||readOnly||busy)return;const {id,password,email,...fields}=editingUser;const originalEmail=users.find(user=>user.id===id)?.email??email;const saved=await patchUser(id,{...fields,assigned_location_id:fields.assigned_location_id||null,...(email.trim()!==originalEmail?{email:email.trim()}:{ }),...(password?{password}:{})});if(saved)setEditingUser(null);}
                          async function saveLocation(e:FormEvent){e.preventDefault();if(!editingLocation||readOnly||busy)return;setBusy(true);setError("");setSuccess("");try{const r=await apiFetch<{message?:string}>("/api/locations/"+editingLocation.id,{method:"PATCH",body:JSON.stringify({name:editingLocation.name.trim(),type:editingLocation.type})});if(!r.ok)throw new Error(r.data.message||"Gagal memperbarui lokasi.");toast({title:"Lokasi berhasil diperbarui",variant:"success"});setEditingLocation(null);await load();}catch(e){const detail=e instanceof Error?e.message:"Gagal memperbarui lokasi.";setError(detail);toast({title:"Lokasi gagal diperbarui",message:detail,variant:"error"});}finally{setBusy(false);}}
                          async function deleteLocation(){if(!deletingLocation||readOnly||busy)return;setBusy(true);setError("");setSuccess("");try{const r=await apiFetch<{message?:string}>("/api/locations/"+deletingLocation.id,{method:"DELETE"});if(!r.ok)throw new Error(r.data.message||"Lokasi tidak dapat dihapus.");toast({title:"Lokasi berhasil dihapus",variant:"success"});setDeletingLocation(null);await load();}catch(e){const detail=e instanceof Error?e.message:"Lokasi tidak dapat dihapus.";setError(detail);toast({title:"Lokasi gagal dihapus",message:detail,variant:"error"});}finally{setBusy(false);}}
                          async function lockLocation(l:Location){if(busy)return;setBusy(true);setError("");setSuccess("");try{const r=await apiFetch<ApiMessage>("/api/locations/"+l.id+"/lock",{method:"PATCH",body:JSON.stringify({is_locked:!l.is_locked})});if(!r.ok)throw new Error(r.data.message||"Gagal mengubah kunci lokasi.");toast({title:l.is_locked?"Lokasi berhasil dibuka kuncinya":"Lokasi berhasil dikunci sementara",variant:"success"});setEditingLocation(null);await load();}catch(e){const detail=e instanceof Error?e.message:"Koneksi gagal. Status kunci lokasi tidak berubah.";setError(detail);toast({title:"Status lokasi gagal diubah",message:detail,variant:"error"});}finally{setBusy(false);}}
return <div className="space-y-4">
  <header className="space-y-1">
    <p className="text-xs font-semibold uppercase tracking-wide text-[#0D9488]">Pengaturan usaha</p>
    <h1 className="text-2xl font-bold text-slate-950">{noStaffAllowed?"Profil & Lokasi":"Tim & Lokasi"}</h1>
    <p className="text-sm text-slate-600">{noStaffAllowed?"Kelola identitas usaha dan lokasi operasional untuk usaha yang dijalankan langsung oleh Owner.":"Atur lokasi operasional, akun karyawan, dan identitas usaha."}</p>
  </header>
  <SegmentedTabs ariaLabel="Pengaturan usaha" value={teamTab} onChange={setTeamTab} items={[{value:"team",label:isStarterPlan?"Kasir":"Tim"},{value:"locations",label:"Lokasi"},{value:"profile",label:"Profil & Struk"}]}/>{teamTab==="profile"&&<BusinessBrandingSettings businessName={businessName} logoUrl={logoUrl} phone={phone} address={address} onNameSaved={onNameSaved} onLogoSaved={onLogoSaved} onContactSaved={onContactSaved} qrisImageUrl={qrisImageUrl} qrisPayload={qrisPayload} paymentAccounts={paymentAccounts} paymentNote={paymentNote} onPaymentInfoSaved={onPaymentInfoSaved} onQrisSaved={onQrisSaved}/>}<div className="grid gap-4 lg:grid-cols-2">
    {teamTab==="locations"&&<section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <h2 className="font-bold">Lokasi usaha</h2>{(warehouseOverQuota||salesOverQuota)&&<p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">Jumlah lokasi melebihi kuota paket saat ini. Data &amp; riwayat lokasi tetap aman, namun penambahan lokasi baru dibatasi.</p>}{loading&&<div className="space-y-3 py-2"><SkeletonBlock className="h-4 w-32"/><SkeletonBlock className="h-16"/><SkeletonBlock className="h-16"/></div>}{false&&<div role="status" aria-label="Memuat daftar lokasi" className="animate-pulse motion-reduce:animate-none space-y-3 py-2">
        <div className="h-4 w-32 rounded bg-slate-200"/>
        <div className="rounded-xl border border-slate-100 p-3">
          <div className="h-4 w-2/5 rounded bg-slate-200"/>
          <div className="mt-2 h-3 w-1/4 rounded bg-slate-100"/>
        </div>
        <div className="rounded-xl border border-slate-100 p-3">
          <div className="h-4 w-1/3 rounded bg-slate-200"/>
          <div className="mt-2 h-3 w-1/5 rounded bg-slate-100"/>
        </div>
      </div>}<form onSubmit={addLocation} className="space-y-2">
        <label className="block space-y-1">
          <span className="text-xs font-semibold">Nama Lokasi</span>
          <input aria-label="Nama Lokasi" className={field} required value={name} onChange={e=>setName(e.target.value)}/>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-semibold">Jenis Lokasi</span>
            <select className={field} value={type} onChange={e=>setType(e.target.value as Location["type"])}>
              <option value="STORE">Toko</option>
              <option value="WAREHOUSE">Gudang</option>{salesFeaturesEnabled&&<option value="SALES_AGENT">Stok Sales</option>}</select>
            <span className="text-xs leading-5 text-slate-500">{locationTypeHelp}</span>
          </label>
          <div className="flex flex-wrap gap-2 text-xs font-semibold">
            <span className={"rounded-full px-2.5 py-1 "+(warehouseOverQuota?"bg-amber-100 text-amber-900":"bg-slate-100 text-slate-700")}>{warehouseCount} / {maxWarehouses??"—"} Gudang</span>
            <span className={"rounded-full px-2.5 py-1 "+(salesOverQuota?"bg-amber-100 text-amber-900":"bg-slate-100 text-slate-700")}>{salesStoreCount} / {effectiveSalesQuota??"—"} Toko</span>
          </div>
          <button disabled={readOnly||busy||locationQuotaFull} aria-busy={busy} className="min-h-11 rounded-xl bg-[#102b5c] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#183c78] disabled:opacity-50">Tambah Lokasi</button>
        </form>
        {!loading&&locations.length===0&&<EmptyState title="Belum ada lokasi" description="Tambahkan lokasi usaha untuk mengatur gudang dan toko."/>}{locations.map(l=>
        <article key={l.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 py-3 text-sm">
          <div className="min-w-0">
            <b>{l.name}</b>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-500">{labelLocationType(l.type)}</span>{l.type==="SALES_AGENT"&&!salesFeaturesEnabled&&<span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">Lokasi Sales lama — data tetap aman</span>}
              <span className={"rounded-full px-2.5 py-1 text-xs font-semibold "+(l.is_locked?"bg-amber-100 text-amber-800":"bg-emerald-100 text-emerald-800")}>{l.is_locked?"Dikunci sementara":"Aktif"}</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={readOnly||busy} onClick={()=>setEditingLocation({id:l.id,name:l.name,type:l.type,is_locked:l.is_locked})} className="min-h-11 rounded-lg border border-slate-300 px-3 text-xs font-semibold">Edit</button>{l.is_locked&&<button type="button" disabled={readOnly||busy} onClick={()=>void lockLocation(l)} className="min-h-11 rounded-lg border border-amber-300 px-3 text-xs font-semibold text-amber-800">Buka kunci</button>}<button type="button" disabled={readOnly||busy} onClick={()=>setDeletingLocation(l)} className="min-h-11 rounded-lg border border-rose-200 px-3 text-xs font-semibold text-rose-700">Hapus</button>
          </div>
        </article>)}</section>}
      {teamTab==="team"&&(noStaffAllowed ? <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="grid h-11 w-11 place-items-center rounded-xl bg-slate-100 text-slate-600">
          <Lock size={20} aria-hidden="true"/>
        </div>
        <h2 className="font-bold text-slate-900">Paket Starter untuk Owner solo</h2>
        <p className="text-sm leading-6 text-slate-600">Paket ini belum mengizinkan akun karyawan. Upgrade paket untuk mengaktifkan fitur tim.</p>
        <button type="button" onClick={()=>onOpenSubscriptionPayment?onOpenSubscriptionPayment():openWhatsAppRenewal({businessName,ownerEmail,plan:subscriptionPlan,status:subscriptionStatus,remainingDays,supportWhatsapp})} className="min-h-11 rounded-xl bg-[#102b5c] px-4 py-2.5 text-sm font-semibold text-white">Upgrade via WhatsApp</button>
      </section> : <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <h2 className="font-bold">Akun karyawan</h2>
        {maxStaff!=null&&<p className="inline-flex rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">{isStarterPlan?"Kasir Aktif":"Staf Aktif"}: {activeStaffCount} / {maxStaff}</p>}
        {staffQuotaFull&&<div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900"><span>Kuota staf aktif telah penuh ({activeStaffCount} / {maxStaff}). Upgrade paket untuk menambah tim.</span><button type="button" onClick={()=>onOpenSubscriptionPayment?onOpenSubscriptionPayment():openWhatsAppRenewal({businessName,ownerEmail,plan:subscriptionPlan,status:subscriptionStatus,remainingDays,supportWhatsapp})} className="min-h-10 shrink-0 rounded-lg bg-[#102b5c] px-3 font-semibold text-white">Upgrade Paket</button></div>}
        <form onSubmit={addUser} className="space-y-2">
          <label className="block space-y-1">
            <span className="text-xs font-semibold">Nama Lengkap</span>
            <input className={field} required value={employee.name} onChange={e=>setEmployee({...employee,name:e.target.value})}/>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Email</span>
              <input className={field} type="email" required value={employee.email} onChange={e=>setEmployee({...employee,email:e.target.value})}/>
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold">Kata Sandi Awal</span>
                <div className="relative">
                  <input className={field+" pr-12"} type={showPassword?"text":"password"} minLength={6} required value={employee.password} onChange={e=>setEmployee({...employee,password:e.target.value})}/>
                    <button type="button" aria-label={showPassword?"Sembunyikan kata sandi":"Tampilkan kata sandi"} onClick={()=>setShowPassword(v=>!v)} className="absolute inset-y-0 right-2 grid min-h-11 min-w-11 place-items-center rounded-lg text-slate-500 hover:bg-slate-100">{showPassword?<EyeOff size={19}/>:<Eye size={19}/>}</button>
                  </div>
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold">Peran Karyawan</span>
                  <select className={field} value={isStarterPlan?"CASHIER":employee.role} onChange={e=>setEmployee({...employee,role:isStarterPlan?"CASHIER":e.target.value as typeof employee.role})}>
                    <option value="CASHIER">Kasir</option>
                    <option value="WAREHOUSE_ADMIN" disabled={isStarterPlan}>{isStarterPlan?"Admin Gudang (Terkunci)":"Admin Gudang"}</option>
                    <option value="SALES" disabled={isStarterPlan}>{isStarterPlan?"Sales (Terkunci)":"Sales"}</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold">Lokasi Tugas</span>
                  <select className={field} value={employee.assigned_location_id} onChange={e=>setEmployee({...employee,assigned_location_id:e.target.value})}>
                    <option value="">Belum ditugaskan</option>{locations.map(l=>
                    <option key={l.id} value={l.id}>{l.name}</option>)}</select>
                </label>
                <button disabled={readOnly||busy||staffQuotaFull} aria-busy={busy} className="min-h-11 rounded-xl bg-[#102b5c] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#183c78] disabled:opacity-50">Buat Akun</button>
              </form>
              </section>)}
                  {teamTab==="team"&&(!noStaffAllowed||nonOwnerUsers.length>0)&&<section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
                    <h2 className="font-bold">Daftar karyawan</h2>
                    {staffOverQuota&&<p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">Jumlah staf aktif melebihi kuota paket ({activeStaffCount} / {maxStaff}). Data dan riwayat tetap aman. Anda tidak dapat menambah atau mengaktifkan staf baru sampai jumlah staf sesuai kuota atau paket di-upgrade.</p>}
                    {!loading&&nonOwnerUsers.length===0&&<EmptyState title="Belum ada karyawan" description="Akun karyawan yang ditambahkan akan muncul di sini."/>}{nonOwnerUsers.map(u=>
              <div key={u.id} className="space-y-3 border-t pt-3">
                <div className="flex items-start justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <b>{u.name}</b>
                    <p className="text-xs text-slate-500">{u.email} · {labelRole(u.role)} {u.role==="SALES"&&!salesFeaturesEnabled&&<span className="ml-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">Staf lama (paket sebelumnya)</span>}{isStarterPlan&&u.role!=="CASHIER"&&<span className="ml-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">Terkunci di Starter</span>}</p>
                    <p className="mt-1 text-xs text-slate-500">{u.location?.name??"Belum ditugaskan"}</p>
                  </div>
                  <span className={"shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold "+(u.is_active?"bg-emerald-100 text-emerald-800":"bg-rose-100 text-rose-700")}>{u.is_active?"Aktif":"Nonaktif"}</span>
                </div>
                {u.role!=="OWNER"&&<div className="flex flex-wrap items-center gap-2">
                  <button type="button" disabled={readOnly||busy} onClick={()=>beginEditUser(u)} className="min-h-11 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Edit</button>
                  <button type="button" disabled={readOnly||busy||(isStarterPlan&&!u.is_active&&u.role!=="CASHIER")} onClick={()=>u.is_active?setDeactivateUser(u):void patchUser(u.id,{is_active:true})} className="min-h-11 rounded-lg border px-3 py-1.5 text-xs disabled:opacity-50">{u.is_active?"Nonaktifkan":"Aktifkan"}</button>
                  <button type="button" disabled={readOnly||busy} onClick={()=>{setDeleteConflict("");setDeletingUser(u);}} className="min-h-11 rounded-lg border border-rose-200 px-3 text-xs font-semibold text-rose-700 disabled:opacity-50">Hapus</button>
                </div>}
                {editingUser?.id===u.id&&<form onSubmit={saveEditedUser} className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold">Nama Lengkap</span>
                    <input className={field} required minLength={2} maxLength={120} value={editingUser.name} onChange={e=>setEditingUser({...editingUser,name:e.target.value})}/>
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs font-semibold">Email</span>
                      <input className={field} type="email" required maxLength={254} value={editingUser.email} onChange={e=>setEditingUser({...editingUser,email:e.target.value})}/>
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs font-semibold">Peran Karyawan {isStarterPlan&&editingUser.role!=="CASHIER"&&<span className="ml-1 text-amber-700">Terkunci di Starter</span>}</span>
                        <select className={field} value={editingUser.role} onChange={e=>setEditingUser({...editingUser,role:e.target.value as EmployeeEdit["role"]})}>
                          <option value="CASHIER">Kasir</option>
                          <option value="WAREHOUSE_ADMIN" disabled={isStarterPlan}>{isStarterPlan?"Admin Gudang (Terkunci)":"Admin Gudang"}</option>
                          <option value="SALES" disabled={isStarterPlan}>{isStarterPlan?"Sales (Terkunci)":"Sales"}</option>
                        </select>
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs font-semibold">Lokasi Tugas</span>
                        <select className={field} value={editingUser.assigned_location_id} onChange={e=>setEditingUser({...editingUser,assigned_location_id:e.target.value})}>
                          <option value="">Belum ditugaskan</option>{locations.map(l=>
                          <option key={l.id} value={l.id}>{l.name}</option>)}</select>
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs font-semibold">Status</span>
                        <select className={field} value={editingUser.is_active?"true":"false"} onChange={e=>setEditingUser({...editingUser,is_active:e.target.value==="true"})}>
                          <option value="true" disabled={isStarterPlan&&editingUser.role!=="CASHIER"}>Aktif</option>
                          <option value="false">Nonaktif</option>
                        </select>
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs font-semibold">Kata Sandi Baru (opsional)</span>
                        <div className="relative">
                          <input className={field+" pr-12"} type={showEditPassword?"text":"password"} minLength={6} maxLength={72} value={editingUser.password} onChange={e=>setEditingUser({...editingUser,password:e.target.value})}/>
                            <button type="button" aria-label={showEditPassword?"Sembunyikan kata sandi":"Tampilkan kata sandi"} onClick={()=>setShowEditPassword(v=>!v)} className="absolute inset-y-0 right-2 grid w-10 place-items-center rounded-lg text-slate-500 hover:bg-slate-100">{showEditPassword?<EyeOff size={19}/>:<Eye size={19}/>}</button>
                          </div>
                          <span className="text-xs text-slate-500">Kosongkan jika tidak ingin mengubah kata sandi.</span>
                        </label>
                        <div className="flex flex-wrap gap-2">
                          <button type="submit" disabled={readOnly||busy} aria-busy={busy} className="min-h-11 rounded-xl bg-[#102b5c] px-4 text-sm font-semibold text-white disabled:opacity-50">{busy?"Menyimpan...":"Simpan Perubahan"}</button>
                          <button type="button" disabled={busy} onClick={()=>setEditingUser(null)} className="min-h-11 rounded-xl border px-4 text-sm font-semibold disabled:opacity-50">Batal</button>
                        </div>
                      </form>}
                    </div>)}{nonOwnerUsers.some(u=>!u.assigned_location_id)&&<p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">Ada karyawan yang belum ditugaskan ke lokasi. Akun tersebut tidak dapat melakukan transaksi sampai lokasi ditetapkan.</p>}
                  </section>}
                  {teamTab==="team"&&!isStarterPlan&&<section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 lg:col-span-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="font-bold text-[#102b5c]">Riwayat Audit</h2>
                        <p className="text-xs text-slate-500">Aktivitas penting usaha, maksimal 100 catatan terbaru.</p>
                      </div>
                      <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold">{auditLogs.length} aktivitas</span>
                    </div>
                    <div className="mt-3 space-y-2">{auditLogs.slice(0,12).map(row=>
                      <article key={row.id} className="rounded-xl border border-slate-100 p-3">
                        <p className="text-sm font-semibold text-slate-800">{row.summary}</p>
                        <p className="mt-1 text-xs text-slate-500">{row.actor?.name??"Pengguna"} · {row.action} · {new Date(row.created_at).toLocaleString("id-ID")}</p>
                      </article>)}{!auditLogs.length&&<p className="text-sm text-slate-500">Belum ada aktivitas audit.</p>}</div>
                  </section>}
                  {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 lg:col-span-2">{error}</p>}
                  
                    <Modal open={!!editingLocation} onClose={()=>setEditingLocation(null)} title="Edit Lokasi" className="max-w-lg">{editingLocation&&<form onSubmit={saveLocation} className="space-y-3">
                        <label className="block space-y-1">
                          <span className="text-sm font-semibold">Nama Lokasi</span>
                          <input className={field} required minLength={2} maxLength={120} value={editingLocation.name} onChange={e=>setEditingLocation({...editingLocation,name:e.target.value})}/>
                          </label>
                          <label className="block space-y-1">
                            <span className="text-sm font-semibold">Jenis Lokasi</span>
                            <select className={field} value={editingLocation.type} onChange={e=>setEditingLocation({...editingLocation,type:e.target.value as Location["type"]})}>
                              <option value="STORE">Toko</option>
                              <option value="WAREHOUSE">Gudang</option>{salesFeaturesEnabled&&<option value="SALES_AGENT">Stok Sales</option>}</select>
                          </label>
                          <div className="flex flex-wrap gap-2">{editingLocation&&<button type="button" disabled={busy||readOnly} onClick={()=>void lockLocation(editingLocation)} className="min-h-11 rounded-xl border border-amber-300 px-4 text-sm font-semibold text-amber-800">{editingLocation.is_locked?"Buka kunci":"Kunci sementara"}</button>}<button type="submit" disabled={busy||readOnly} aria-busy={busy} className="min-h-11 rounded-xl bg-[#102b5c] px-4 text-sm font-semibold text-white">{busy?"Menyimpan...":"Simpan Perubahan"}</button>
                            <button type="button" disabled={busy} onClick={()=>setEditingLocation(null)} className="min-h-11 rounded-xl border px-4 text-sm font-semibold">Batal</button>
                          </div>
                        </form>}</Modal>
                      <Modal open={!!deactivateUser} onClose={()=>setDeactivateUser(null)} title="Nonaktifkan Akun Karyawan" className="max-w-lg">{deactivateUser&&<div className="space-y-3">
                          <p className="text-sm text-slate-700">Nonaktifkan akun <b>{deactivateUser.name}</b>? Akun tidak dapat digunakan untuk masuk, tetapi riwayat operasional tetap tersimpan.</p>
                          <div className="flex flex-wrap gap-2">
                            <button type="button" disabled={busy||readOnly} onClick={async()=>{const ok=await patchUser(deactivateUser.id,{is_active:false});if(ok)setDeactivateUser(null);}} className="min-h-11 rounded-xl bg-[#102b5c] px-4 text-sm font-semibold text-white">Nonaktifkan Akun</button>
                            <button type="button" disabled={busy} onClick={()=>setDeactivateUser(null)} className="min-h-11 rounded-xl border px-4 text-sm font-semibold">Batal</button>
                          </div>
                        </div>}</Modal>
                      <Modal open={!!deletingUser} onClose={()=>{setDeletingUser(null);setDeleteConflict("");}} title="Hapus Akun Karyawan" className="max-w-lg">{deletingUser&&<div className="space-y-3">
                          <p className="text-sm text-slate-700">Hapus permanen akun <b>{deletingUser.name}</b>? Email akun akan dapat digunakan kembali.</p>{deleteConflict&&<div role="alert" className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                            <p>{deleteConflict}</p>
                            <button type="button" disabled={busy||readOnly} onClick={async()=>{const ok=await patchUser(deletingUser.id,{is_active:false});if(ok){setDeletingUser(null);setDeleteConflict("");}}} className="min-h-11 rounded-xl bg-[#102b5c] px-4 text-sm font-semibold text-white">Nonaktifkan Akun</button>
                          </div>}<div className="flex flex-wrap gap-2">
                            <button type="button" disabled={busy||readOnly} onClick={()=>void deleteEmployee()} className="min-h-11 rounded-xl bg-rose-700 px-4 text-sm font-semibold text-white">{busy?"Memproses...":"Hapus Permanen"}</button>
                            <button type="button" disabled={busy} onClick={()=>{setDeletingUser(null);setDeleteConflict("");}} className="min-h-11 rounded-xl border px-4 text-sm font-semibold">Batal</button>
                          </div>
                        </div>}</Modal>
                      <Modal open={!!deletingLocation} onClose={()=>setDeletingLocation(null)} title="Hapus Lokasi" className="max-w-lg">{deletingLocation&&<div className="space-y-3">
                          <p className="text-sm text-slate-700">Hapus lokasi <b>{deletingLocation.name}</b>?</p>
                          <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Lokasi hanya dapat dihapus jika tidak memiliki transaksi, retur, stok, riwayat pergerakan stok, atau karyawan yang ditugaskan. Jika masih digunakan, penghapusan akan ditolak dan data tetap aman.</p>
                          <div className="flex flex-wrap gap-2">
                            <button type="button" disabled={busy||readOnly} onClick={()=>void deleteLocation()} className="min-h-11 rounded-xl bg-rose-700 px-4 text-sm font-semibold text-white">{busy?"Memproses...":"Hapus Lokasi"}</button>
                            <button type="button" disabled={busy} onClick={()=>setDeletingLocation(null)} className="min-h-11 rounded-xl border px-4 text-sm font-semibold">Batal</button>
                          </div>
                        </div>}</Modal>
                    </div>
                  </div>;
                  }
                  