import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Eye, EyeOff } from "lucide-react";
import { supabase, supabaseConfigError } from "./lib/supabase";
import { apiFetch } from "./lib/api";
import { offlineDb, type OfflineTx } from "./lib/offlineDb";
import { labelRole, labelSubscription } from "./lib/labels";
import AuthPage from "./pages/AuthPage";
import LandingPage from "./pages/LandingPage";
import AdminPage from "./pages/AdminPage";
import PosView from "./components/PosView";
import WarehouseView from "./components/WarehouseView";
import WarehouseOperationsView from "./components/WarehouseOperationsView";
import TransactionsView from "./components/TransactionsView";
import TeamLocationsView from "./components/TeamLocationsView";
import BusinessBrandingSettings from "./components/BusinessBrandingSettings";
import OwnerDashboard from "./components/OwnerDashboard";
import RoleOperationsView from "./components/RoleOperationsView";

interface ApiResponse<T> { message?: string; data?: T; }
interface MeData {
  tenant: { id: string; business_name: string; logo_url: string | null };
  user: { id: string; name: string; role: string; assigned_location_id?: string | null };
  location: { id?: string; name: string } | null;
  access: { read_only: boolean };
  subscription?: { current_period_end?: string; status?: string };
}
type Tab = "HOME" | "POS" | "TX" | "WH" | "WOPS" | "TEAM" | "OPS";

