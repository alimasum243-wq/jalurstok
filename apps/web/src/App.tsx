import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Eye, EyeOff, LayoutDashboard, ShoppingCart, Package, Receipt, Users, Warehouse, ClipboardList, History, X, MoreHorizontal, LogOut } from "lucide-react";
import { supabase, supabaseConfigError } from "./lib/supabase";
import { apiFetch } from "./lib/api";
import { offlineDb, type OfflineTx } from "./lib/offlineDb";
import { labelRole, labelSubscription, labelPlan } from "./lib/labels";
import { openWhatsAppRenewal } from "./lib/whatsapp";
import AuthPage from "./pages/AuthPage";
import LandingPage from "./pages/LandingPage";
import AdminPage from "./pages/AdminPage";
import PosView from "./components/PosView";
import WarehouseView from "./components/WarehouseView";
import WarehouseOperationsView from "./components/WarehouseOperationsView";
import TransactionsView from "./components/TransactionsView";
import TeamLocationsView from "./components/TeamLocationsView";
import OwnerDashboard from "./components/OwnerDashboard";
import RoleOperationsView from "./components/RoleOperationsView";
import AuditLogsView from "./components/AuditLogsView";
import BugReportButton from "./components/BugReportButton";

interface ApiResponse<T> { message?: string; data?: T; }
interface MeData {
  tenant: { id: string; business_name: string; logo_url: string | null };
  user: { id: string; name: string; email?: string; role: string; assigned_location_id?: string | null };
  location: { id?: string; name: string } | null;
  access: { read_only: boolean };
  subscription?: { current_period_end?: string; status?: string; plan_id?: string };
}
type Tab = "HOME" | "POS" | "TX" | "WH" | "WOPS" | "TEAM" | "OPS" | "AUDIT";

