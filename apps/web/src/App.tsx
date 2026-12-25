import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import BrandLoader from "./components/BrandLoader";
import { Eye, EyeOff, LayoutDashboard, ShoppingCart, Package, Receipt, Users, Warehouse, ClipboardList, History, X, MoreHorizontal, LogOut, Search } from "lucide-react";
import { supabase, supabaseConfigError } from "./lib/supabase";
import { apiFetch } from "./lib/api";
import { labelRole } from "./lib/labels";
import { canAccess } from "./lib/entitlements";
const SubscriptionPaymentModal = lazy(() => import("./components/SubscriptionPaymentModal"));
const AuthPage = lazy(() => import("./pages/AuthPage"));
const LandingPage = lazy(() => import("./pages/LandingPage"));

const PosView = lazy(() => import("./components/PosView"));







import BugReportButton from "./components/BugReportButton";
import AppHeader from "./components/AppHeader";
import { Modal } from "./components/ui";

const ReceiptVerificationPage = lazy(() => import("./pages/ReceiptVerificationPage"));
const AdminPage = lazy(() => import("./pages/AdminPage"));
const LegalPage = lazy(() => import("./pages/LegalPage"));
const OwnerDashboard = lazy(() => import("./components/OwnerDashboard"));
const WarehouseView = lazy(() => import("./components/WarehouseView"));
const WarehouseOperationsView = lazy(() => import("./components/WarehouseOperationsView"));
const TransactionsView = lazy(() => import("./components/TransactionsView"));
const TeamLocationsView = lazy(() => import("./components/TeamLocationsView"));
const RoleOperationsView = lazy(() => import("./components/RoleOperationsView"));
const AuditLogsView = lazy(() => import("./components/AuditLogsView"));
const ReconciliationView = lazy(() => import("./components/ReconciliationView"));
const ActivitiesView = lazy(() => import("./components/ActivitiesView"));
const OwnerAnalyticsView = lazy(() => import("./components/OwnerAnalyticsView"));
const ReceivablesView = lazy(() => import("./components/ReceivablesView"));
const PayablesView = lazy(() => import("./components/PayablesView"));

interface ApiResponse<T> { message?: string; data?: T; success?: boolean; }
interface PlatformMetaNotice { id: string; title: string; body: string; severity: "INFO" | "WARNING" | "MAINTENANCE"; starts_at?: string | null; ends_at?: string | null; }
interface PlatformMeta { maintenance_notice?: string | null; support_whatsapp?: string | null; announcements?: PlatformMetaNotice[]; }
interface MeData {
  tenant: { id: string; business_name: string; logo_url: string | null; qris_image_url: string | null; qris_payload: string | null; phone: string | null; address: string | null; payment_accounts: Array<{id:string;type:"BANK"|"EWALLET";provider:string;account_number:string;account_name:string;active:boolean}>; payment_note: string | null };
  user: { id: string; name: string; email?: string; role: string; assigned_location_id?: string | null };
  location: { id?: string; name: string } | null;
  access: { read_only: boolean };
  subscription?: { current_period_end?: string; status?: string; plan_id?: string; plan?: { id: string; allow_stock_transfer: boolean; max_staff?: number | null; max_products?: number | null; max_warehouses?: number | null; max_sales_or_stores?: number | null } | null; extra_sales_slots?: number };
}
type Tab = "HOME" | "POS" | "TX" | "WH" | "WOPS" | "TEAM" | "OPS" | "AUDIT" | "RECON" | "ACT" | "ANALYTICS" | "AR" | "AP";
const ACTIVE_TAB_STORAGE_KEY = "jalurstok:active-tab";
const WAREHOUSE_TAB_STORAGE_KEY = "jalurstok:warehouse-tab";
const IMPORT_MODAL_STORAGE_KEY = "jalurstok:product-import-open";
const validTabs: Tab[] = ["HOME", "POS", "TX", "WH", "WOPS", "TEAM", "OPS", "AUDIT", "RECON", "ACT", "ANALYTICS", "AR", "AP"];
function readSavedTab(allowedTabs?: Tab[]): Tab | null {
  const isAllowed = (candidate: string | null): candidate is Tab =>
    Boolean(candidate && validTabs.includes(candidate as Tab) && (!allowedTabs || allowedTabs.includes(candidate as Tab)));
  const queryTab = new URLSearchParams(window.location.search).get("tab")?.toUpperCase() ?? null;
  if (isAllowed(queryTab)) return queryTab;
  try {
    const stored = window.sessionStorage.getItem(ACTIVE_TAB_STORAGE_KEY)?.toUpperCase() ?? null;
    if (isAllowed(stored)) return stored;
  } catch { /* URL fallback. */ }
  return null;
}
function BrandedLoading({ label }: { label: string }) { return <main className="js-flow-surface grid min-h-screen place-items-center bg-slate-50 p-4"><section className="js-flow-surface flex w-full max-w-sm flex-col items-center gap-4 rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm"><BrandLoader label={label} size="md" /></section></main>; }
function clearSavedNavigation(): void {
  try { window.sessionStorage.removeItem(ACTIVE_TAB_STORAGE_KEY); window.sessionStorage.removeItem(WAREHOUSE_TAB_STORAGE_KEY); window.sessionStorage.removeItem(IMPORT_MODAL_STORAGE_KEY); } catch { /* Storage may be disabled. */ }
}
function allowedTabsForRole(role: string, salesFeaturesEnabled = true): Tab[] {
  if (role === "OWNER") return validTabs.filter(tab => tab !== "AR" && tab !== "AP");
  if (role === "CASHIER") return ["POS", "TX", "RECON", "ACT"];
  if (role === "SALES") return salesFeaturesEnabled ? ["POS", "OPS", "TX", "ACT"] : ["POS", "TX", "ACT"];
  if (role === "WAREHOUSE_ADMIN") return ["WH", "WOPS", "TX", "ACT"];
  return [];
}