export default function App() {
  const isAdminPath = window.location.pathname === "/admin" || window.location.pathname.startsWith("/admin/");
  const [session,setSession] = useState<unknown>(null);
  const [authMode,setAuthMode] = useState<"login"|"register"|null>(null);
  const [passwordRecovery,setPasswordRecovery]=useState(false);
  const [newPassword,setNewPassword]=useState("");
  const [confirmPassword,setConfirmPassword]=useState("");
  const [showNewPassword,setShowNewPassword]=useState(false);
  const [showConfirmPassword,setShowConfirmPassword]=useState(false);
  const [recoveryMessage,setRecoveryMessage]=useState("");
  const [recoveryLoading,setRecoveryLoading]=useState(false);
  const [me,setMe] = useState<MeData|null>(null);
  const [profileLoading,setProfileLoading] = useState(false);
  const [profileError,setProfileError] = useState("");
  const [tab,setTab] = useState<Tab>("POS");
  const [offlineRows,setOfflineRows] = useState<OfflineTx[]>([]);
  const [syncBusy,setSyncBusy] = useState(false);
  const [isOnline,setIsOnline] = useState(navigator.onLine);
  const syncingRef = useRef(false);
  const refreshOfflineRows = useCallback(async()=>setOfflineRows(await offlineDb.offlineTxs.orderBy("created_at").toArray()),[]);
  const loadProfile = useCallback(async()=>{
    setProfileLoading(true);setProfileError("");
    try {
      const result = await apiFetch<ApiResponse<MeData>>("/api/me");
      if (!result.ok) throw new Error(result.data.message || "Profil usaha gagal dimuat.");
      setMe(result.data.data ?? null);
      if (result.data.data?.user.role === "OWNER") setTab("HOME");
      if (!result.data.data) throw new Error("Data profil usaha tidak tersedia.");
    } catch(error) {
      setMe(null);setProfileError(error instanceof Error?error.message:"Profil usaha gagal dimuat.");
    } finally { setProfileLoading(false); }
  },[]);
  const syncOfflineQueue = useCallback(async()=>{
    if(!session||!navigator.onLine||syncingRef.current)return;
    syncingRef.current=true;setSyncBusy(true);
    try {
      const pending=await offlineDb.offlineTxs.where("status").equals("PENDING").sortBy("created_at");
      for(const row of pending){
        if(!row.id)continue;
        try {
          const res=await apiFetch<ApiResponse<unknown>>("/api/transactions/checkout",{method:"POST",body:JSON.stringify(row.payload)});
          if(res.ok)await offlineDb.offlineTxs.delete(row.id);
          else if([400,403,404,423].includes(res.status))await offlineDb.offlineTxs.update(row.id,{status:"FAILED",error_message:res.data.message||"Transaksi ditolak server."});
          else if(res.status===0)break;
        } catch { break; }
      }
    } finally { syncingRef.current=false;setSyncBusy(false);await refreshOfflineRows(); }
  },[session,refreshOfflineRows]);
  useEffect(()=>{
    const onOnline=()=>setIsOnline(true);
    const onOffline=()=>setIsOnline(false);
    window.addEventListener("online",onOnline);
    window.addEventListener("offline",onOffline);
    return()=>{window.removeEventListener("online",onOnline);window.removeEventListener("offline",onOffline);};
  },[]);
  useEffect(()=>{
    if(supabaseConfigError)return;
    void supabase.auth.getSession().then(({data})=>setSession(data.session));
    const {data:sub}=supabase.auth.onAuthStateChange((event,current)=>{setSession(current);setMe(null);setProfileError("");if(event==="PASSWORD_RECOVERY")setPasswordRecovery(true);});
    return()=>sub.subscription.unsubscribe();
  },[]);
  useEffect(()=>{
    if(!session||isAdminPath)return;
    void loadProfile();void refreshOfflineRows();
    const online=()=>{void syncOfflineQueue();};
    window.addEventListener("online",online);
    return()=>window.removeEventListener("online",online);
  },[session,isAdminPath,loadProfile,refreshOfflineRows,syncOfflineQueue]);
  useEffect(()=>{if(session&&navigator.onLine)void syncOfflineQueue();},[session,syncOfflineQueue]);
  async function handlePasswordRecovery(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();setRecoveryMessage("");
    if(newPassword.length<8){setRecoveryMessage("Kata sandi minimal 8 karakter.");return;}
    if(newPassword!==confirmPassword){setRecoveryMessage("Konfirmasi kata sandi tidak sama.");return;}
    setRecoveryLoading(true);
    try {const {error}=await supabase.auth.updateUser({password:newPassword});if(error)throw error;setPasswordRecovery(false);setNewPassword("");setConfirmPassword("");window.history.replaceState({},document.title,window.location.pathname);window.location.assign(isAdminPath?"/admin":"/");}
    catch(error){setRecoveryMessage(error instanceof Error?error.message:"Gagal memperbarui kata sandi.");}
    finally{setRecoveryLoading(false);}
  }
  if(supabaseConfigError)return <main className="grid min-h-screen place-items-center bg-slate-50 p-6"><div role="alert" className="w-full max-w-lg rounded-2xl border border-red-200 bg-white p-6 shadow-sm"><h1 className="mb-2 text-lg font-bold text-slate-900">JalurStok belum siap</h1><p className="text-sm leading-6 text-red-700">{supabaseConfigError}</p></div></main>;
  if(passwordRecovery)return <main className="grid min-h-screen place-items-center bg-slate-50 p-4"><form onSubmit={handlePasswordRecovery} className="w-full max-w-md space-y-4 rounded-2xl border bg-white p-6 shadow-sm"><img src="/logo/jalurstok-logo-tagline.svg" alt="JalurStok" className="mx-auto h-auto w-full max-w-[260px]"/><div><h1 className="text-xl font-bold text-slate-900">Atur Kata Sandi Baru</h1><p className="mt-1 text-sm text-slate-600">Gunakan kata sandi minimal 8 karakter.</p></div><label className="block space-y-1"><span className="text-sm font-medium">Kata sandi baru</span><span className="relative block"><input required minLength={8} maxLength={72} autoComplete="new-password" type={showNewPassword?"text":"password"} value={newPassword} onChange={e=>setNewPassword(e.target.value)} className="w-full rounded-lg border px-3 py-3 pr-12"/><button type="button" aria-label={showNewPassword?"Sembunyikan kata sandi":"Tampilkan kata sandi"} onClick={()=>setShowNewPassword(v=>!v)} className="absolute inset-y-0 right-3 text-slate-500">{showNewPassword?<EyeOff size={19}/>:<Eye size={19}/>}</button></span></label><label className="block space-y-1"><span className="text-sm font-medium">Konfirmasi kata sandi</span><span className="relative block"><input required minLength={8} maxLength={72} autoComplete="new-password" type={showConfirmPassword?"text":"password"} value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} className="w-full rounded-lg border px-3 py-3 pr-12"/><button type="button" aria-label={showConfirmPassword?"Sembunyikan konfirmasi":"Tampilkan konfirmasi"} onClick={()=>setShowConfirmPassword(v=>!v)} className="absolute inset-y-0 right-3 text-slate-500">{showConfirmPassword?<EyeOff size={19}/>:<Eye size={19}/>}</button></span></label>{recoveryMessage&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{recoveryMessage}</p>}<button disabled={recoveryLoading} className="w-full rounded-lg bg-[#102b5c] py-3 text-sm font-semibold text-white disabled:opacity-50">{recoveryLoading?"Menyimpan...":"Simpan Kata Sandi Baru"}</button></form></main>;
  if(isAdminPath)return <AdminPage/>;
  if(!session&&!isAdminPath&&authMode===null)return <LandingPage onLogin={()=>setAuthMode("login")} onRegister={()=>setAuthMode("register")}/>;
  if(!session)return <AuthPage initialMode={authMode??"login"} onBack={!isAdminPath?()=>setAuthMode(null):undefined}/>;
  if(profileLoading&&!me)return <main className="grid min-h-screen place-items-center bg-slate-50 p-4"><div className="w-full max-w-md animate-pulse space-y-3 rounded-2xl border bg-white p-6"><div className="h-10 w-48 rounded bg-slate-200"/><div className="h-4 w-64 rounded bg-slate-100"/><div className="h-32 rounded-xl bg-slate-100"/></div></main>;
  if(profileError||!me)return <main className="grid min-h-screen place-items-center bg-slate-50 p-4"><section className="w-full max-w-md space-y-3 rounded-2xl border border-red-200 bg-white p-6"><h1 className="text-lg font-bold text-slate-900">Profil usaha belum tersedia</h1><p role="alert" className="text-sm text-red-700">{profileError||"Data profil tidak ditemukan."}</p><button onClick={()=>void loadProfile()} className="w-full rounded-lg bg-[#102b5c] px-4 py-2.5 text-sm font-semibold text-white">Coba Lagi</button><button onClick={()=>void supabase.auth.signOut()} className="w-full rounded-lg border px-4 py-2.5 text-sm">Keluar</button></section></main>;

  const role=me.user.role;
  const canWh=["OWNER","WAREHOUSE_ADMIN"].includes(role);
  const isOwner=role==="OWNER";
  const days=me.subscription?.current_period_end?Math.max(0,Math.ceil((new Date(me.subscription.current_period_end).getTime()-Date.now())/86400000)):null;
  const pendingCount=offlineRows.filter(r=>r.status==="PENDING").length;
  const failedRows=offlineRows.filter(r=>r.status==="FAILED");
  const nav:{id:Tab;label:string;icon:string}[]=[
    ...(isOwner?[{id:"HOME" as const,label:"Dasbor",icon:"⌂"},{id:"WOPS" as const,label:"Semua Stok",icon:"▥"},{id:"TX" as const,label:"Penjualan",icon:"◷"},{id:"TEAM" as const,label:"Kelola User",icon:"♙"},{id:"POS" as const,label:"Kasir",icon:"▣"}]:[]),
    ...(!isOwner&&role==="CASHIER"?[{id:"POS" as const,label:"Kasir",icon:"▣"},{id:"OPS" as const,label:"Shift",icon:"◷"},{id:"TX" as const,label:"Riwayat",icon:"▤"}]:[]),
    ...(!isOwner&&role==="SALES"?[{id:"POS" as const,label:"Penjualan",icon:"▣"},{id:"OPS" as const,label:"Stok & Setoran",icon:"◷"},{id:"TX" as const,label:"Riwayat",icon:"▤"}]:[]),
    ...(!isOwner&&!["CASHIER","SALES"].includes(role)?[{id:"POS" as const,label:"Kasir",icon:"▣"},{id:"TX" as const,label:"Riwayat",icon:"◷"}]:[]),
    ...(canWh?[{id:"WH" as const,label:"Gudang",icon:"▤"},...(!isOwner?[{id:"WOPS" as const,label:"Operasional",icon:"▥"}]:[])]:[])
  ];
  return <div className="min-h-screen bg-slate-50 pb-24 md:pb-6">
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 shadow-sm backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3"><img src="/logo/jalurstok-logo.svg" alt="JalurStok" className="h-10 w-auto max-w-[150px] object-contain"/><div className="min-w-0 border-l pl-3"><p className="truncate text-sm font-bold text-slate-900">{me.tenant.business_name}</p><p className="truncate text-xs text-slate-500">{me.user.name} · {labelRole(role)} · {me.location?.name||"Semua Lokasi"}</p></div></div>
        <div className="flex items-center gap-2"><span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${isOnline?"bg-emerald-50 text-emerald-700":"bg-amber-100 text-amber-900"}`}>{isOnline?"● Online":"● Offline"}</span>{days!==null&&<span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${days<=1?"bg-red-100 text-red-800":days<=3?"bg-amber-100 text-amber-900":"bg-blue-50 text-blue-800"}`}>{labelSubscription(me.subscription?.status)} · {days} hari</span>}<button onClick={()=>void supabase.auth.signOut()} className="rounded-lg border px-3 py-2 text-xs font-semibold text-slate-700">Keluar</button></div>
      </div>
      <nav className="mx-auto hidden max-w-7xl gap-1 px-4 pb-2 md:flex">{nav.map(item=><button key={item.id} onClick={()=>setTab(item.id)} className={`rounded-lg px-4 py-2 text-sm font-semibold ${tab===item.id?"bg-[#102b5c] text-white":"text-slate-600 hover:bg-slate-100"}`}>{item.label}</button>)}</nav>
    </header>
    <main className="mx-auto max-w-7xl space-y-4 px-3 py-4 sm:px-4">
      {isOwner&&<BusinessBrandingSettings businessName={me.tenant.business_name} logoUrl={me.tenant.logo_url} onNameSaved={(businessName)=>setMe((current)=>current?{...current,tenant:{...current.tenant,business_name:businessName}}:current)} onLogoSaved={(logoUrl)=>setMe((current)=>current?{...current,tenant:{...current.tenant,logo_url:logoUrl}}:current)}/>}
      {(pendingCount>0||failedRows.length>0)&&<section className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3" aria-live="polite"><div className="flex flex-wrap items-center justify-between gap-2"><div><b className="text-sm text-amber-950">Antrean offline</b><p className="text-xs text-amber-900">{pendingCount} menunggu · {failedRows.length} gagal</p></div><button type="button" onClick={()=>void syncOfflineQueue()} disabled={syncBusy||!navigator.onLine||pendingCount===0} className="rounded-lg bg-[#102b5c] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{syncBusy?"Menyinkronkan...":"Sinkronkan Sekarang"}</button></div>{failedRows.map(row=><div key={row.id} className="flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-white p-2"><p className="min-w-0 text-xs text-red-700">{row.error_message||row.offline_sync_id}</p><button type="button" onClick={async()=>{if(row.id)await offlineDb.offlineTxs.delete(row.id);await refreshOfflineRows();}} className="shrink-0 rounded border px-3 py-1.5 text-xs text-red-700">Hapus</button></div>)}</section>}
      {me.access.read_only&&<div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">Masa aktif berakhir — akun dalam mode hanya baca.</div>}
      {tab==="HOME"&&isOwner&&<OwnerDashboard onNavigate={setTab}/>}
      {tab==="OPS"&&(role==="CASHIER"||role==="SALES")&&<RoleOperationsView role={role} readOnly={me.access.read_only}/>}
      {tab==="POS"&&<PosView businessName={me.tenant.business_name} businessLogoUrl={me.tenant.logo_url} subscriptionStatus={me.subscription?.status??""} readOnly={me.access.read_only} role={role} assignedLocationId={me.user.assigned_location_id??me.location?.id??null}/>}
      {tab==="WH"&&canWh&&<WarehouseView readOnly={me.access.read_only}/>}
      {tab==="WOPS"&&canWh&&<WarehouseOperationsView readOnly={me.access.read_only}/>}
      {tab==="TX"&&<TransactionsView businessName={me.tenant.business_name} role={role}/>}
      {tab==="TEAM"&&isOwner&&<TeamLocationsView readOnly={me.access.read_only}/>}
    </main>
    <nav aria-label="Navigasi utama" className="fixed inset-x-0 bottom-0 z-40 grid border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_rgba(15,23,42,.08)] md:hidden" style={{gridTemplateColumns:`repeat(${nav.length},minmax(0,1fr))`}}>{nav.map(item=><button key={item.id} onClick={()=>setTab(item.id)} className={`flex min-h-16 flex-col items-center justify-center gap-1 px-1 text-[11px] font-semibold ${tab===item.id?"text-[#102b5c]":"text-slate-500"}`}><span className="text-lg">{item.icon}</span><span>{item.label}</span></button>)}</nav>
  </div>;
}