export default function App() {
  const isAdminPath = window.location.pathname === "/admin" || window.location.pathname.startsWith("/admin/");
  const [session,setSession] = useState<unknown>(null);
  const [authLoading,setAuthLoading] = useState(true);
  const [idleWarningSeconds,setIdleWarningSeconds] = useState<number|null>(null);
  const lastActivityRef = useRef(Date.now());
  const idleLogoutStartedRef = useRef(false);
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
  const [signOutLoading,setSignOutLoading] = useState(false);
  const [signOutError,setSignOutError] = useState("");
  const [tab,setTab] = useState<Tab>("POS");
  const [menuOpen,setMenuOpen] = useState(false);
  const [warehouseInitialTab,setWarehouseInitialTab] = useState<"products"|"inbound">("products");
  const [offlineRows,setOfflineRows] = useState<OfflineTx[]>([]);
  const [syncBusy,setSyncBusy] = useState(false);
  const [isOnline,setIsOnline] = useState(navigator.onLine);
  const syncingRef = useRef(false);
  const refreshOfflineRows = useCallback(async()=>{
    const tenantId = me?.tenant.id;
    if (!tenantId) { setOfflineRows([]); return; }
    const rows = await offlineDb.offlineTxs.where("tenant_id").equals(tenantId).sortBy("created_at");
    setOfflineRows(rows);
  },[me?.tenant.id]);
  const onSyncCompleted = useCallback(()=>{
    void refreshOfflineRows();
  },[refreshOfflineRows]);
  const handleSignOut = useCallback(async()=>{
    if(signOutLoading)return;
    setSignOutLoading(true);
    setSignOutError("");
    try {
      const {error} = await supabase.auth.signOut({scope:"local"});
      if(error)throw error;
      setSession(null);
      setMe(null);
      setProfileError("");
      setOfflineRows([]);
      setAuthMode(null);
      try {
        await Promise.all([offlineDb.products.clear(), offlineDb.locations.clear()]);
      } catch {
        // Cache cleanup must never prevent the authenticated session from ending.
      }
      window.location.replace("/");
    } catch(error) {
      setSignOutError(error instanceof Error?error.message:"Gagal keluar dari akun. Coba kembali.");
    } finally {
      setSignOutLoading(false);
    }
  },[signOutLoading]);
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
  const navigateDashboard = useCallback((target: "WOPS" | "TX" | "TEAM" | "WH" | "WH_INBOUND" | "POS" | "AUDIT") => {
    if (target === "WH_INBOUND") { setWarehouseInitialTab("inbound"); setTab("WH"); return; }
    if (target === "WH") setWarehouseInitialTab("products");
    setTab(target);
  }, []);
  const syncOfflineQueue = useCallback(async()=>{
    const tenantId = me?.tenant.id;
    if(!session||!tenantId||!navigator.onLine||syncingRef.current)return;
    syncingRef.current=true;setSyncBusy(true);
    let didSync = false;
    try {
      const pending=await offlineDb.offlineTxs.where("tenant_id").equals(tenantId).and(row=>row.status==="PENDING").sortBy("created_at");
      for(const row of pending){
        if(!row.id)continue;
        try {
          const res=await apiFetch<ApiResponse<unknown>>("/api/transactions/checkout",{method:"POST",body:JSON.stringify(row.payload)});
          if(res.ok) {
            // A 2xx response is final, including an idempotent duplicate replay.
            await offlineDb.offlineTxs.delete(row.id);
            didSync = true;
          } else if(res.status>=400 && res.status<500 && ![408,429].includes(res.status)) {
            await offlineDb.offlineTxs.update(row.id,{
              status:"FAILED",
              error_message:res.data.message||`Transaksi ditolak server (HTTP ${res.status}).`
            });
          } else {
            // Network errors, timeouts, 408/429 and 5xx remain PENDING for retry.
            break;
          }
        } catch(error) {
          // TypeError (fetch/network) and timeout exceptions are retryable.
          if(error instanceof TypeError || (error instanceof DOMException && error.name==="TimeoutError")) break;
          break;
        }
      }
    } finally {
      syncingRef.current=false;
      setSyncBusy(false);
      await refreshOfflineRows();
      if (didSync) window.dispatchEvent(new Event("jalurstok:offline-sync-completed"));
    }
  },[session,me?.tenant.id,refreshOfflineRows]);
  useEffect(()=>{
    const onOnline=()=>setIsOnline(true);
    const onOffline=()=>setIsOnline(false);
    window.addEventListener("online",onOnline);
    window.addEventListener("offline",onOffline);
    return()=>{window.removeEventListener("online",onOnline);window.removeEventListener("offline",onOffline);};
  },[]);
  useEffect(()=>{
    if(supabaseConfigError){setAuthLoading(false);return;}
    let mounted=true;
    void supabase.auth.getSession().then(({data,error})=>{
      if(!mounted)return;
      if(error)console.error("Gagal memulihkan sesi:",error);
      setSession(data.session);
    }).catch(error=>{
      if(mounted)console.error("Gagal memuat sesi:",error);
    }).finally(()=>{if(mounted)setAuthLoading(false);});
    const {data:sub}=supabase.auth.onAuthStateChange((event,current)=>{
      setSession(current);setMe(null);setProfileError("");
      if(event==="PASSWORD_RECOVERY")setPasswordRecovery(true);
    });
    return()=>{mounted=false;sub.subscription.unsubscribe();};
  },[]);

  useEffect(()=>{
    if(!session||passwordRecovery)return;
    const storageKey="jalurstok:last-activity";
    const idleLimit=12*60*60*1000;
    const warningLimit=5*60*1000;
    const readLastActivity=()=>{
      try{
        const stored=Number(localStorage.getItem(storageKey));
        if(Number.isFinite(stored)&&stored>0)return stored;
      }catch{/* Storage may be unavailable; use this tab's activity clock. */}
      return lastActivityRef.current;
    };
    const writeActivity=()=>{
      const now=Date.now();
      lastActivityRef.current=now;
      try{localStorage.setItem(storageKey,String(now));}catch{/* In-memory fallback remains active. */}
      setIdleWarningSeconds(null);
    };
    const onActivity=()=>{
      if(Date.now()-lastActivityRef.current>30_000)writeActivity();
    };
    const onStorage=(event:StorageEvent)=>{
      if(event.key===storageKey&&event.newValue){
        const next=Number(event.newValue);
        if(Number.isFinite(next)&&next>lastActivityRef.current){
          lastActivityRef.current=next;
          setIdleWarningSeconds(null);
        }
      }
    };
    const checkIdle=()=>{
      const elapsed=Math.max(0,Date.now()-readLastActivity());
      const remaining=idleLimit-elapsed;
      if(remaining<=0&&!idleLogoutStartedRef.current){
        idleLogoutStartedRef.current=true;
        void (async()=>{
          const {error}=await supabase.auth.signOut({scope:"local"});
          if(error){
            idleLogoutStartedRef.current=false;
            setIdleWarningSeconds(0);
            return;
          }
          setSession(null);setMe(null);setOfflineRows([]);setAuthMode("login");
          try{localStorage.removeItem(storageKey);}catch{/* Ignore unavailable storage. */}
        })();
        return;
      }
      setIdleWarningSeconds(remaining<=warningLimit?Math.max(0,Math.ceil(remaining/1000)):null);
    };
    try{
      const stored=Number(localStorage.getItem(storageKey));
      if(Number.isFinite(stored)&&stored>0)lastActivityRef.current=stored;
      else writeActivity();
    }catch{lastActivityRef.current=Date.now();}
    const activityEvents=["pointerdown","keydown","touchstart","scroll","click"];
    activityEvents.forEach(name=>window.addEventListener(name,onActivity,{passive:true}));
    window.addEventListener("storage",onStorage);
    const interval=window.setInterval(checkIdle,15_000);
    const onVisible=()=>{if(document.visibilityState==="visible")checkIdle();};
    document.addEventListener("visibilitychange",onVisible);
    checkIdle();
    return()=>{
      window.clearInterval(interval);
      activityEvents.forEach(name=>window.removeEventListener(name,onActivity));
      window.removeEventListener("storage",onStorage);
      document.removeEventListener("visibilitychange",onVisible);
      idleLogoutStartedRef.current=false;
    };
  },[session,passwordRecovery]);
  useEffect(()=>{
    if(!session||isAdminPath)return;
    void loadProfile();void refreshOfflineRows();
    const online=()=>{void syncOfflineQueue();};
    window.addEventListener("online",online);
    return()=>window.removeEventListener("online",online);
  },[session,isAdminPath,loadProfile,refreshOfflineRows,syncOfflineQueue]);
  useEffect(()=>{if(session&&me&&navigator.onLine)void syncOfflineQueue();},[session,me,syncOfflineQueue]);
  useEffect(()=>{
    if (!session || !me || !offlineRows.some((row)=>row.status==="PENDING")) return;
    const retry = window.setInterval(()=>{
      if (offlineRows.some((row)=>row.status==="PENDING") && navigator.onLine && !syncingRef.current) void syncOfflineQueue();
    },45000);
    return ()=>window.clearInterval(retry);
  },[session,me,offlineRows,syncOfflineQueue]);
  async function handlePasswordRecovery(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();setRecoveryMessage("");
    if(newPassword.length<6){setRecoveryMessage("Kata sandi minimal 6 karakter.");return;}
    if(newPassword!==confirmPassword){setRecoveryMessage("Konfirmasi kata sandi tidak sama.");return;}
    setRecoveryLoading(true);
    try {const {error}=await supabase.auth.updateUser({password:newPassword});if(error)throw error;setPasswordRecovery(false);setNewPassword("");setConfirmPassword("");window.history.replaceState({},document.title,window.location.pathname);window.location.assign(isAdminPath?"/admin":"/");}
    catch(error){setRecoveryMessage(error instanceof Error?error.message:"Gagal memperbarui kata sandi.");}
    finally{setRecoveryLoading(false);}
  }
  if(authLoading)return <main className="grid min-h-screen place-items-center bg-slate-50 p-4"><div role="status" aria-live="polite" className="w-full max-w-sm space-y-3 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"><img src="/logo/jalurstok-logo.svg" alt="JalurStok" className="mx-auto h-10 w-auto"/><div className="h-3 animate-pulse rounded bg-slate-100"/><div className="h-3 w-2/3 animate-pulse rounded bg-slate-100"/><p className="text-center text-sm text-slate-500">Memeriksa sesi...</p></div></main>;
  if(supabaseConfigError)return <main className="grid min-h-screen place-items-center bg-slate-50 p-6"><div role="alert" className="w-full max-w-lg rounded-2xl border border-red-200 bg-white p-6 shadow-sm"><h1 className="mb-2 text-lg font-bold text-slate-900">JalurStok belum siap</h1><p className="text-sm leading-6 text-red-700">{supabaseConfigError}</p></div></main>;
  if(passwordRecovery)return <main className="grid min-h-screen place-items-center bg-slate-50 p-4"><form onSubmit={handlePasswordRecovery} className="w-full max-w-md space-y-4 rounded-2xl border bg-white p-6 shadow-sm"><img src="/logo/jalurstok-logo-tagline.svg" alt="JalurStok" className="mx-auto h-auto w-full max-w-[260px]"/><div><h1 className="text-xl font-bold text-slate-900">Atur Kata Sandi Baru</h1><p className="mt-1 text-sm text-slate-600">Gunakan kata sandi minimal 6 karakter.</p></div><label className="block space-y-1"><span className="text-sm font-medium">Kata sandi baru</span><span className="relative block"><input required minLength={6} maxLength={72} autoComplete="new-password" type={showNewPassword?"text":"password"} value={newPassword} onChange={e=>setNewPassword(e.target.value)} className="w-full rounded-lg border px-3 py-3 pr-12"/><button type="button" aria-label={showNewPassword?"Sembunyikan kata sandi":"Tampilkan kata sandi"} onClick={()=>setShowNewPassword(v=>!v)} className="absolute inset-y-0 right-3 text-slate-500">{showNewPassword?<EyeOff size={19}/>:<Eye size={19}/>}</button></span></label><label className="block space-y-1"><span className="text-sm font-medium">Konfirmasi kata sandi</span><span className="relative block"><input required minLength={6} maxLength={72} autoComplete="new-password" type={showConfirmPassword?"text":"password"} value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} className="w-full rounded-lg border px-3 py-3 pr-12"/><button type="button" aria-label={showConfirmPassword?"Sembunyikan konfirmasi":"Tampilkan konfirmasi"} onClick={()=>setShowConfirmPassword(v=>!v)} className="absolute inset-y-0 right-3 text-slate-500">{showConfirmPassword?<EyeOff size={19}/>:<Eye size={19}/>}</button></span></label>{recoveryMessage&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{recoveryMessage}</p>}<button disabled={recoveryLoading} className="w-full rounded-lg bg-[#102b5c] py-3 text-sm font-semibold text-white disabled:opacity-50">{recoveryLoading?"Menyimpan...":"Simpan Kata Sandi Baru"}</button></form></main>;
  if(isAdminPath)return <AdminPage/>;
  if(!session&&!isAdminPath&&authMode===null)return <LandingPage onLogin={()=>setAuthMode("login")} onRegister={()=>setAuthMode("register")}/>;
  if(!session)return <AuthPage initialMode={authMode??"login"} onBack={!isAdminPath?()=>setAuthMode(null):undefined}/>;
  if(profileLoading&&!me)return <main className="grid min-h-screen place-items-center bg-slate-50 p-4"><div className="w-full max-w-md animate-pulse space-y-3 rounded-2xl border bg-white p-6"><div className="h-10 w-48 rounded bg-slate-200"/><div className="h-4 w-64 rounded bg-slate-100"/><div className="h-32 rounded-xl bg-slate-100"/></div></main>;
  if(profileError||!me)return <main className="grid min-h-screen place-items-center bg-slate-50 p-4"><section className="w-full max-w-md space-y-3 rounded-2xl border border-red-200 bg-white p-6 shadow-sm"><h1 className="text-lg font-bold text-slate-900">Profil usaha belum tersedia</h1><p role="alert" className="text-sm text-red-700">{profileError||"Data profil tidak ditemukan."}</p><p className="text-sm leading-6 text-slate-600">Sesi akun sudah dikenali, tetapi akun ini belum aktif atau belum terhubung ke profil usaha. Hubungi pemilik usaha atau pengelola JalurStok jika masalah berlanjut.</p>{signOutError&&<p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">Keluar gagal: {signOutError}</p>}<button type="button" onClick={()=>void loadProfile()} disabled={profileLoading||signOutLoading} className="min-h-11 w-full rounded-xl bg-[#102b5c] px-4 text-sm font-semibold text-white disabled:opacity-50">{profileLoading?"Memeriksa...":"Coba Lagi"}</button><button type="button" onClick={()=>void handleSignOut()} disabled={signOutLoading} className="min-h-11 w-full rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 disabled:opacity-50">{signOutLoading?"Mengeluarkan...":"Keluar"}</button></section></main>;

  const role=me.user.role;
  const canWh=["OWNER","WAREHOUSE_ADMIN"].includes(role);
  const isOwner=role==="OWNER";
  const days=me.subscription?.current_period_end?Math.max(0,Math.ceil((new Date(me.subscription.current_period_end).getTime()-Date.now())/86400000)):null;
  const pendingCount=offlineRows.filter(r=>r.status==="PENDING").length;
  const failedRows=offlineRows.filter(r=>r.status==="FAILED");
  const nav:{id:Tab;label:string;icon:typeof LayoutDashboard;active?:Tab[]}[]=[
    ...(isOwner?[
      {id:"HOME" as const,label:"Dasbor",icon:LayoutDashboard},
      {id:"POS" as const,label:"Kasir",icon:ShoppingCart},
      {id:"WH" as const,label:"Stok",icon:Package,active:["WH","WOPS"] as Tab[]},
      {id:"TX" as const,label:"Laporan",icon:Receipt},
      {id:"TEAM" as const,label:"Tim",icon:Users}
    ]:[]),
    ...(!isOwner&&role==="CASHIER"?[
      {id:"POS" as const,label:"Kasir",icon:ShoppingCart},
      {id:"TX" as const,label:"Riwayat",icon:History}
    ]:[]),
    ...(!isOwner&&role==="SALES"?[
      {id:"POS" as const,label:"Penjualan",icon:ShoppingCart},
      {id:"OPS" as const,label:"Setoran",icon:ClipboardList},
      {id:"TX" as const,label:"Riwayat",icon:History}
    ]:[]),
    ...(!isOwner&&role==="WAREHOUSE_ADMIN"?[
      {id:"WH" as const,label:"Gudang",icon:Warehouse},
      {id:"WOPS" as const,label:"Operasional",icon:Package},
      {id:"TX" as const,label:"Riwayat",icon:History}
    ]:[])
  ];
  return <div className="min-h-screen bg-slate-50 pb-24 md:pb-6">
    {idleWarningSeconds!==null&&<section role="alert" aria-live="assertive" className="fixed inset-x-3 top-3 z-[60] mx-auto flex max-w-xl flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 shadow-lg"><div className="min-w-0"><p className="text-sm font-bold text-amber-950">Sesi akan berakhir karena tidak ada aktivitas</p><p className="text-sm text-amber-900">Otomatis keluar dalam {Math.floor(idleWarningSeconds/60)} menit {idleWarningSeconds%60} detik.</p></div><button type="button" onClick={()=>{const now=Date.now();lastActivityRef.current=now;try{localStorage.setItem("jalurstok:last-activity",String(now));}catch{/* Ignore unavailable storage. */}setIdleWarningSeconds(null);}} className="min-h-11 rounded-xl bg-[#102b5c] px-4 text-sm font-semibold text-white">Tetap Masuk</button></section>}
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 shadow-sm backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3"><img src="/logo/jalurstok-icon.svg" alt="JalurStok" className="h-9 w-9 shrink-0 object-contain sm:hidden"/><img src="/logo/jalurstok-logo.svg" alt="JalurStok" className="hidden h-10 w-auto max-w-[150px] shrink-0 object-contain sm:block"/>{me.tenant.logo_url&&<img src={me.tenant.logo_url} alt="" className="h-8 w-8 shrink-0 rounded-lg border border-slate-200 bg-white object-contain p-0.5"/>}<div className="min-w-0 border-l pl-2 sm:pl-3"><p className="truncate text-sm font-bold text-slate-900">{me.tenant.business_name}</p><p className="truncate text-xs text-slate-500">{me.user.name} · {labelRole(role)} · {me.location?.name||"Semua Lokasi"}</p></div></div>
        <div className="flex shrink-0 items-center gap-2"><span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${isOnline?"bg-emerald-50 text-emerald-700":"bg-amber-100 text-amber-900"}`}>{isOnline?"● Online":"● Offline"}</span>{days!==null&&<span className={`hidden rounded-full px-2.5 py-1 text-[11px] font-semibold sm:inline-flex ${days<=1?"bg-red-100 text-red-800":days<=3?"bg-amber-100 text-amber-900":"bg-blue-50 text-blue-800"}`}>{labelSubscription(me.subscription?.status)} · {days} hari</span>}{!isOwner&&<><BugReportButton compact/><button type="button" onClick={()=>void handleSignOut()} aria-label="Keluar" title="Keluar" className="grid min-h-10 min-w-10 place-items-center rounded-xl border border-slate-200 text-slate-600"><LogOut size={17}/></button></>}</div>
      </div>
      <nav className="mx-auto hidden max-w-7xl gap-1 px-4 pb-2 md:flex">{nav.map(item=><button key={item.id} onClick={()=>{if(item.id==="WH")setWarehouseInitialTab("products");setTab(item.id);}} aria-current={(item.active??[item.id]).includes(tab)?"page":undefined} className={"rounded-lg px-4 py-2 text-sm font-semibold "+((item.active??[item.id]).includes(tab)?"bg-[#102b5c] text-white":"text-slate-600 hover:bg-slate-100")}>{item.label}</button>)}{isOwner&&<><button onClick={()=>setTab("AUDIT")} aria-current={tab==="AUDIT"?"page":undefined} className={"rounded-lg px-4 py-2 text-sm font-semibold "+(tab==="AUDIT"?"bg-[#102b5c] text-white":"text-slate-600 hover:bg-slate-100")}>Riwayat Audit</button><BugReportButton compact/><button type="button" onClick={()=>setMenuOpen(value=>!value)} aria-expanded={menuOpen} className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">Menu ▾</button></>}</nav>
    </header>
    <main className="mx-auto max-w-7xl space-y-4 px-3 py-4 sm:px-4">
      
      {(pendingCount>0||failedRows.length>0)&&<section className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3" aria-live="polite"><div className="flex flex-wrap items-center justify-between gap-2"><div><b className="text-sm text-amber-950">Antrean offline</b><p className="text-xs text-amber-900">{pendingCount} menunggu · {failedRows.length} gagal</p></div><button type="button" onClick={()=>void syncOfflineQueue()} disabled={syncBusy||!navigator.onLine||pendingCount===0} className="rounded-lg bg-[#102b5c] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{syncBusy?"Menyinkronkan...":"Sinkronkan Sekarang"}</button></div>{failedRows.map(row=><div key={row.id} className="flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-white p-2"><p className="min-w-0 text-xs text-red-700">{row.error_message||row.offline_sync_id}</p><button type="button" onClick={async()=>{if(row.id)await offlineDb.offlineTxs.delete(row.id);await refreshOfflineRows();}} className="shrink-0 rounded border px-3 py-1.5 text-xs text-red-700">Hapus</button></div>)}</section>}
      {me.access.read_only&&<div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"><span>Masa aktif berakhir — akun dalam mode hanya baca.</span><button type="button" onClick={()=>openWhatsAppRenewal({businessName:me.tenant.business_name,ownerEmail:me.user.email??"",plan:labelPlan(me.subscription?.plan_id),status:labelSubscription(me.subscription?.status),remainingDays:days})} className="min-h-11 rounded-xl bg-[#102b5c] px-4 font-semibold text-white">Perpanjang / Aktifkan via WhatsApp</button></div>}
      {tab==="HOME"&&isOwner&&<OwnerDashboard onNavigate={navigateDashboard} businessName={me.tenant.business_name} ownerEmail={me.user.email??""} subscriptionStatus={me.subscription?.status??""} subscriptionPlan={me.subscription?.plan_id??"STARTER"} remainingDays={days}/> }
      {tab==="OPS"&&role==="SALES"&&<RoleOperationsView readOnly={me.access.read_only}/>}
      {tab==="POS"&&<PosView businessName={me.tenant.business_name} businessLogoUrl={me.tenant.logo_url} subscriptionStatus={me.subscription?.status??""} readOnly={me.access.read_only} tenantId={me.tenant.id} role={role} assignedLocationId={me.user.assigned_location_id??me.location?.id??null} onQueueUpdated={refreshOfflineRows} onSyncCompleted={onSyncCompleted}/ >}
      {(tab==="WH"||tab==="WOPS")&&canWh&&<div className="space-y-3">
        {isOwner&&<div className="inline-flex max-w-full rounded-xl border border-slate-200 bg-white p-1">
          <button type="button" onClick={()=>setTab("WH")} className={"min-h-10 rounded-lg px-3 text-sm font-semibold "+(tab==="WH"?"bg-[#102b5c] text-white":"text-slate-600")}>Kelola Gudang & Produk</button>
          <button type="button" onClick={()=>setTab("WOPS")} className={"min-h-10 rounded-lg px-3 text-sm font-semibold "+(tab==="WOPS"?"bg-[#102b5c] text-white":"text-slate-600")}>Semua Lokasi</button>
        </div>}
        {tab==="WH"?<WarehouseView readOnly={me.access.read_only} initialTab={warehouseInitialTab}/>:<WarehouseOperationsView readOnly={me.access.read_only}/>}
      </div>}
      {tab==="TX"&&<TransactionsView businessName={me.tenant.business_name} role={role}/>}
      {tab==="AUDIT"&&isOwner&&<AuditLogsView/>}
      {tab==="TEAM"&&isOwner&&<TeamLocationsView readOnly={me.access.read_only} businessName={me.tenant.business_name} logoUrl={me.tenant.logo_url} onNameSaved={(businessName)=>setMe(current=>current?{...current,tenant:{...current.tenant,business_name:businessName}}:current)} onLogoSaved={(logoUrl)=>setMe(current=>current?{...current,tenant:{...current.tenant,logo_url:logoUrl}}:current)}/>}
    </main>
    {menuOpen&&isOwner&&<div className="fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-40 rounded-2xl border border-slate-200 bg-white p-3 shadow-xl md:hidden"><div className="mb-2 flex items-center justify-between"><b className="text-sm text-[#102b5c]">Menu Usaha</b><button type="button" aria-label="Tutup menu" onClick={()=>setMenuOpen(false)} className="grid min-h-10 min-w-10 place-items-center rounded-xl border"><X size={18}/></button></div><div className="grid grid-cols-2 gap-2"><button type="button" onClick={()=>{setWarehouseInitialTab("products");setTab("WH");setMenuOpen(false);}} className="min-h-11 rounded-xl bg-slate-50 px-3 text-left text-sm font-semibold">Gudang & Produk</button><button type="button" onClick={()=>{setTab("TEAM");setMenuOpen(false);}} className="min-h-11 rounded-xl bg-slate-50 px-3 text-left text-sm font-semibold">Kelola Tim & Usaha</button><button type="button" onClick={()=>{setTab("AUDIT");setMenuOpen(false);}} className="min-h-11 rounded-xl bg-slate-50 px-3 text-left text-sm font-semibold">Riwayat Audit</button><button type="button" onClick={()=>openWhatsAppRenewal({businessName:me.tenant.business_name,ownerEmail:me.user.email??"",plan:labelPlan(me.subscription?.plan_id),status:labelSubscription(me.subscription?.status),remainingDays:days})} className="min-h-11 rounded-xl bg-[#102b5c] px-3 text-left text-sm font-semibold text-white">Perpanjangan WhatsApp</button><BugReportButton compact/><button type="button" onClick={()=>void handleSignOut()} className="min-h-11 rounded-xl border border-slate-200 px-3 text-left text-sm font-semibold text-slate-700">Keluar</button></div></div>}{menuOpen&&isOwner&&<div className="absolute right-4 top-full z-40 hidden w-72 rounded-2xl border border-slate-200 bg-white p-3 shadow-xl md:block"><div className="space-y-2"><BugReportButton compact/><button type="button" onClick={()=>void handleSignOut()} className="min-h-11 w-full rounded-xl border border-slate-200 px-3 text-left text-sm font-semibold text-slate-700">Keluar dari JalurStok</button></div></div>}

    <nav aria-label="Navigasi utama" className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 gap-1 border-t border-slate-200 bg-white px-2 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_rgba(15,23,42,.08)] md:hidden">
      {isOwner?[{id:"HOME" as Tab,label:"Dasbor",icon:LayoutDashboard},{id:"WH" as Tab,label:"Stok",icon:Package},{id:"POS" as Tab,label:"Kasir",icon:ShoppingCart},{id:"TX" as Tab,label:"Penjualan",icon:Receipt}].map(item=>{const Icon=item.icon;const active=tab===item.id||(item.id==="WH"&&tab==="WOPS");return <button key={item.id} type="button" onClick={()=>{if(item.id==="WH")setWarehouseInitialTab("products");setTab(item.id);setMenuOpen(false);}} aria-current={active?"page":undefined} className={"flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 px-1 text-[11px] font-semibold "+(active?"text-[#102b5c]":"text-slate-500")}><Icon size={20} strokeWidth={active?2.5:2}/><span className="whitespace-nowrap">{item.label}</span></button>;}):nav.map(item=>{const Icon=item.icon;const active=(item.active??[item.id]).includes(tab);return <button key={item.id} type="button" onClick={()=>setTab(item.id)} aria-current={active?"page":undefined} className={"flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 px-1 text-[11px] font-semibold "+(active?"text-[#102b5c]":"text-slate-500")}><Icon size={20} strokeWidth={active?2.5:2}/><span className="whitespace-nowrap">{item.label}</span></button>;})}
      {isOwner&&<button type="button" onClick={()=>setMenuOpen(value=>!value)} aria-expanded={menuOpen} className={"flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 px-1 text-[11px] font-semibold "+(menuOpen?"text-[#102b5c]":"text-slate-500")}><MoreHorizontal size={20}/><span className="whitespace-nowrap">Menu</span></button>}
    </nav>
  </div>;
}