export default function App() {
  const isAdminPath = window.location.pathname === "/admin" || window.location.pathname.startsWith("/admin/");
  const legalPath = window.location.pathname.replace(/\/$/, "");
  const [session,setSession] = useState<unknown>(null);
  const [authLoading,setAuthLoading] = useState(true);
  const [idleWarningSeconds,setIdleWarningSeconds] = useState<number|null>(null);
  const lastActivityRef = useRef(Date.now());
  const idleLogoutStartedRef = useRef(false);
  const activeUserIdRef = useRef<string | null>(null);
  const initialTabAppliedRef = useRef(false);
  const [authMode,setAuthMode] = useState<"login"|"register"|null>(null);
  const [initialPlan,setInitialPlan] = useState<"STARTER"|"SALES_PRO"|"WHOLESALE">("SALES_PRO");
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
  const [tab,setTab] = useState<Tab>(() => readSavedTab() ?? "POS");
  const [menuOpen,setMenuOpen] = useState(false);
  const [desktopSidebarCollapsed,setDesktopSidebarCollapsed] = useState(false);
  const [quickJumpOpen,setQuickJumpOpen] = useState(false);
  const [quickJumpQuery,setQuickJumpQuery] = useState("");
  const menuContainerRef = useRef<HTMLElement>(null);
  const mobileMenuRef = useRef<HTMLDivElement>(null);
  const [warehouseInitialTab,setWarehouseInitialTab] = useState<"products"|"inbound">("products");
  const [warehouseLowStockFilter,setWarehouseLowStockFilter] = useState(false);
  const [auditInitialAction,setAuditInitialAction] = useState("");
  const [isOnline,setIsOnline] = useState(navigator.onLine);
  const [platformNotices,setPlatformNotices] = useState<Array<{id:string;message:string;severity:string}>>([]);
  const [supportWhatsapp,setSupportWhatsapp] = useState<string | null>(null);
  const [subscriptionPaymentOpen,setSubscriptionPaymentOpen] = useState(false);
  const [dismissedPlatformNotices,setDismissedPlatformNotices] = useState<string[]>([]);
  const [showFullscreenHint,setShowFullscreenHint] = useState(()=>{
    try {
      return !window.matchMedia("(display-mode: standalone)").matches && localStorage.getItem("jalurstok:hide-fullscreen-hint") !== "1";
    } catch {
      return !window.matchMedia("(display-mode: standalone)").matches;
    }
  });
  const fullscreenHintText = /Mac/i.test(navigator.userAgent)
    ? "Tekan Ctrl + Cmd + F untuk layar penuh."
    : "Tekan F11 untuk layar penuh.";
  const hideFullscreenHint = useCallback(()=>{
    try { localStorage.setItem("jalurstok:hide-fullscreen-hint","1"); } catch { /* Keep the hint hidden for this session. */ }
    setShowFullscreenHint(false);
  },[]);
  const handleSignOut = useCallback(async()=>{
    if(signOutLoading)return;
    setSignOutLoading(true);
    setSignOutError("");
    try {
      const {error} = await supabase.auth.signOut({scope:"local"});
      if(error)throw error;
      activeUserIdRef.current = null;
      initialTabAppliedRef.current = false;
      clearSavedNavigation();
      const url = new URL(window.location.href);url.searchParams.delete("tab");window.history.replaceState({},document.title,url.pathname+url.search+url.hash);
      setSession(null);
      setMe(null);
      setProfileError("");
      setAuthMode(null);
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
      if (!result.data.data) throw new Error("Data profil usaha tidak tersedia.");
      setMe(result.data.data);
      if (!initialTabAppliedRef.current) {
        const salesFeaturesEnabled = result.data.data.subscription?.plan?.allow_stock_transfer === true;
        const allowedTabs = allowedTabsForRole(result.data.data.user.role, salesFeaturesEnabled);
        if (canAccess(result.data.data.subscription?.plan, result.data.data.user.role, "receivables")) allowedTabs.push("AR");
        if (canAccess(result.data.data.subscription?.plan, result.data.data.user.role, "payables")) allowedTabs.push("AP");
        const savedTab = readSavedTab(allowedTabs);
        const teamActivitiesEnabled = canAccess(result.data.data.subscription?.plan, result.data.data.user.role, "team_activities");
        const fallbackTab: Tab = result.data.data.user.role === "OWNER" ? "HOME" : allowedTabs.includes("POS") ? "POS" : allowedTabs[0] ?? "POS";
        setTab(savedTab && allowedTabs.includes(savedTab) ? savedTab : fallbackTab);
        if (!teamActivitiesEnabled && savedTab === "ACT") setTab("HOME");
        initialTabAppliedRef.current = true;
      }
    } catch(error) {
      setMe(null);setProfileError(error instanceof Error?error.message:"Profil usaha gagal dimuat.");
    } finally { setProfileLoading(false); }
  },[]);
  const navigateDashboard = useCallback((target: "WOPS" | "WOPS_LOW_STOCK" | "TX" | "TEAM" | "WH" | "WH_INBOUND" | "POS" | "AUDIT" | "AUDIT_VOIDED") => {
    if (target === "WH_INBOUND") { setWarehouseInitialTab("inbound"); setTab("WH"); return; }
    if (target === "WH") setWarehouseInitialTab("products");
    if (target === "WOPS_LOW_STOCK") { setWarehouseLowStockFilter(true); setTab("WOPS"); return; }
    if (target === "WOPS") setWarehouseLowStockFilter(false);
    if (target === "AUDIT_VOIDED") { setAuditInitialAction("TRANSACTION_VOIDED"); setTab("AUDIT"); return; }
    setTab(target);
  }, []);
  useEffect(()=>{
    if(!menuOpen)return;
    const onPointerDown=(event:PointerEvent)=>{
      if(event.target instanceof Node&&!menuContainerRef.current?.contains(event.target)&&!mobileMenuRef.current?.contains(event.target))setMenuOpen(false);
    };
    const onKeyDown=(event:KeyboardEvent)=>{if(event.key==="Escape")setMenuOpen(false);};
    document.addEventListener("pointerdown",onPointerDown);
    document.addEventListener("keydown",onKeyDown);
    return()=>{document.removeEventListener("pointerdown",onPointerDown);document.removeEventListener("keydown",onKeyDown);};
  },[menuOpen]);
  useEffect(()=>{
    if (!session || !me || isAdminPath) return;
    const onShortcut=(event:KeyboardEvent)=>{
      const target=event.target;
      const isTyping=target instanceof HTMLElement && (target.isContentEditable || ["INPUT","TEXTAREA","SELECT"].includes(target.tagName));
      if(isTyping || event.altKey || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase()!=="k")return;
      event.preventDefault();setQuickJumpOpen(value=>!value);
    };
    window.addEventListener("keydown",onShortcut);
    return()=>window.removeEventListener("keydown",onShortcut);
  },[session, me, isAdminPath]);
  const sessionUserId = (session as { user?: { id?: string } } | null)?.user?.id ?? null;
  useEffect(()=>{if(me?.user.role==="SALES"&&me.subscription?.plan_id!=="SALES_PRO"&&me.subscription?.plan?.allow_stock_transfer!==true&&tab==="OPS")setTab("POS");},[me,tab]);
  useEffect(()=>{setMenuOpen(false);},[tab]);
  useEffect(()=>{
    if(!me || !sessionUserId || isAdminPath)return;
    try{window.sessionStorage.setItem(ACTIVE_TAB_STORAGE_KEY,tab);}catch{/* URL is the fallback. */}
    const url=new URL(window.location.href);
    if(url.searchParams.get("tab")!==tab){url.searchParams.set("tab",tab);window.history.replaceState({},document.title,url.pathname+url.search+url.hash);}
  },[tab,me,sessionUserId,isAdminPath]);
  useEffect(()=>{
    let active=true;
    void apiFetch<ApiResponse<PlatformMeta>>("/api/public/platform-meta").then(result=>{
      if(!active||!result.ok||!result.data.data)return;
      const meta=result.data.data;
      setSupportWhatsapp(meta.support_whatsapp ?? null);
      const notices:Array<{id:string;message:string;severity:string}>=[];
      if(meta.maintenance_notice?.trim())notices.push({id:"maintenance:"+meta.maintenance_notice.trim(),message:meta.maintenance_notice.trim(),severity:"MAINTENANCE"});
      for(const item of meta.announcements??[]){
        const now=Date.now();
        if(item.starts_at&&Date.parse(item.starts_at)>now)continue;
        if(item.ends_at&&Date.parse(item.ends_at)<now)continue;
        notices.push({id:item.id,message:item.title+": "+item.body,severity:item.severity});
      }
      setPlatformNotices(notices);
    }).catch(()=>undefined);
    return()=>{active=false;};
  },[]);
  const dismissPlatformNotice=(id:string)=>{
    try{window.sessionStorage.setItem("jalurstok:platform-notice:"+encodeURIComponent(id),"1");}catch{/* Storage may be unavailable. */}
    setDismissedPlatformNotices(current=>[...current,id]);
  };
  const platformBanner=<div className="mx-auto max-w-7xl space-y-2 px-3 pt-2 sm:px-4">{platformNotices.filter(item=>{
    if(dismissedPlatformNotices.includes(item.id))return false;
    try{return window.sessionStorage.getItem("jalurstok:platform-notice:"+encodeURIComponent(item.id))!=="1";}catch{return true;}
  }).map(item=><aside key={item.id} role="status" className={"flex items-start justify-between gap-3 rounded-xl border px-3 py-2 text-xs leading-5 sm:text-sm "+(item.severity==="MAINTENANCE"?"border-amber-200 bg-amber-50 text-amber-950":item.severity==="WARNING"?"border-orange-200 bg-orange-50 text-orange-950":"border-sky-200 bg-sky-50 text-sky-950")}><p className="min-w-0 whitespace-pre-wrap break-words">{item.message}</p><button type="button" onClick={()=>dismissPlatformNotice(item.id)} aria-label="Tutup pemberitahuan" className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-current hover:bg-black/5">Tutup</button></aside>)}</div>;
  useEffect(()=>{
    const onOnline=()=>setIsOnline(true);
    const onOffline=()=>setIsOnline(false);
    window.addEventListener("online",onOnline);
    window.addEventListener("offline",onOffline);
    return()=>{window.removeEventListener("online",onOnline);window.removeEventListener("offline",onOffline);};
  },[]);
  useEffect(()=>{
    if(!sessionUserId||isAdminPath)return;
    void loadProfile();
  },[sessionUserId,isAdminPath,loadProfile]);
  useEffect(()=>{
    if(supabaseConfigError){setAuthLoading(false);return;}
    let mounted=true;
    void supabase.auth.getSession().then(({data,error})=>{
      if(!mounted)return;
      if(error)console.error("Gagal memulihkan sesi:",error);
      activeUserIdRef.current = data.session?.user.id ?? null;
      setSession(data.session);
    }).catch(error=>{
      if(mounted)console.error("Gagal memuat sesi:",error);
    }).finally(()=>{if(mounted)setAuthLoading(false);});
    const {data:sub}=supabase.auth.onAuthStateChange((event,current)=>{
      const currentUserId = current?.user?.id ?? null;
      if(event==="SIGNED_OUT" || !current){
        activeUserIdRef.current = null;
        initialTabAppliedRef.current = false;
        clearSavedNavigation();
        const url=new URL(window.location.href);url.searchParams.delete("tab");window.history.replaceState({},document.title,url.pathname+url.search+url.hash);
        setSession(null);
        setMe(null);
        setProfileError("");
      }else{
        const accountChanged = activeUserIdRef.current !== currentUserId;
        if(accountChanged){
          if(activeUserIdRef.current !== null) clearSavedNavigation();
          activeUserIdRef.current = currentUserId;
          initialTabAppliedRef.current = false;
          setMe(null);
          setProfileError("");
        }
        setSession(current);
      }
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
          clearSavedNavigation();
          const url=new URL(window.location.href);url.searchParams.delete("tab");window.history.replaceState({},document.title,url.pathname+url.search+url.hash);
          setSession(null);setMe(null);setAuthMode("login");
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
  async function handlePasswordRecovery(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();setRecoveryMessage("");
    if(newPassword.length<6){setRecoveryMessage("Kata sandi minimal 6 karakter.");return;}
    if(newPassword!==confirmPassword){setRecoveryMessage("Konfirmasi kata sandi tidak sama.");return;}
    setRecoveryLoading(true);
    try {const {error}=await supabase.auth.updateUser({password:newPassword});if(error)throw error;setPasswordRecovery(false);setNewPassword("");setConfirmPassword("");window.history.replaceState({},document.title,window.location.pathname);window.location.assign(isAdminPath?"/admin":"/");}
    catch(error){setRecoveryMessage(error instanceof Error?error.message:"Gagal memperbarui kata sandi.");}
    finally{setRecoveryLoading(false);}
  }
  if(!isOnline)return <main className="grid min-h-screen place-items-center bg-slate-50 p-4"><section className="w-full max-w-md space-y-4 rounded-2xl border border-amber-200 bg-white p-6 text-center shadow-sm"><AppHeader businessName={me?.tenant.business_name??"JalurStok"} logoUrl={me?.tenant.logo_url??null} locationName={me?.location?.name} userName={me?.user.name} roleLabel={me?.user.role ? labelRole(me.user.role) : null} isOnline={isOnline} onSignOut={()=>void handleSignOut()} signOutLoading={signOutLoading} showSignOut={true}/>{signOutError&&<p role="alert" className="text-sm text-rose-700">Keluar gagal: {signOutError}</p>}<div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-amber-50 text-amber-700"><span className="text-2xl">!</span></div><h1 className="text-xl font-bold text-slate-900">Koneksi internet diperlukan</h1><p className="text-sm leading-6 text-slate-600">JalurStok hanya dapat digunakan saat perangkat terhubung ke internet. Periksa koneksi, lalu coba lagi.</p><button type="button" onClick={()=>window.location.reload()} className="min-h-11 w-full rounded-xl bg-[#102b5c] px-4 text-sm font-semibold text-white">Coba Lagi</button></section></main>;
  if(authLoading)return <BrandedLoading label="Memeriksa sesi..."/>;
  if(supabaseConfigError)return <main className="grid min-h-screen place-items-center bg-slate-50 p-6"><div role="alert" className="w-full max-w-lg rounded-2xl border border-red-200 bg-white p-6 shadow-sm"><h1 className="mb-2 text-lg font-bold text-slate-900">JalurStok belum siap</h1><p className="text-sm leading-6 text-red-700">{supabaseConfigError}</p></div></main>;
  if(passwordRecovery)return <main className="grid min-h-screen place-items-center bg-slate-50 p-4"><form onSubmit={handlePasswordRecovery} className="w-full max-w-md space-y-4 rounded-2xl border bg-white p-6 shadow-sm"><img src="/logo/jalurstok-logo-tagline.svg" alt="JalurStok" className="mx-auto h-auto w-full max-w-[260px]"/><div><h1 className="text-xl font-bold text-slate-900">Atur Kata Sandi Baru</h1><p className="mt-1 text-sm text-slate-600">Gunakan kata sandi minimal 6 karakter.</p></div><label className="block space-y-1"><span className="text-sm font-medium">Kata sandi baru</span><span className="relative block"><input required minLength={6} maxLength={72} autoComplete="new-password" type={showNewPassword?"text":"password"} value={newPassword} onChange={e=>setNewPassword(e.target.value)} className="w-full rounded-lg border px-3 py-3 pr-12"/><button type="button" aria-label={showNewPassword?"Sembunyikan kata sandi":"Tampilkan kata sandi"} onClick={()=>setShowNewPassword(v=>!v)} className="absolute inset-y-0 right-3 text-slate-500">{showNewPassword?<EyeOff size={19}/>:<Eye size={19}/>}</button></span></label><label className="block space-y-1"><span className="text-sm font-medium">Konfirmasi kata sandi</span><span className="relative block"><input required minLength={6} maxLength={72} autoComplete="new-password" type={showConfirmPassword?"text":"password"} value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} className="w-full rounded-lg border px-3 py-3 pr-12"/><button type="button" aria-label={showConfirmPassword?"Sembunyikan konfirmasi":"Tampilkan konfirmasi"} onClick={()=>setShowConfirmPassword(v=>!v)} className="absolute inset-y-0 right-3 text-slate-500">{showConfirmPassword?<EyeOff size={19}/>:<Eye size={19}/>}</button></span></label>{recoveryMessage&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{recoveryMessage}</p>}<button disabled={recoveryLoading} className="w-full rounded-lg bg-[#102b5c] py-3 text-sm font-semibold text-white disabled:opacity-50">{recoveryLoading?"Menyimpan...":"Simpan Kata Sandi Baru"}</button></form></main>;
  const receiptVerificationMatch = window.location.pathname.match(/^\/cek-nota\/([^/]+)\/?$/);
  if(receiptVerificationMatch) return <Suspense fallback={<BrandedLoading label="Memuat verifikasi nota..."/>}><ReceiptVerificationPage token={receiptVerificationMatch[1]}/></Suspense>;
  if(legalPath === "/privasi" || legalPath === "/ketentuan") return <Suspense fallback={<BrandedLoading label="Memuat halaman legal..."/>}><LegalPage type={legalPath === "/privasi" ? "privacy" : "terms"} onBack={() => window.location.assign("/")}/></Suspense>;
  if(isAdminPath)return <Suspense fallback={<BrandedLoading label="Memuat halaman admin..."/>}><div className="min-h-[100svh] bg-slate-50">{platformBanner}<AdminPage/></div></Suspense>;
  if(!session&&!isAdminPath&&authMode===null)return <div>{platformBanner}<Suspense fallback={<BrandedLoading label="Memuat halaman utama..."/>}><LandingPage onLogin={()=>setAuthMode("login")} onRegister={(planId)=>{setInitialPlan(planId??"SALES_PRO");setAuthMode("register");}}/></Suspense></div>;
  if(!session)return <div>{platformBanner}<Suspense fallback={<BrandedLoading label="Memuat autentikasi..."/>}><AuthPage initialMode={authMode??"login"} initialPlan={initialPlan} onBack={!isAdminPath?()=>setAuthMode(null):undefined}/></Suspense></div>;
  if(profileLoading&&!me)return <BrandedLoading label="Menyiapkan ruang kerja..."/>;
  if(profileError||!me)return <main className="grid min-h-screen place-items-center bg-slate-50 p-4"><section className="w-full max-w-md space-y-3 rounded-2xl border border-red-200 bg-white p-6 shadow-sm"><h1 className="text-lg font-bold text-slate-900">Profil usaha belum tersedia</h1><p role="alert" className="text-sm text-red-700">{profileError||"Data profil tidak ditemukan."}</p><p className="text-sm leading-6 text-slate-600">Sesi akun sudah dikenali, tetapi akun ini belum aktif atau belum terhubung ke profil usaha. Hubungi pemilik usaha atau pengelola JalurStok jika masalah berlanjut.</p>{signOutError&&<p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">Keluar gagal: {signOutError}</p>}<button type="button" onClick={()=>void loadProfile()} disabled={profileLoading||signOutLoading} className="min-h-11 w-full rounded-xl bg-[#102b5c] px-4 text-sm font-semibold text-white disabled:opacity-50">{profileLoading?"Memeriksa...":"Coba Lagi"}</button><button type="button" onClick={()=>void handleSignOut()} disabled={signOutLoading} className="min-h-11 w-full rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 disabled:opacity-50">{signOutLoading?"Mengeluarkan...":"Keluar dari JalurStok"}</button></section></main>;

  const role=me.user.role;
  const canWh=["OWNER","WAREHOUSE_ADMIN"].includes(role);
  const isOwner=role==="OWNER";
  const salesFeaturesEnabled=me.subscription?.plan?.allow_stock_transfer===true;
  const allowCredit=["SALES_PRO","WHOLESALE"].includes(me.subscription?.plan_id??"") && me.subscription?.plan?.allow_stock_transfer===true;
  const teamActivitiesEnabled=canAccess(me.subscription?.plan,role,"team_activities");
  const receivablesEnabled=isOwner && canAccess(me.subscription?.plan,role,"receivables");
  const payablesEnabled=isOwner && canAccess(me.subscription?.plan,role,"payables");

  const days=me.subscription?.current_period_end?Math.max(0,Math.ceil((new Date(me.subscription.current_period_end).getTime()-Date.now())/86400000)):null;
    const nav:{id:Tab;label:string;icon:typeof LayoutDashboard;active?:Tab[]}[]=[
    ...(isOwner?[
      {id:"HOME" as const,label:"Dasbor",icon:LayoutDashboard},
      {id:"POS" as const,label:"Kasir",icon:ShoppingCart},
      {id:"WH" as const,label:"Stok",icon:Package,active:["WH","WOPS"] as Tab[]},
      {id:"TX" as const,label:"Laporan",icon:Receipt},
      {id:"TEAM" as const,label:me.subscription?.plan_id==="STARTER"?"Kasir & Profil":salesFeaturesEnabled?"Tim":"Profil & Logo",icon:Users},
    ]:[]),
    ...(!isOwner&&role==="CASHIER"?[
      {id:"POS" as const,label:"Kasir",icon:ShoppingCart},
      {id:"TX" as const,label:"Riwayat",icon:History},
      {id:"RECON" as const,label:"Tutup Kasir",icon:Receipt},
      ...(teamActivitiesEnabled ? [{ id: "ACT" as const, label: "Aktivitas", icon: ClipboardList }] : [])
    ]:[]),
    ...(!isOwner&&role==="SALES"?[
      {id:"POS" as const,label:"Penjualan",icon:ShoppingCart},
      ...(salesFeaturesEnabled?[{id:"OPS" as const,label:"Setoran",icon:ClipboardList}]:[]),
      {id:"TX" as const,label:"Riwayat",icon:History},
      ...(teamActivitiesEnabled ? [{ id: "ACT" as const, label: "Aktivitas", icon: ClipboardList }] : [])
    ]:[]),
    ...(!isOwner&&role==="WAREHOUSE_ADMIN"?[
      {id:"WH" as const,label:"Gudang",icon:Warehouse},
      {id:"WOPS" as const,label:"Operasional",icon:Package},
      {id:"TX" as const,label:"Riwayat",icon:History},
      ...(teamActivitiesEnabled ? [{ id: "ACT" as const, label: "Aktivitas", icon: ClipboardList }] : [])
    ]:[])
  ];
  const quickJumpActions = [
    ...(nav.some(item=>item.id==="POS") ? [{label:"Buka Kasir",description:"Mulai transaksi penjualan",run:()=>setTab("POS" as Tab)}] : []),
    ...(canWh ? [{label:"Stok Masuk",description:"Catat barang masuk",run:()=>{setWarehouseInitialTab("inbound");setTab("WH");}}] : []),
    ...(canWh ? [{label:"Cek Stok Menipis",description:"Lihat stok yang perlu diisi",run:()=>{setWarehouseLowStockFilter(true);setTab("WOPS");}}] : []),
    ...(isOwner ? [{label:"Transaksi Void",description:"Periksa transaksi yang dibatalkan",run:()=>{setAuditInitialAction("TRANSACTION_VOIDED");setTab("AUDIT");}}] : []),
  ];
  const additionalQuickJumpMenus = [
    ...(isOwner ? [{label:"Analisis Bisnis",description:"Tren dan performa usaha",run:()=>setTab("ANALYTICS" as Tab)},{label:"Audit Logs",description:"Riwayat aktivitas penting",run:()=>setTab("AUDIT" as Tab)}] : []),
    ...(receivablesEnabled ? [{label:"Piutang",description:"Tagihan pelanggan",run:()=>setTab("AR" as Tab)}] : []),
    ...(payablesEnabled ? [{label:"Utang",description:"Kewajiban supplier",run:()=>setTab("AP" as Tab)}] : []),
    ...((isOwner||role==="CASHIER") ? [{label:"Tutup Kasir",description:"Rekonsiliasi kas",run:()=>setTab("RECON" as Tab)}] : []),
    ...(teamActivitiesEnabled && !nav.some(item=>item.id==="ACT") ? [{label:"Aktivitas",description:"Tindak lanjut tim",run:()=>setTab("ACT" as Tab)}] : []),
  ];
  const quickJumpItems = [...nav.map(item=>({label:item.label,description:"Buka menu",run:()=>setTab(item.id)})),...additionalQuickJumpMenus,...quickJumpActions];
  const filteredQuickJumpItems = quickJumpItems.filter(item=>(item.label+" "+item.description).toLocaleLowerCase("id-ID").includes(quickJumpQuery.trim().toLocaleLowerCase("id-ID")));
  return <div className="min-h-[100svh] bg-[var(--color-js-canvas)] pb-24 md:pb-6">{platformBanner}
    {idleWarningSeconds!==null&&<section role="alert" aria-live="assertive" className="fixed inset-x-3 top-3 z-[60] mx-auto flex max-w-xl flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 shadow-lg"><div className="min-w-0"><p className="text-sm font-bold text-amber-950">Sesi akan berakhir karena tidak ada aktivitas</p><p className="text-sm text-amber-900">Otomatis keluar dalam {Math.floor(idleWarningSeconds/60)} menit {idleWarningSeconds%60} detik.</p></div><button type="button" onClick={()=>{const now=Date.now();lastActivityRef.current=now;try{localStorage.setItem("jalurstok:last-activity",String(now));}catch{/* Ignore unavailable storage. */}setIdleWarningSeconds(null);}} className="min-h-11 rounded-xl bg-[#102b5c] px-4 text-sm font-semibold text-white">Tetap Masuk</button></section>}
    <header ref={menuContainerRef} className="js-flow-surface sticky top-0 z-30 border-b border-slate-200 bg-white/95 shadow-sm backdrop-blur">
      <div aria-hidden="true" className="h-[3px] bg-gradient-to-r from-[#102b5c] via-[#0D9488] to-[#10B981]"/>
      <AppHeader businessName={me.tenant.business_name} logoUrl={me.tenant.logo_url} locationName={me.location?.name} userName={me.user.name} roleLabel={labelRole(me.user.role)} isOnline={isOnline} onSignOut={()=>void handleSignOut()} signOutLoading={signOutLoading} showSignOut={true}/><div className="mx-auto flex max-w-7xl justify-end px-3 py-2 md:hidden"><button type="button" onClick={()=>setQuickJumpOpen(true)} aria-label="Cari menu" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 shadow-sm"><Search size={16}/>Cari menu</button></div>{signOutError&&<p role="alert" className="mx-auto max-w-7xl px-4 pt-2 text-sm text-rose-700">Keluar gagal: {signOutError}</p>}
      <nav className="mx-auto hidden max-w-7xl flex-wrap items-center gap-1 px-4 pb-2 md:flex lg:hidden">{nav.map(item=><button key={item.id} onClick={()=>{if(item.id==="WH")setWarehouseInitialTab("products");setTab(item.id);}} aria-current={(item.active??[item.id]).includes(tab)?"page":undefined} className={"relative min-h-11 rounded-lg px-4 text-sm font-semibold "+((item.active??[item.id]).includes(tab)?"bg-[#102b5c] text-white":"text-slate-600 hover:bg-slate-100")}>{item.label}</button>)}{isOwner&&<div className="relative"><button type="button" onClick={()=>setMenuOpen(value=>!value)} aria-expanded={menuOpen} aria-haspopup="menu" className="min-h-11 rounded-lg px-4 text-sm font-semibold text-slate-600 hover:bg-slate-100">Lainnya ▾</button>{menuOpen&&<div role="menu" className="absolute right-0 top-full z-40 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200 bg-white p-3 shadow-xl"><div className="space-y-2"><button type="button" role="menuitem" onClick={()=>{setTab("ANALYTICS");setMenuOpen(false);}} className="min-h-11 w-full rounded-xl bg-slate-50 px-3 text-left text-sm font-semibold">Analisis Bisnis</button><button type="button" role="menuitem" onClick={()=>{setTab("AUDIT");setMenuOpen(false);}} className="min-h-11 w-full rounded-xl bg-slate-50 px-3 text-left text-sm font-semibold">Audit Logs</button>{receivablesEnabled&&<button type="button" role="menuitem" onClick={()=>{setTab("AR");setMenuOpen(false);}} className="min-h-11 w-full rounded-xl bg-slate-50 px-3 text-left text-sm font-semibold">Piutang</button>}{payablesEnabled&&<button type="button" role="menuitem" onClick={()=>{setTab("AP");setMenuOpen(false);}} className="min-h-11 w-full rounded-xl bg-slate-50 px-3 text-left text-sm font-semibold">Utang</button>}<button type="button" role="menuitem" onClick={()=>{setTab("RECON");setMenuOpen(false);}} className="min-h-11 w-full rounded-xl bg-slate-50 px-3 text-left text-sm font-semibold">Tutup Kasir</button>{!!teamActivitiesEnabled&&<button type="button" role="menuitem" onClick={()=>{setTab("ACT");setMenuOpen(false);}} className="min-h-11 w-full rounded-xl bg-slate-50 px-3 text-left text-sm font-semibold">Aktivitas</button>}<button type="button" role="menuitem" onClick={()=>{setSubscriptionPaymentOpen(true);setMenuOpen(false);}} className="min-h-11 w-full rounded-xl bg-slate-50 px-3 text-left text-sm font-semibold">Pembayaran & Perpanjangan</button><BugReportButton compact/><button type="button" role="menuitem" onClick={()=>void handleSignOut()} disabled={signOutLoading} className="min-h-11 w-full rounded-xl border border-slate-200 px-3 text-left text-sm font-semibold text-slate-700 disabled:opacity-50">{signOutLoading?"Mengeluarkan...":"Keluar dari JalurStok"}</button>{signOutError&&<p role="alert" className="text-xs text-rose-700">{signOutError}</p>}</div></div>}</div>}<button type="button" onClick={()=>setQuickJumpOpen(true)} aria-label="Cari menu" className="ml-auto inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"><Search size={16}/>Cari menu <span className="text-xs text-slate-400">Ctrl K</span></button></nav>
    </header>
    <aside aria-label="Navigasi desktop" className={"fixed bottom-0 left-0 top-[4.2rem] z-30 hidden border-r border-slate-200 bg-white/95 shadow-sm backdrop-blur transition-[width] duration-200 lg:flex lg:flex-col "+(desktopSidebarCollapsed?"w-[4.75rem]":"w-60")}>
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 p-3"><span className={"text-xs font-bold uppercase tracking-wide text-[#0D9488] "+(desktopSidebarCollapsed?"sr-only":"")}>Menu Utama</span><button type="button" aria-label={desktopSidebarCollapsed?"Perluas navigasi":"Ciutkan navigasi"} onClick={()=>setDesktopSidebarCollapsed(value=>!value)} className="grid min-h-10 min-w-10 place-items-center rounded-xl border border-slate-200 text-slate-600">{desktopSidebarCollapsed?"»":"«"}</button></div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-2">
       <section><p className={"px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 "+(desktopSidebarCollapsed?"sr-only":"")}>{isOwner?"Operasional":"Navigasi"}</p>
        {nav.map(item=>{const Icon=item.icon;const active=(item.active??[item.id]).includes(tab);return <button key={item.id} type="button" title={desktopSidebarCollapsed?item.label:undefined} onClick={()=>{if(item.id==="WH")setWarehouseInitialTab("products");setTab(item.id);}} aria-current={active?"page":undefined} className={"mb-1 flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold "+(active?"bg-[#102b5c] text-white":"text-slate-600 hover:bg-slate-50")}><Icon size={18}/><span className={desktopSidebarCollapsed?"sr-only":""}>{item.label}</span></button>;})}
       </section>
       {isOwner&&<section><p className={"px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 "+(desktopSidebarCollapsed?"sr-only":"")}>Alat Lanjutan</p>
        {[{id:"ANALYTICS" as Tab,label:"Analisis Bisnis",icon:ClipboardList,show:true},{id:"AUDIT" as Tab,label:"Audit Logs",icon:History,show:true},{id:"AR" as Tab,label:"Piutang",icon:Receipt,show:receivablesEnabled},{id:"AP" as Tab,label:"Utang",icon:Receipt,show:payablesEnabled},{id:"RECON" as Tab,label:"Rekonsiliasi",icon:Receipt,show:true},{id:"ACT" as Tab,label:"Aktivitas Tim",icon:Users,show:!!teamActivitiesEnabled}].filter(item=>item.show).map(item=>{const Icon=item.icon;return <button key={item.id} type="button" title={desktopSidebarCollapsed?item.label:undefined} onClick={()=>setTab(item.id)} aria-current={tab===item.id?"page":undefined} className={"mb-1 flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold "+(tab===item.id?"bg-[#102b5c] text-white":"text-slate-600 hover:bg-slate-50")}><Icon size={18}/><span className={desktopSidebarCollapsed?"sr-only":""}>{item.label}</span></button>;})}
        <button type="button" onClick={()=>setSubscriptionPaymentOpen(true)} className="mt-2 flex min-h-11 w-full items-center gap-3 rounded-xl bg-[#0D9488] px-3 text-left text-sm font-semibold text-white"><Receipt size={18}/><span className={desktopSidebarCollapsed?"sr-only":""}>Pembayaran</span></button>
       </section>}
       <button type="button" onClick={()=>setQuickJumpOpen(true)} className="flex min-h-11 w-full items-center gap-3 rounded-xl border border-slate-200 px-3 text-sm font-semibold text-slate-600"><Search size={18}/><span className={desktopSidebarCollapsed?"sr-only":""}>Cari menu · Ctrl K</span></button>
      </div>
    </aside>
    <Modal open={quickJumpOpen} onClose={()=>{setQuickJumpOpen(false);setQuickJumpQuery("");}} title="Pencarian Global" className="max-w-xl"><div className="space-y-3"><label className="block space-y-1"><span className="text-xs font-semibold text-slate-600">Cari menu atau aksi</span><div className="relative"><Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input autoFocus value={quickJumpQuery} onChange={event=>setQuickJumpQuery(event.target.value)} placeholder="Contoh: stok masuk, transaksi..." className="min-h-11 w-full rounded-xl border border-slate-300 pl-10 pr-3 text-sm focus:border-[#102b5c] focus:outline-none focus:ring-2 focus:ring-[#102b5c]/15"/></div></label><div className="max-h-[55dvh] space-y-1 overflow-y-auto">{filteredQuickJumpItems.map((item,index)=><button key={item.label+"-"+index} type="button" onClick={()=>{item.run();setQuickJumpOpen(false);setQuickJumpQuery("");}} className="flex min-h-12 w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left hover:bg-slate-50"><span className="min-w-0"><span className="block text-sm font-semibold text-slate-800">{item.label}</span><span className="block text-xs text-slate-500">{item.description}</span></span><span aria-hidden="true" className="text-slate-400">↵</span></button>)}{filteredQuickJumpItems.length===0&&<p className="p-5 text-center text-sm text-slate-500">Menu atau aksi tidak ditemukan.</p>}</div><p className="text-xs text-slate-400">Tekan Ctrl+K atau Cmd+K untuk membuka pencarian.</p></div></Modal>
    {showFullscreenHint&&<aside className="hidden lg:flex mx-auto max-w-7xl items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-1.5 text-xs text-slate-600" role="note"><span>{fullscreenHintText}</span><button type="button" onClick={hideFullscreenHint} aria-label="Tutup tips layar penuh" className="grid h-6 w-6 shrink-0 place-items-center rounded text-slate-500 hover:bg-slate-200 hover:text-slate-800" title="Tutup">×</button></aside>}
    <main className={"js-flow-surface mx-auto max-w-7xl space-y-4 px-3 py-4 sm:px-4 transition-[margin] duration-200 lg:mx-0 lg:mr-4 "+(desktopSidebarCollapsed?"lg:ml-[5rem]":"lg:ml-64")}>
      
      {me.access.read_only&&<div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"><span>Masa aktif berakhir — akun dalam mode hanya baca.</span><button type="button" onClick={()=>setSubscriptionPaymentOpen(true)} className="min-h-11 rounded-xl bg-[#102b5c] px-4 font-semibold text-white">Pilih Metode Pembayaran</button></div>}
      <Suspense fallback={<div role="status" aria-label="Memuat halaman" className="animate-pulse motion-reduce:animate-none space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6"><div className="h-5 w-1/3 rounded bg-slate-200"/><div className="grid gap-3 sm:grid-cols-3"><div className="h-24 rounded-xl bg-slate-100"/><div className="h-24 rounded-xl bg-slate-100"/><div className="h-24 rounded-xl bg-slate-100"/></div><div className="h-40 rounded-xl bg-slate-100"/></div>}>
      {tab==="ANALYTICS"&&isOwner&&<OwnerAnalyticsView/>}
      {tab==="HOME"&&isOwner&&<OwnerDashboard showSalesFeatures={salesFeaturesEnabled} maxProducts={me.subscription?.plan?.max_products ?? null} onNavigate={(target)=>{if(target==="AR"){if(receivablesEnabled)setTab("AR");return;}if(target==="AP"){if(payablesEnabled)setTab("AP");return;}navigateDashboard(target);}} canShowReceivables={receivablesEnabled} canShowPayables={payablesEnabled} tenantId={String(me.tenant.id)} businessName={me.tenant.business_name} ownerEmail={me.user.email??""} subscriptionStatus={me.subscription?.status??""} subscriptionPlan={me.subscription?.plan_id??"STARTER"} supportWhatsapp={supportWhatsapp} onOpenSubscriptionPayment={()=>setSubscriptionPaymentOpen(true)} remainingDays={days} logoUrl={me.tenant.logo_url} phone={me.tenant.phone} address={me.tenant.address}/> }
      {tab==="OPS"&&role==="SALES"&&<RoleOperationsView readOnly={me.access.read_only}/>}
      {tab==="POS"&&<Suspense fallback={<BrandedLoading label="Memuat kasir..."/>}><PosView businessName={me.tenant.business_name} businessLogoUrl={me.tenant.logo_url} businessPhone={me.tenant.phone} businessAddress={me.tenant.address} subscriptionStatus={me.subscription?.status??""} readOnly={me.access.read_only} tenantId={me.tenant.id} role={role} assignedLocationId={me.user.assigned_location_id??me.location?.id??null} qrisImageUrl={me.tenant.qris_image_url} qrisPayload={me.tenant.qris_payload} allowCredit={allowCredit}/></Suspense>}
      {(tab==="WH"||tab==="WOPS")&&canWh&&<div className="space-y-3">
        {isOwner&&<div className="inline-flex max-w-full rounded-xl border border-slate-200 bg-white p-1">
          <button type="button" onClick={()=>setTab("WH")} className={"min-h-10 rounded-lg px-3 text-sm font-semibold "+(tab==="WH"?"bg-[#102b5c] text-white":"text-slate-600")}>Kelola Gudang & Produk</button>
          <button type="button" onClick={()=>setTab("WOPS")} className={"min-h-10 rounded-lg px-3 text-sm font-semibold "+(tab==="WOPS"?"bg-[#102b5c] text-white":"text-slate-600")}>Semua Lokasi</button>
        </div>}
        {tab==="WH"?<WarehouseView role={role} salesFeaturesEnabled={salesFeaturesEnabled} readOnly={me.access.read_only} initialTab={warehouseInitialTab} businessName={me.tenant.business_name} businessLogoUrl={me.tenant.logo_url} businessPhone={me.tenant.phone} businessAddress={me.tenant.address} subscriptionStatus={me.subscription?.status??""} subscriptionPlan={me.subscription?.plan_id??"STARTER"}/>:<WarehouseOperationsView salesFeaturesEnabled={salesFeaturesEnabled} readOnly={me.access.read_only} initialLowStockFilter={warehouseLowStockFilter} onClearLowStockFilter={()=>setWarehouseLowStockFilter(false)} canRunIntegrityAudit={isOwner} canEditShelf={role === "OWNER" || role === "WAREHOUSE_ADMIN"}/>}
      </div>}
      {tab==="TX"&&<TransactionsView businessName={me.tenant.business_name} businessLogoUrl={me.tenant.logo_url} businessPhone={me.tenant.phone} businessAddress={me.tenant.address} subscriptionStatus={me.subscription?.status??""} role={role} readOnly={me.access.read_only}/>}
      {tab==="AUDIT"&&isOwner&&<AuditLogsView initialActionFilter={auditInitialAction} onClearInitialActionFilter={()=>setAuditInitialAction("")}/>}
      {tab==="AR"&&receivablesEnabled&&<ReceivablesView businessName={me.tenant.business_name} readOnly={me.access.read_only} paymentAccounts={me.tenant.payment_accounts??[]} paymentNote={me.tenant.payment_note??null} qrisImageUrl={me.tenant.qris_image_url}/> }
      {tab==="AP"&&payablesEnabled&&<PayablesView readOnly={me.access.read_only}/>}
      {tab==="RECON"&&["OWNER","CASHIER"].includes(role)&&<ReconciliationView role={role} assignedLocationId={me.user.assigned_location_id??me.location?.id??null} readOnly={me.access.read_only}/> }
      {tab==="ACT"&&!teamActivitiesEnabled&&<section className="rounded-2xl border border-slate-200 bg-white p-5"><h1 className="text-lg font-bold text-slate-900">Tindak Lanjut Tim</h1><p className="mt-2 text-sm text-slate-600">Fitur Tindak Lanjut Tim tersedia pada paket dengan staf atau tim.</p><button type="button" onClick={()=>setSubscriptionPaymentOpen(true)} className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-[#102b5c] px-4 text-sm font-semibold text-white">Pilih Paket & Pembayaran</button></section>}
      {tab==="ACT"&&!!teamActivitiesEnabled&&<ActivitiesView userId={me.user.id} role={role} readOnly={me.access.read_only} salesFeaturesEnabled={salesFeaturesEnabled}/> }
      {tab==="TEAM"&&isOwner&&<TeamLocationsView readOnly={me.access.read_only} ownerEmail={me.user.email??""} subscriptionPlan={me.subscription?.plan_id??"STARTER"} subscriptionStatus={me.subscription?.status??""} remainingDays={days} salesFeaturesEnabled={salesFeaturesEnabled} maxStaff={me.subscription?.plan?.max_staff ?? null} maxWarehouses={me.subscription?.plan?.max_warehouses ?? null} maxSalesOrStores={me.subscription?.plan?.max_sales_or_stores ?? null} extraSalesSlots={me.subscription?.extra_sales_slots ?? 0} businessName={me.tenant.business_name} logoUrl={me.tenant.logo_url} phone={me.tenant.phone} address={me.tenant.address} qrisImageUrl={me.tenant.qris_image_url} qrisPayload={me.tenant.qris_payload} paymentAccounts={me.tenant.payment_accounts??[]} paymentNote={me.tenant.payment_note??null} onPaymentInfoSaved={(value)=>setMe(current=>current?{...current,tenant:{...current.tenant,payment_accounts:value.payment_accounts,payment_note:value.payment_note}}:current)} supportWhatsapp={supportWhatsapp} onOpenSubscriptionPayment={()=>setSubscriptionPaymentOpen(true)} onContactSaved={(contact)=>setMe(current=>current?{...current,tenant:{...current.tenant,...contact}}:current)} onNameSaved={(businessName)=>setMe(current=>current?{...current,tenant:{...current.tenant,business_name:businessName}}:current)} onLogoSaved={(logoUrl)=>setMe(current=>current?{...current,tenant:{...current.tenant,logo_url:logoUrl}}:current)} onQrisSaved={(qris)=>setMe(current=>current?{...current,tenant:{...current.tenant,...qris}}:current)}/>}
      </Suspense>
    </main>
    {menuOpen&&isOwner&&<div ref={mobileMenuRef} className="fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-40 rounded-2xl border border-slate-200 bg-white p-3 shadow-xl md:hidden"><div className="mb-2 flex items-center justify-between"><b className="text-sm text-[#102b5c]">Menu Usaha</b><button type="button" aria-label="Tutup menu" onClick={()=>setMenuOpen(false)} className="grid min-h-10 min-w-10 place-items-center rounded-xl border"><X size={18}/></button></div><div className="grid grid-cols-2 gap-2"><button type="button" onClick={()=>{setTab("TEAM");setMenuOpen(false);}} className="min-h-11 rounded-xl bg-slate-50 px-3 text-left text-sm font-semibold">{me.subscription?.plan_id==="STARTER"?"Kasir & Profil":salesFeaturesEnabled?"Profil, Logo & Tim":"Profil & Logo"}</button><button type="button" onClick={()=>{setTab("ANALYTICS");setMenuOpen(false);}} className="min-h-11 rounded-xl bg-slate-50 px-3 text-left text-sm font-semibold">Analisis Bisnis</button><button type="button" onClick={()=>{setTab("AUDIT");setMenuOpen(false);}} className="min-h-11 rounded-xl bg-slate-50 px-3 text-left text-sm font-semibold">Audit Logs</button>{receivablesEnabled&&<button type="button" onClick={()=>{setTab("AR");setMenuOpen(false);}} className="min-h-11 rounded-xl bg-slate-50 px-3 text-left text-sm font-semibold">Piutang</button>}<button type="button" onClick={()=>{setTab("RECON");setMenuOpen(false);}} className="min-h-11 rounded-xl bg-slate-50 px-3 text-left text-sm font-semibold">Tutup Kasir</button>{!!teamActivitiesEnabled&&<button type="button" onClick={()=>{setTab("ACT");setMenuOpen(false);}} className="min-h-11 rounded-xl bg-slate-50 px-3 text-left text-sm font-semibold">{salesFeaturesEnabled?"Aktivitas Tim":"Aktivitas"}</button>}<button type="button" onClick={()=>{setSubscriptionPaymentOpen(true);setMenuOpen(false);}} className={"min-h-11 rounded-xl bg-[#102b5c] px-3 text-left text-sm font-semibold text-white "+(!teamActivitiesEnabled?"col-span-2":"")}>Pembayaran & Perpanjangan</button></div></div>}

    <nav aria-label="Navigasi utama" className="fixed inset-x-0 bottom-0 z-40 grid gap-1 border-t border-slate-200 bg-white px-2 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_rgba(15,23,42,.08)] md:hidden" style={{gridTemplateColumns:`repeat(${isOwner ? 5 : nav.length},minmax(0,1fr))`}}>
      {isOwner?[{id:"HOME" as Tab,label:"Dasbor",icon:LayoutDashboard},{id:"WH" as Tab,label:"Stok",icon:Package},{id:"POS" as Tab,label:"Kasir",icon:ShoppingCart},{id:"TX" as Tab,label:"Laporan",icon:Receipt}].map(item=>{const Icon=item.icon;const active=tab===item.id||(item.id==="WH"&&tab==="WOPS");return <button key={item.id} type="button" onClick={()=>{if(item.id==="WH")setWarehouseInitialTab("products");setTab(item.id);setMenuOpen(false);}} aria-current={active?"page":undefined} className={"relative flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 px-1 text-xs font-semibold "+(active?"text-[#102b5c] after:absolute after:bottom-1 after:h-0.5 after:w-8 after:rounded-full after:bg-[#0D9488]":"text-slate-500")}><Icon size={20} strokeWidth={active?2.5:2}/><span className="whitespace-nowrap">{item.label}</span></button>;}):nav.map(item=>{const Icon=item.icon;const active=(item.active??[item.id]).includes(tab);return <button key={item.id} type="button" onClick={()=>setTab(item.id)} aria-current={active?"page":undefined} className={"relative flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 px-1 text-xs font-semibold "+(active?"text-[#102b5c] after:absolute after:bottom-1 after:h-0.5 after:w-8 after:rounded-full after:bg-[#0D9488]":"text-slate-500")}><Icon size={20} strokeWidth={active?2.5:2}/><span className="whitespace-nowrap">{item.label}</span></button>;})}
      {isOwner&&<button type="button" onClick={()=>setMenuOpen(value=>!value)} aria-expanded={menuOpen} className={"flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 px-1 text-xs font-semibold "+(menuOpen?"text-[#102b5c]":"text-slate-500")}><MoreHorizontal size={20}/><span className="whitespace-nowrap">Menu</span></button>}
    </nav>
    {isOwner && subscriptionPaymentOpen && <Suspense fallback={<BrandedLoading label="Memuat pembayaran langganan..."/>}><SubscriptionPaymentModal open={subscriptionPaymentOpen} onClose={()=>setSubscriptionPaymentOpen(false)} businessName={me.tenant.business_name} ownerEmail={me.user.email??""} initialPlan={(me.subscription?.plan_id==="STARTER"||me.subscription?.plan_id==="SALES_PRO"||me.subscription?.plan_id==="WHOLESALE"?me.subscription.plan_id:"STARTER")}/></Suspense>}
  </div>;
}
