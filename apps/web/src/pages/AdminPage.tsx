import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Eye, EyeOff, X, LogOut, Menu, LayoutDashboard, Building2, BarChart3, Activity, ShieldCheck, MessageSquareText, CreditCard, Users, Megaphone, Settings, Search } from "lucide-react";
import { buildWhatsAppContactUrl } from "../lib/whatsapp";
import { supabase } from "../lib/supabase";
import { apiFetch } from "../lib/api";
import { labelPlan, labelSubscription } from "../lib/labels";
import AdminInsights from "./AdminInsights";
import { Modal, PageHeader } from "../components/ui";
import IntegrityAuditSummary from "../components/IntegrityAuditSummary";
import { TURNSTILE_SITE_KEY, TurnstileWidget } from "../components/TurnstileWidget";
import PlansPanel from "../components/admin/PlansPanel";
import BillingPanel from "../components/admin/BillingPanel";
import GlobalUsersPanel from "../components/admin/GlobalUsersPanel";
import AnnouncementsPanel from "../components/admin/AnnouncementsPanel";
import PlatformSettingsPanel from "../components/admin/PlatformSettingsPanel";

interface AdminProfile { id:string; name:string; email:string; role:"PLATFORM_ADMIN"; }
interface TenantSubscription { id:string; plan_id:string; status:string; current_period_end:string; billing_cycle?:string; created_at?:string; }
interface AdminTenant {
  id:string; business_name:string; phone:string|null; address:string|null; is_suspended:boolean; created_at:string;
  tenant_subscriptions:TenantSubscription[]; owner:{id:string;name:string;email:string;phone:string|null;last_device_type:"HP"|"TABLET"|"PC"|null;last_active_at:string|null}|null;
  users_count:number; active_users_count:number;
}
interface AdminTenantUser { id:string; name:string; email:string; role:string; is_active:boolean; }
interface AdminFeedbackCount { status:string; }
interface ApiResponse<T> { success:boolean; data:T; message?:string; error?:string; failed_auth_user_ids?:string[]; }
type AdminTab="dashboard"|"tenants"|"plans"|"billing"|"analytics"|"users"|"system"|"audit"|"announcements"|"settings"|"feedback";
interface SystemData { errors:Array<{created_at:string;request_path:string;request_method:string;error_code:string;message:string}>; admin_actions:Array<{created_at:string;action:string}>; owner_devices:{HP:number;TABLET:number;PC:number;UNKNOWN:number}; }
interface DashboardData { total:number; trial:number; trial_expiring:number; active:number; expired:number; suspended:number; estimated_mrr:number; }
interface AuditLog { id:string; created_at:string; action:string; target_tenant_id:string|null; metadata:Record<string,unknown>|null; }
interface AuditResponse { rows:AuditLog[]; total:number; limit:number; offset:number; }
const TENANT_PAGE_SIZE=50;
function MessageCircleIcon({ size = 16 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg>;
}

type TenantStatusFilter="ALL"|"TRIAL"|"TRIAL_EXPIRING"|"ACTIVE"|"EXPIRED"|"SUSPENDED";
type SubscriptionDraft={plan_id:string;status:string;billing_cycle:string;end_date:string};
const statusStyle:Record<string,string>={ACTIVE:"bg-emerald-50 text-emerald-700",TRIALING:"bg-sky-50 text-sky-700",PAST_DUE:"bg-amber-50 text-amber-800",CANCELED:"bg-slate-100 text-slate-600"};
const formatDate=(value?:string)=>value?new Intl.DateTimeFormat("id-ID",{dateStyle:"medium"}).format(new Date(value)):"Belum diatur";
const money=(value:number)=>"Rp"+Number(value||0).toLocaleString("id-ID");
const tenantStatusGroup=(tenant:AdminTenant):Exclude<TenantStatusFilter,"ALL">=>{const subscription=tenant.tenant_subscriptions?.[0];if(tenant.is_suspended)return "SUSPENDED";if(subscription?.current_period_end&&new Date(subscription.current_period_end).getTime()<Date.now())return "EXPIRED";return subscription?.status==="TRIALING"?"TRIAL":subscription?.status==="ACTIVE"?"ACTIVE":"EXPIRED";};

export default function AdminPage(){
  const [email,setEmail]=useState("");
  const [password,setPassword]=useState("");
  const [showPassword,setShowPassword]=useState(false);
  const [forgot,setForgot]=useState(false);
  const [notice,setNotice]=useState("");
  const [admin,setAdmin]=useState<AdminProfile|null>(null);
  const [tenants,setTenants]=useState<AdminTenant[]>([]);
  const [tenantOffset,setTenantOffset]=useState(0);
  const [tenantHasMore,setTenantHasMore]=useState(false);
  const [systemData,setSystemData]=useState<SystemData|null>(null);
  const [systemLoading,setSystemLoading]=useState(false);
  const [cleanupConfirm,setCleanupConfirm]=useState(false);
  const [error,setError]=useState("");
  const errorRef=useRef(error);
  errorRef.current=error;
  const [loading,setLoading]=useState(false);
  const [checking,setChecking]=useState(true);
  const [captchaToken,setCaptchaToken]=useState("");
  const [captchaKey,setCaptchaKey]=useState(0);
  const [tenantQuery,setTenantQuery]=useState("");
  const [tenantStatusFilter,setTenantStatusFilter]=useState<TenantStatusFilter>("ALL");
  const [activeTab,setActiveTab]=useState<AdminTab>("dashboard");
  const [sidebarOpen,setSidebarOpen]=useState(false);
  const [quickJumpOpen,setQuickJumpOpen]=useState(false);
  const [quickJumpQuery,setQuickJumpQuery]=useState("");
  const [dashboardData,setDashboardData]=useState<DashboardData|null>(null);
  const [auditRows,setAuditRows]=useState<AuditLog[]>([]);
  const [auditAction,setAuditAction]=useState("");
  const [auditOffset,setAuditOffset]=useState(0);
  const [auditTotal,setAuditTotal]=useState(0);
  const [auditLoading,setAuditLoading]=useState(false);
  const [manageTenantId,setManageTenantId]=useState<string|null>(null);
  const [tenantUsers,setTenantUsers]=useState<AdminTenantUser[]>([]);
  const [usersLoading,setUsersLoading]=useState(false);
  const [draft,setDraft]=useState<SubscriptionDraft>({plan_id:"STARTER",status:"TRIALING",billing_cycle:"MONTHLY",end_date:""});
  const [newFeedbackCount,setNewFeedbackCount]=useState(0);
  const [confirmDeleteName,setConfirmDeleteName]=useState("");
  const [integrityAudit,setIntegrityAudit]=useState<Record<string,unknown>|null>(null);
  const [integrityAuditLoading,setIntegrityAuditLoading]=useState(false);

  useEffect(()=>{
    if(!admin)return;
    const onKeyDown=(event:KeyboardEvent)=>{
      const target=event.target as HTMLElement|null;
      if(target&&(["INPUT","TEXTAREA","SELECT"].includes(target.tagName)||target.isContentEditable))return;
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="k"){event.preventDefault();setQuickJumpQuery("");setQuickJumpOpen(true);}
    };
    window.addEventListener("keydown",onKeyDown);
    return()=>window.removeEventListener("keydown",onKeyDown);
  },[admin]);
  const loadTenants=useCallback(async(offset=0)=>{
    const result=await apiFetch<ApiResponse<AdminTenant[]>>("/api/superadmin/tenants?limit="+TENANT_PAGE_SIZE+"&offset="+offset);
    if(!result.ok)throw new Error(result.data?.message||result.data?.error||"Gagal memuat daftar usaha.");
    const rows=result.data.data??[];
    setTenants(rows);
    setTenantOffset(offset);
    setTenantHasMore(rows.length===TENANT_PAGE_SIZE);
  },[]);
  const loadDashboard=useCallback(async()=>{
    const result=await apiFetch<ApiResponse<DashboardData>>("/api/superadmin/dashboard");
    if(!result.ok)throw new Error(result.data?.message||"Gagal memuat ringkasan platform.");
    setDashboardData(result.data.data);
  },[]);
  const verifyAdmin=useCallback(async()=>{
    const result=await apiFetch<ApiResponse<AdminProfile>>("/api/superadmin/me");
    if(!result.ok){await supabase.auth.signOut();throw new Error(result.data?.message||"Akun ini tidak memiliki akses Superadmin.");}
    setAdmin(result.data.data);
    await Promise.all([loadTenants(),loadDashboard()]);
  },[loadTenants,loadDashboard]);
  useEffect(()=>{
    let active=true;
    async function initialize(){
      try{const {data}=await supabase.auth.getSession();if(!active)return;if(data.session)await verifyAdmin();}
      catch(cause){if(active)setError(cause instanceof Error?cause.message:"Gagal memeriksa sesi.");}
      finally{if(active)setChecking(false);}
    }
    void initialize();
    return()=>{active=false;};
  },[verifyAdmin]);

  const loadAuditLogs=useCallback(async(offset=0,action=auditAction)=>{
    setAuditLoading(true);setError("");
    try{
      const params=new URLSearchParams({limit:"25",offset:String(offset)});
      if(action.trim())params.set("action",action.trim());
      const result=await apiFetch<ApiResponse<AuditResponse>>("/api/superadmin/audit-logs?"+params.toString());
      if(!result.ok)throw new Error(result.data?.message||"Gagal memuat audit keamanan.");
      setAuditRows(result.data.data.rows??[]);
      setAuditTotal(result.data.data.total??0);
      setAuditOffset(offset);
    }catch(cause){setError(cause instanceof Error?cause.message:"Gagal memuat audit keamanan.");}
    finally{setAuditLoading(false);}
  },[auditAction]);
  const handleNewCount=useCallback((count:number)=>setNewFeedbackCount(count),[]);
  useEffect(()=>{
    if(!admin)return;
    let active=true;
    void apiFetch<ApiResponse<AdminFeedbackCount[]>>("/api/superadmin/reports").then(result=>{
      if(active&&result.ok)setNewFeedbackCount((result.data.data??[]).filter(report=>report.status==="NEW").length);
    }).catch(()=>undefined);
    return()=>{active=false;};
  },[admin]);

  const selectedTenant=tenants.find(tenant=>tenant.id===manageTenantId)??null;
  const tenantCounts=useMemo(()=>({total:tenants.length,trial:tenants.filter(tenant=>tenantStatusGroup(tenant)==="TRIAL").length,active:tenants.filter(tenant=>tenantStatusGroup(tenant)==="ACTIVE").length,other:tenants.filter(tenant=>["EXPIRED","SUSPENDED"].includes(tenantStatusGroup(tenant))).length}),[tenants]);
  const expiringTrials=tenants.filter(tenant=>tenantStatusGroup(tenant)==="TRIAL"&&tenant.tenant_subscriptions?.[0]?.current_period_end&&new Date(tenant.tenant_subscriptions[0].current_period_end).getTime()>=Date.now()&&new Date(tenant.tenant_subscriptions[0].current_period_end).getTime()<=Date.now()+3*86400000);
  const deviceCounts=tenants.reduce((counts,tenant)=>{const type=tenant.owner?.last_device_type;if(type==="HP"||type==="TABLET"||type==="PC")counts[type]++;return counts;},{HP:0,TABLET:0,PC:0});
  const visibleTenants=useMemo(()=>tenants.filter(tenant=>{const end=Date.parse(tenant.tenant_subscriptions?.[0]?.current_period_end??"");const expiring=tenantStatusGroup(tenant)==="TRIAL"&&Number.isFinite(end)&&end>=Date.now()&&end<=Date.now()+3*86400000;const statusMatch=tenantStatusFilter==="ALL"||(tenantStatusFilter==="TRIAL_EXPIRING"?expiring:tenantStatusGroup(tenant)===tenantStatusFilter);return statusMatch&&[tenant.business_name,tenant.owner?.name??"",tenant.owner?.email??""].some(value=>value.toLocaleLowerCase("id-ID").includes(tenantQuery.toLocaleLowerCase("id-ID")));}),[tenants,tenantQuery,tenantStatusFilter]);

  const handleCaptchaToken=useCallback((token:string)=>{
    setCaptchaToken(token);
    if(token&&errorRef.current==="Selesaikan verifikasi keamanan terlebih dahulu.")setError("");
  },[]);
  async function handleResetRequest(){
    if(TURNSTILE_SITE_KEY&&!captchaToken){setError("Selesaikan verifikasi keamanan terlebih dahulu.");return;}
    const token=captchaToken;setCaptchaToken("");setCaptchaKey(value=>value+1);
    setLoading(true);setError("");setNotice("");
    try{const {error:resetError}=await supabase.auth.resetPasswordForEmail(email.trim(),{redirectTo:`${window.location.origin}/admin`,captchaToken:token||undefined});if(resetError)throw resetError;setNotice("Jika email terdaftar, tautan reset kata sandi akan dikirim. Periksa kotak masuk dan folder spam.");}
    catch(cause){setError(cause instanceof Error?cause.message:"Gagal mengirim tautan reset.");}
    finally{setLoading(false);}
  }
  async function handleLogin(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(TURNSTILE_SITE_KEY&&!captchaToken){setError("Selesaikan verifikasi keamanan terlebih dahulu.");return;}
    const token=captchaToken;setCaptchaToken("");setCaptchaKey(value=>value+1);
    setLoading(true);setError("");
    try{const {error:loginError}=await supabase.auth.signInWithPassword({email:email.trim(),password,options:{captchaToken:token||undefined}});if(loginError)throw new Error("Email atau kata sandi tidak valid.");await verifyAdmin();}
    catch(cause){setAdmin(null);setTenants([]);setError(cause instanceof Error?cause.message:"Login Superadmin gagal.");}
    finally{setLoading(false);}
  }
  async function handleLogout(){
    await supabase.auth.signOut();setAdmin(null);setTenants([]);setDashboardData(null);setAuditRows([]);setAuditTotal(0);setSystemData(null);setPassword("");setManageTenantId(null);setActiveTab("dashboard");
  }
  async function openManage(tenant:AdminTenant){
    setManageTenantId(tenant.id);setError("");setNotice("");setConfirmDeleteName("");setIntegrityAudit(null);
    const sub=tenant.tenant_subscriptions?.[0];
    setDraft({plan_id:sub?.plan_id??"STARTER",status:sub?.status??"TRIALING",billing_cycle:sub?.billing_cycle??"MONTHLY",end_date:sub?.current_period_end?new Date(sub.current_period_end).toISOString().slice(0,10):""});
    setTenantUsers([]);setUsersLoading(true);
    try{const result=await apiFetch<ApiResponse<AdminTenantUser[]>>("/api/superadmin/tenants/"+tenant.id+"/users");if(!result.ok)throw new Error(result.data.message||"Gagal memuat akun staf.");setTenantUsers(result.data.data??[]);}
    catch(cause){setError(cause instanceof Error?cause.message:"Gagal memuat akun staf.");}
    finally{setUsersLoading(false);}
  }
  async function runTenantIntegrityAudit(){
    if(!selectedTenant)return;
    setIntegrityAuditLoading(true);setError("");setIntegrityAudit(null);
    try{
      const result=await apiFetch<ApiResponse<Record<string,unknown>>>("/api/superadmin/tenants/"+selectedTenant.id+"/integrity-audit");
      if(!result.ok)throw new Error(result.data?.message||"Gagal menjalankan pemeriksaan integritas stok.");
      setIntegrityAudit(result.data.data);
    }catch(cause){setError(cause instanceof Error?cause.message:"Gagal menjalankan pemeriksaan integritas stok.");}
    finally{setIntegrityAuditLoading(false);}
  }

  async function saveSubscription(extra:{extend_days?:number;current_period_end?:string}={}){
    if(!selectedTenant)return;
    setLoading(true);setError("");setNotice("");
    try{
      const result=await apiFetch<ApiResponse<TenantSubscription>>("/api/superadmin/tenants/"+selectedTenant.id+"/subscription",{method:"PATCH",body:JSON.stringify({...draft,...extra})});
      if(!result.ok)throw new Error(result.data.message||"Gagal memperbarui langganan.");
      setTenants(rows=>rows.map(row=>row.id===selectedTenant.id?{...row,tenant_subscriptions:[result.data.data]}:row));
      setDraft(current=>({...current,end_date:result.data.data.current_period_end?new Date(result.data.data.current_period_end).toISOString().slice(0,10):current.end_date}));
      setNotice("Paket dan masa aktif "+selectedTenant.business_name+" berhasil diperbarui.");
    }catch(cause){setError(cause instanceof Error?cause.message:"Gagal memperbarui langganan.");}
    finally{setLoading(false);}
  }
  async function deleteTenantPermanently(){
    if(!selectedTenant||confirmDeleteName.trim()!==selectedTenant.business_name.trim())return;
    setLoading(true);setError("");setNotice("");
    try{
      const result=await apiFetch<ApiResponse<{tenant_id:string;deleted_user_count:number;failed_auth_user_ids?:string[]}>>("/api/superadmin/tenants/"+selectedTenant.id,{method:"DELETE",body:JSON.stringify({confirm_name:confirmDeleteName.trim()})});
      if(!result.ok){
        if(result.data?.failed_auth_user_ids?.length){setManageTenantId(null);await loadTenants();setNotice("Data usaha telah dihapus, tetapi "+result.data.failed_auth_user_ids.length+" akun autentikasi gagal dibersihkan. Perlu tindak lanjut manual.");}
        throw new Error(result.data.message||"Gagal menghapus usaha.");
      }
      const deletedName=selectedTenant.business_name;
      setManageTenantId(null);setConfirmDeleteName("");
      await loadTenants();
      setNotice("Usaha "+deletedName+" berhasil dihapus permanen.");
    }catch(cause){setError(cause instanceof Error?cause.message:"Penghapusan usaha gagal.");}
    finally{setLoading(false);}
  }

  async function loadSystem(){
    setSystemLoading(true);setError("");
    try{const result=await apiFetch<ApiResponse<SystemData>>("/api/superadmin/system");if(!result.ok)throw new Error(result.data.message||"Gagal memuat ringkasan sistem.");setSystemData(result.data.data);}
    catch(cause){setError(cause instanceof Error?cause.message:"Gagal memuat ringkasan sistem.");}
    finally{setSystemLoading(false);}
  }
  async function cleanupLogs(){
    setLoading(true);setError("");setNotice("");
    try{const result=await apiFetch<ApiResponse<{days:number}>>("/api/superadmin/maintenance/cleanup-logs",{method:"POST",body:JSON.stringify({days:30})});if(!result.ok)throw new Error(result.data.message||"Pembersihan log gagal.");setNotice("Log yang berusia lebih dari 30 hari berhasil dibersihkan.");setCleanupConfirm(false);await loadSystem();}
    catch(cause){setError(cause instanceof Error?cause.message:"Pembersihan log gagal.");}
    finally{setLoading(false);}
  }
  async function toggleSuspend(){
    if(!selectedTenant)return;
    setLoading(true);setError("");setNotice("");
    try{
      const suspended=!selectedTenant.is_suspended;
      const result=await apiFetch<ApiResponse<{id:string;is_suspended:boolean}>>("/api/superadmin/tenants/"+selectedTenant.id+"/suspend",{method:"PATCH",body:JSON.stringify({is_suspended:suspended})});
      if(!result.ok)throw new Error(result.data.message||"Gagal mengubah akses usaha.");
      setTenants(rows=>rows.map(row=>row.id===selectedTenant.id?{...row,is_suspended:result.data.data.is_suspended}:row));
      setNotice(suspended?"Akses usaha ditangguhkan.":"Akses usaha berhasil diaktifkan.");
    }catch(cause){setError(cause instanceof Error?cause.message:"Gagal mengubah akses usaha.");}
    finally{setLoading(false);}
  }
  if(checking)return <main className="grid min-h-[100svh] place-items-center bg-slate-50 p-4"><div className="relative grid h-16 w-16 place-items-center" role="status" aria-label="Memuat Control Panel"><div className="absolute inset-0 animate-spin rounded-full border-4 border-slate-200 border-t-[#0D9488] motion-reduce:animate-none"/><img src="/favicon.svg" alt="" className="h-9 w-9 object-contain"/></div></main>;

  if(!admin)return <main className="relative grid min-h-[100svh] items-start justify-items-center overflow-hidden bg-slate-50 px-4 pb-4 pt-5 sm:items-center sm:p-4"><div className="pointer-events-none absolute inset-x-0 top-0 h-64 bg-gradient-to-br from-[#102b5c] to-[#0D9488]"/><form onSubmit={handleLogin} className="relative w-full max-w-md space-y-3.5 rounded-2xl border border-slate-200 bg-white p-5 shadow-xl sm:space-y-4 sm:p-8">
    <img src="/logo/jalurstok-logo-tagline.svg" alt="JalurStok — Stok Terlacak, Usaha Tenang." className="mx-auto mb-6 h-auto w-full max-w-[165px] sm:mb-5 sm:max-w-[180px]"/>
    <div><p className="text-xs font-bold uppercase tracking-[0.18em] text-[#0D9488]">SaaS Control Center</p><h1 className="mt-1 text-2xl font-bold text-[#102b5c]">Login Superadmin</h1><p className="mt-1 text-sm leading-6 text-slate-600">Masuk menggunakan akun administrator platform yang terdaftar.</p></div>
    <label className="block space-y-1"><span className="text-sm font-semibold text-slate-700">Email</span><input autoComplete="username" required type="email" value={email} onChange={event=>setEmail(event.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm outline-none focus:border-[#0D9488] focus:ring-2 focus:ring-teal-100" placeholder="admin@jalurstok.my.id"/></label>
    {!forgot&&<label className="block space-y-1"><span className="text-sm font-semibold text-slate-700">Kata sandi</span><span className="relative block"><input autoComplete="current-password" required minLength={6} type={showPassword?"text":"password"} value={password} onChange={event=>setPassword(event.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 pr-12 text-sm outline-none focus:border-[#0D9488] focus:ring-2 focus:ring-teal-100"/><button type="button" aria-label={showPassword?"Sembunyikan kata sandi":"Tampilkan kata sandi"} onClick={()=>setShowPassword(value=>!value)} className="absolute inset-y-0 right-3 text-slate-500">{showPassword?<EyeOff size={18}/>:<Eye size={18}/>}</button></span></label>}
    {!forgot&&<button type="button" onClick={()=>{setForgot(true);setError("");setNotice("");}} className="text-sm font-semibold text-[#102b5c] underline">Lupa kata sandi?</button>}
    {forgot&&<div className="space-y-2"><button type="button" disabled={loading||!email.trim()} onClick={()=>void handleResetRequest()} className="min-h-11 w-full rounded-xl border border-[#102b5c] text-sm font-semibold text-[#102b5c] disabled:opacity-50">{loading?"Mengirim...":"Kirim tautan reset kata sandi"}</button><button type="button" onClick={()=>{setForgot(false);setCaptchaToken("");setCaptchaKey(value=>value+1);setNotice("");setError("");}} className="w-full text-xs text-slate-600 underline">Kembali ke login</button></div>}
    {TURNSTILE_SITE_KEY&&<TurnstileWidget key={captchaKey} onToken={handleCaptchaToken}/>}
    {notice&&<p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}{error&&<p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    {!forgot&&<button disabled={loading} className="min-h-11 w-full rounded-xl bg-[#102b5c] px-4 text-sm font-bold text-white hover:bg-[#1b477f] disabled:opacity-50">{loading?"Memeriksa akses...":"Masuk sebagai Superadmin"}</button>}
    <a href="/" className="block pt-1 text-center text-xs font-medium text-slate-500 underline">Kembali ke aplikasi usaha</a>
  </form></main>;

  const tabs:[AdminTab,string,typeof LayoutDashboard][]=[
    ["dashboard","Dashboard",LayoutDashboard],
    ["tenants","Tenant Management",Building2],
    ["plans","Subscription & Plans",CreditCard],
    ["billing","Billing & Payments",CreditCard],
    ["analytics","Revenue Analytics",BarChart3],
    ["users","User Management",Users],
    ["system","System Monitoring",Activity],
    ["audit","Security & Audit Logs",ShieldCheck],
    ["announcements","Announcements",Megaphone],
    ["settings","Platform Settings",Settings],
    ["feedback","Masukan & Saran",MessageSquareText]
  ];
  const quickJumpResults=quickJumpQuery.trim().toLocaleLowerCase("id-ID");
  const quickTenantMatches=tenants.filter(tenant=>[tenant.business_name,tenant.owner?.name??"",tenant.owner?.email??""].some(value=>value.toLocaleLowerCase("id-ID").includes(quickJumpResults))).slice(0,8);
  const quickTabMatches=tabs.filter(([id,label])=>(id+" "+label).toLocaleLowerCase("id-ID").includes(quickJumpResults));
  const openLoadedTenant=(tenant:AdminTenant)=>{
    setManageTenantId(tenant.id);setError("");setNotice("");setConfirmDeleteName("");setIntegrityAudit(null);
    const sub=tenant.tenant_subscriptions?.[0];
    setDraft({plan_id:sub?.plan_id??"STARTER",status:sub?.status??"TRIALING",billing_cycle:sub?.billing_cycle??"MONTHLY",end_date:sub?.current_period_end?new Date(sub.current_period_end).toISOString().slice(0,10):""});
    setTenantUsers([]);setUsersLoading(false);setQuickJumpOpen(false);
  };
  return <main className="min-h-[100svh] bg-slate-50">
    <header className="sticky top-0 z-20 border-b border-slate-200 bg-white shadow-sm"><div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-3 sm:gap-3 sm:px-6 sm:py-4"><div className="flex min-w-0 items-center gap-2 sm:gap-3"><img src="/logo/jalurstok-logo.svg" alt="JalurStok" className="h-8 w-auto max-w-[88px] shrink-0 object-contain sm:h-9 sm:max-w-[150px]"/><div className="min-w-0"><p className="hidden text-xs font-bold uppercase tracking-wide text-[#0D9488] sm:block">JalurStok</p><h1 className="whitespace-nowrap text-sm font-bold leading-tight text-[#102b5c] sm:text-xl">SaaS Control Center</h1><p className="hidden truncate text-xs text-slate-500 sm:block">Administrator platform</p></div></div><button type="button" onClick={()=>{setQuickJumpQuery("");setQuickJumpOpen(true);}} aria-label="Cari cepat (Ctrl+K)" className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border border-slate-200 px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:px-3"><Search size={15}/><span className="hidden sm:inline">Cari cepat</span><kbd className="hidden rounded border border-slate-200 px-1.5 py-0.5 text-[10px] sm:inline">Ctrl K</kbd></button><button type="button" aria-label="Keluar dari Super Admin" onClick={()=>void handleLogout()} className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:gap-2 sm:px-3 sm:text-sm"><LogOut size={15}/><span className="hidden sm:inline">Keluar</span></button></div></header>
    <section className="mx-auto max-w-7xl space-y-5 px-4 py-5 sm:px-6 sm:py-7">
      {error&&<p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      {notice&&<p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
      <div className="grid gap-5 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <aside className="min-w-0 lg:w-64">
          <button type="button" aria-label="Buka menu navigasi" aria-expanded={sidebarOpen} onClick={()=>setSidebarOpen(value=>!value)} className="flex min-h-11 w-full items-center justify-between rounded-xl border border-slate-200 bg-white px-4 text-sm font-bold text-[#102b5c] shadow-sm lg:hidden"><span className="inline-flex items-center gap-2"><Menu size={18}/>Menu SaaS</span>{sidebarOpen?<X size={18}/>:null}</button>
          <nav aria-label="Navigasi SaaS Control Center" className={(sidebarOpen?"mt-2 grid":"hidden")+" gap-1 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm lg:mt-0 lg:grid lg:sticky lg:top-24"}>
            {tabs.map(([id,label,Icon])=><button key={id} type="button" onClick={()=>{setActiveTab(id);setSidebarOpen(false);if(id==="system")void loadSystem();if(id==="audit")void loadAuditLogs(0);}} aria-current={activeTab===id?"page":undefined} className={"flex min-h-11 items-center gap-3 rounded-xl px-3 text-left text-sm font-bold "+(activeTab===id?"bg-[#102b5c] text-white shadow-sm":"text-slate-600 hover:bg-slate-50")}><Icon size={18} className="shrink-0"/><span className="min-w-0 flex-1">{label}</span>{id==="feedback"&&newFeedbackCount>0&&<span className={"inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-xs "+(activeTab===id?"bg-white text-[#102b5c]":"bg-rose-100 text-rose-700")}>{newFeedbackCount}</span>}</button>)}
          </nav>
        </aside>
        <div className="min-w-0 space-y-4">
      {activeTab==="dashboard"&&<section className="space-y-4">
        <PageHeader eyebrow="Ikhtisar platform" title="Dashboard" description="Ringkasan tenant dan estimasi pendapatan berdasarkan data langganan aktual."/>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          {([["Total Tenant",dashboardData?.total??0,"text-[#102b5c]"],["Trial",dashboardData?.trial??0,"text-sky-700"],["Trial Segera Habis",dashboardData?.trial_expiring??0,"text-amber-700"],["Aktif",dashboardData?.active??0,"text-emerald-700"],["Expired",dashboardData?.expired??0,"text-slate-700"],["Suspended",dashboardData?.suspended??0,"text-rose-700"]] as [string,number,string][]).map(([label,value,color])=><article key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold text-slate-500">{label}</p><p className={"mt-2 text-2xl font-bold tabular-nums "+color}>{value.toLocaleString("id-ID")}</p></article>)}
        </div>
        <article className="rounded-2xl bg-gradient-to-br from-[#102b5c] to-[#1b477f] p-5 text-white shadow-sm"><p className="text-sm font-semibold text-blue-100">Estimasi MRR Bulanan</p><p className="mt-2 text-3xl font-bold tabular-nums">{money(dashboardData?.estimated_mrr??0)}</p><p className="mt-1 text-xs text-blue-100">Estimasi dari paket tenant berstatus aktif, bukan angka pembayaran aktual.</p></article>
        <div className="grid gap-3 sm:grid-cols-2"><button type="button" onClick={()=>setActiveTab("tenants")} className="flex min-h-16 items-center justify-between rounded-xl border border-slate-200 bg-white p-4 text-left font-bold text-[#102b5c] shadow-sm">Tenant Management <Building2 size={18}/></button><button type="button" onClick={()=>{setActiveTab("system");void loadSystem();}} className="flex min-h-16 items-center justify-between rounded-xl border border-slate-200 bg-white p-4 text-left font-bold text-[#102b5c] shadow-sm">System Monitoring <Activity size={18}/></button></div>
        <button type="button" disabled={loading} onClick={()=>void loadDashboard()} className="min-h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700">Muat ulang ringkasan</button>
      </section>}
      {activeTab==="analytics"&&<><span className="sr-only">Ringkasan & Laba</span><AdminInsights activeTab="analytics" onNewCount={handleNewCount}/></>}
      {activeTab==="feedback"&&<AdminInsights activeTab="feedback" onNewCount={handleNewCount}/>}
      {activeTab==="plans"&&<PlansPanel/>}
      {activeTab==="billing"&&<BillingPanel/>}
      {activeTab==="users"&&<GlobalUsersPanel/>}
      {activeTab==="announcements"&&<AnnouncementsPanel/>}
      {activeTab==="settings"&&<PlatformSettingsPanel/>}
      {activeTab==="system"&&<SystemPanel data={systemData} loading={systemLoading} onRefresh={()=>void loadSystem()} onCleanup={()=>setCleanupConfirm(true)}/>}
      {activeTab==="audit"&&<section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-wide text-[#0D9488]">Jejak aktivitas platform</p><h2 className="text-xl font-bold text-[#102b5c]">Security & Audit Logs</h2><p className="text-sm text-slate-600">Catatan tindakan administrator yang telah disimpan oleh API.</p></div><button type="button" disabled={auditLoading} onClick={()=>void loadAuditLogs(auditOffset)} className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold">Muat ulang</button></div>
        <form className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white p-3 sm:flex-row" onSubmit={event=>{event.preventDefault();void loadAuditLogs(0,auditAction);}}><label className="min-w-0 flex-1 space-y-1 text-xs font-semibold text-slate-600">Filter action<input value={auditAction} maxLength={100} onChange={event=>setAuditAction(event.target.value)} placeholder="Contoh: UPDATE_TENANT" className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm"/></label><button disabled={auditLoading} className="min-h-11 rounded-xl bg-[#102b5c] px-5 text-sm font-bold text-white">Terapkan</button></form>
        {auditLoading?<p role="status" className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-500">Memuat audit log...</p>:<div className="space-y-2">{auditRows.map(row=><article key={row.id} className="space-y-2 rounded-xl border border-slate-200 bg-white p-4"><div className="flex flex-wrap items-center justify-between gap-2"><strong className="break-all text-sm text-[#102b5c]">{row.action}</strong><time className="text-xs text-slate-500">{formatDate(row.created_at)}</time></div><p className="text-xs text-slate-500">Tenant target: {row.target_tenant_id??"—"}</p>{row.metadata&&Object.keys(row.metadata).length>0&&<pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-xs text-slate-600">{JSON.stringify(row.metadata,null,2)}</pre>}</article>)}{auditRows.length===0&&<p className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">Tidak ada audit log untuk filter ini.</p>}</div>}
        <div className="flex items-center justify-between gap-3"><span className="text-xs text-slate-500">{auditTotal.toLocaleString("id-ID")} catatan · halaman {Math.floor(auditOffset/25)+1}</span><div className="flex gap-2"><button type="button" disabled={auditLoading||auditOffset===0} onClick={()=>void loadAuditLogs(Math.max(0,auditOffset-25))} className="min-h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold disabled:opacity-40">Sebelumnya</button><button type="button" disabled={auditLoading||auditOffset+25>=auditTotal} onClick={()=>void loadAuditLogs(auditOffset+25)} className="min-h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold disabled:opacity-40">Berikutnya</button></div></div>
      </section>}
      {activeTab==="tenants"&&<section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-wide text-[#0D9488]">Administrasi tenant</p><h2 className="text-xl font-bold text-[#102b5c]">Daftar Usaha</h2><p className="text-sm text-slate-600">Kelola paket, masa aktif, akses, dan akun staf per usaha.</p></div><button type="button" disabled={loading} onClick={()=>void loadTenants().catch(cause=>setError(cause instanceof Error?cause.message:"Gagal memuat usaha."))} className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 disabled:opacity-50">Muat ulang</button></div>
        <div className="grid gap-3 sm:grid-cols-3"><article className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs font-semibold text-slate-500">Estimasi MRR · halaman ini</p><p className="mt-1 text-xl font-extrabold text-[#102b5c]">{money(dashboardData?.estimated_mrr??0)}</p></article><button type="button" onClick={()=>setTenantStatusFilter("TRIAL_EXPIRING")} className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-left"><p className="text-xs font-semibold text-amber-800">Trial Habis ≤ 3 Hari</p><p className="mt-1 text-xl font-extrabold text-amber-900">{expiringTrials.length}</p><span className="text-xs text-amber-800">Filter follow-up</span></button><article className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs font-semibold text-slate-500">Perangkat Owner · halaman ini</p><p className="mt-1 text-sm font-bold text-[#102b5c]">HP {deviceCounts.HP} · Tablet {deviceCounts.TABLET} · PC {deviceCounts.PC}</p></article></div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4"><article className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm"><p className="text-xs font-semibold text-slate-500">Total Usaha</p><p className="mt-1 text-2xl font-bold tabular-nums text-[#102b5c]">{tenantCounts.total.toLocaleString("id-ID")}</p></article><article className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm"><p className="text-xs font-semibold text-slate-500">Trial</p><p className="mt-1 text-2xl font-bold tabular-nums text-sky-700">{tenantCounts.trial.toLocaleString("id-ID")}</p></article><article className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm"><p className="text-xs font-semibold text-slate-500">Aktif</p><p className="mt-1 text-2xl font-bold tabular-nums text-emerald-700">{tenantCounts.active.toLocaleString("id-ID")}</p></article><article className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm"><p className="text-xs font-semibold text-slate-500">Lainnya / Nonaktif</p><p className="mt-1 text-2xl font-bold tabular-nums text-slate-700">{tenantCounts.other.toLocaleString("id-ID")}</p></article></div>
        <div className="flex flex-wrap gap-2" aria-label="Filter status langganan">{([["ALL","Semua"],["TRIAL","Trial"],["ACTIVE","Aktif"],["EXPIRED","Kedaluwarsa"],["SUSPENDED","Ditangguhkan"]] as [TenantStatusFilter,string][]).map(([value,label])=><button key={value} type="button" aria-pressed={tenantStatusFilter===value} onClick={()=>setTenantStatusFilter(value)} className={"min-h-10 rounded-full border px-3 text-xs font-bold transition "+(tenantStatusFilter===value?"border-[#102b5c] bg-[#102b5c] text-white":"border-slate-200 bg-white text-slate-600 hover:bg-slate-50")}>{label}</button>)}</div>
        <label className="block space-y-1"><span className="text-xs font-semibold text-slate-600">Cari usaha atau pemilik</span><input value={tenantQuery} onChange={event=>setTenantQuery(event.target.value)} placeholder="Nama usaha, nama pemilik, atau email..." className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm shadow-sm"/></label>
        <div className="flex items-center justify-between gap-3"><p className="text-xs text-slate-500">Halaman {Math.floor(tenantOffset/TENANT_PAGE_SIZE)+1} · {tenants.length} usaha dimuat</p><div className="flex gap-2"><button type="button" disabled={tenantOffset===0} onClick={()=>void loadTenants(Math.max(0,tenantOffset-TENANT_PAGE_SIZE))} className="min-h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold disabled:opacity-40">Sebelumnya</button><button type="button" disabled={!tenantHasMore} onClick={()=>void loadTenants(tenantOffset+TENANT_PAGE_SIZE)} className="min-h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold disabled:opacity-40">Berikutnya</button></div></div>
        <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm lg:block"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3">Nama Usaha & Pemilik</th><th className="px-4 py-3">Paket</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Masa Aktif</th><th className="px-4 py-3">Staf</th><th className="px-4 py-3">Akses</th><th className="px-4 py-3 text-right">Aksi</th></tr></thead><tbody className="divide-y divide-slate-100">{visibleTenants.map(tenant=>{const sub=tenant.tenant_subscriptions?.[0];return <tr key={tenant.id} className="hover:bg-slate-50/70"><td className="px-4 py-3"><p className="font-bold text-slate-900">{tenant.business_name}</p><p className="text-xs text-slate-500">{tenant.owner?.name??"Pemilik belum tersedia"} · {tenant.owner?.email??"—"}</p><p className="text-[11px] text-slate-500">Perangkat: {tenant.owner?.last_device_type==="HP"?"HP":tenant.owner?.last_device_type==="TABLET"?"Tablet":tenant.owner?.last_device_type==="PC"?"PC":"Belum tercatat"}</p>{buildWhatsAppContactUrl(tenant.phone??tenant.owner?.phone)&&<p className="mt-1 text-xs text-slate-600">{tenant.phone??tenant.owner?.phone}</p>}{buildWhatsAppContactUrl(tenant.phone??tenant.owner?.phone,`Halo pemilik ${tenant.business_name}, saya dari tim JalurStok.`)?<a href={buildWhatsAppContactUrl(tenant.phone??tenant.owner?.phone,`Halo pemilik ${tenant.business_name}, saya dari tim JalurStok.`)!} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#0D9488] px-3 text-xs font-bold text-white hover:bg-[#0f766e]"><MessageCircleIcon size={14}/>Hubungi WA</a>:<p className="mt-1 text-xs text-slate-500">Nomor telepon belum diisi</p>}</td><td className="px-4 py-3 font-medium text-slate-700">{labelPlan(sub?.plan_id)}</td><td className="px-4 py-3"><span className={"rounded-full px-2.5 py-1 text-xs font-bold "+(statusStyle[sub?.status??""]??"bg-slate-100 text-slate-600")}>{sub?.status?labelSubscription(sub.status):"Belum ada"}</span></td><td className="px-4 py-3 text-slate-600">{formatDate(sub?.current_period_end)}</td><td className="px-4 py-3 text-slate-700">{tenant.active_users_count}/{tenant.users_count} aktif</td><td className="px-4 py-3"><span className={"rounded-full px-2.5 py-1 text-xs font-bold "+(tenant.is_suspended?"bg-rose-50 text-rose-700":"bg-emerald-50 text-emerald-700")}>{tenant.is_suspended?"Ditangguhkan":"Aktif"}</span></td><td className="px-4 py-3 text-right"><button type="button" onClick={()=>void openManage(tenant)} className="min-h-10 rounded-xl bg-[#102b5c] px-4 text-xs font-bold text-white">Kelola</button></td></tr>;})}</tbody></table>{visibleTenants.length===0&&<p className="p-8 text-center text-sm text-slate-500">Usaha tidak ditemukan.</p>}</div>
        <div className="space-y-3 lg:hidden">{visibleTenants.map(tenant=>{const sub=tenant.tenant_subscriptions?.[0];return <article key={tenant.id} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><h3 className="font-bold text-slate-900">{tenant.business_name}</h3><p className="mt-1 text-xs text-slate-500">{tenant.owner?.name??"Pemilik belum tersedia"}</p><p className="break-all text-xs text-slate-500">{tenant.owner?.email??"—"}</p><p className="text-[11px] text-slate-500">Perangkat: {tenant.owner?.last_device_type==="HP"?"HP":tenant.owner?.last_device_type==="TABLET"?"Tablet":tenant.owner?.last_device_type==="PC"?"PC":"Belum tercatat"}</p>{buildWhatsAppContactUrl(tenant.phone??tenant.owner?.phone)&&<p className="mt-1 text-xs text-slate-600">{tenant.phone??tenant.owner?.phone}</p>}{buildWhatsAppContactUrl(tenant.phone??tenant.owner?.phone,`Halo pemilik ${tenant.business_name}, saya dari tim JalurStok.`)?<a href={buildWhatsAppContactUrl(tenant.phone??tenant.owner?.phone,`Halo pemilik ${tenant.business_name}, saya dari tim JalurStok.`)!} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#0D9488] px-3 text-xs font-bold text-white"><MessageCircleIcon size={14}/>Hubungi WA</a>:<p className="mt-1 text-xs text-slate-500">Nomor telepon belum diisi</p>}</div><span className={"shrink-0 rounded-full px-2 py-1 text-xs font-bold "+(tenant.is_suspended?"bg-rose-50 text-rose-700":"bg-emerald-50 text-emerald-700")}>{tenant.is_suspended?"Ditangguhkan":"Aktif"}</span></div><div className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3 text-xs"><div><p className="text-slate-500">Paket</p><p className="mt-1 font-bold text-slate-800">{labelPlan(sub?.plan_id)}</p></div><div><p className="text-slate-500">Status langganan</p><p className="mt-1 font-bold text-slate-800">{sub?.status?labelSubscription(sub.status):"Belum ada"}</p></div><div><p className="text-slate-500">Masa aktif</p><p className="mt-1 font-bold text-slate-800">{formatDate(sub?.current_period_end)}</p></div><div><p className="text-slate-500">Staf aktif</p><p className="mt-1 font-bold text-slate-800">{tenant.active_users_count}/{tenant.users_count}</p></div></div><button type="button" onClick={()=>void openManage(tenant)} className="min-h-11 w-full rounded-xl bg-[#102b5c] text-sm font-bold text-white">Kelola Usaha</button></article>;})}{visibleTenants.length===0&&<p className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">Usaha tidak ditemukan.</p>}</div>
      </section>}
        </div>
      </div>
    </section>
    <Modal open={quickJumpOpen} onClose={()=>setQuickJumpOpen(false)} title="Cari cepat" className="max-w-xl">
      <label className="block space-y-1"><span className="text-xs font-semibold text-slate-600">Cari tab atau tenant yang sudah dimuat</span><input autoFocus value={quickJumpQuery} onChange={event=>setQuickJumpQuery(event.target.value)} placeholder="Nama tab, usaha, pemilik, atau email..." className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-[#0D9488] focus:ring-2 focus:ring-teal-100"/></label>
      <div className="mt-3 max-h-[55dvh] space-y-3 overflow-y-auto">
        <section><p className="mb-1 px-2 text-xs font-bold uppercase tracking-wide text-slate-500">Navigasi</p>{quickTabMatches.map(([id,label,Icon])=><button key={id} type="button" onClick={()=>{setActiveTab(id);setSidebarOpen(false);setQuickJumpOpen(false);if(id==="system")void loadSystem();if(id==="audit")void loadAuditLogs(0);}} className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold text-slate-700 hover:bg-slate-50"><Icon size={17}/>{label}</button>)}{quickTabMatches.length===0&&<p className="px-3 py-2 text-sm text-slate-500">Tidak ada tab yang cocok.</p>}</section>
        <section><p className="mb-1 px-2 text-xs font-bold uppercase tracking-wide text-slate-500">Tenant dimuat ({tenants.length})</p>{quickTenantMatches.map(tenant=><button key={tenant.id} type="button" onClick={()=>openLoadedTenant(tenant)} className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm text-slate-700 hover:bg-slate-50"><Building2 size={17} className="shrink-0"/><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{tenant.business_name}</span><span className="block truncate text-xs text-slate-500">{tenant.owner?.name??"Pemilik belum tersedia"} · {tenant.owner?.email??"—"}</span></span><span className="text-xs text-slate-400">Buka</span></button>)}{quickTenantMatches.length===0&&<p className="px-3 py-2 text-sm text-slate-500">{tenants.length===0?"Belum ada data tenant yang dimuat.":"Tidak ada tenant yang cocok."}</p>}</section>
      </div>
      <p className="mt-3 text-xs text-slate-400">Pencarian tenant hanya memakai state lokal; tidak memanggil API tambahan.</p>
    </Modal>
    {cleanupConfirm&&<Modal open={cleanupConfirm} onClose={()=>setCleanupConfirm(false)} title="Konfirmasi pembersihan log"><p className="text-sm leading-6 text-slate-600">Hapus log sistem yang berusia lebih dari 30 hari? Data audit penting yang masih dalam rentang tersebut tetap dipertahankan.</p><div className="mt-5 flex justify-end gap-2"><button type="button" onClick={()=>setCleanupConfirm(false)} className="min-h-11 rounded-xl border border-slate-200 px-4 text-sm font-semibold">Batal</button><button type="button" disabled={loading} onClick={()=>void cleanupLogs()} className="min-h-11 rounded-xl bg-rose-700 px-4 text-sm font-bold text-white disabled:opacity-50">{loading?"Membersihkan...":"Bersihkan Log"}</button></div></Modal>}
    {selectedTenant&&<Modal open={!!selectedTenant} onClose={()=>setManageTenantId(null)} title="Kelola Usaha" className="max-w-2xl">
      {selectedTenant&&<>
      <header className="mb-4 flex items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-wide text-[#0D9488]">Pengaturan tenant</p><h2 id="manage-tenant-title" className="mt-1 text-xl font-bold text-[#102b5c]">{selectedTenant.business_name}</h2><p className="mt-1 text-sm text-slate-500">{selectedTenant.owner?.name??"Pemilik belum tersedia"} · {selectedTenant.owner?.email??"—"}</p></div></header>
      {error&&<p role="alert" className="mb-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}{notice&&<p role="status" className="mb-3 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
      <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-xs font-semibold text-slate-500">Nomor telepon usaha</p>{buildWhatsAppContactUrl(selectedTenant.phone??selectedTenant.owner?.phone)&&<p className="mt-1 text-sm font-semibold text-slate-800">{selectedTenant.phone??selectedTenant.owner?.phone}</p>}{buildWhatsAppContactUrl(selectedTenant.phone??selectedTenant.owner?.phone,`Halo pemilik ${selectedTenant.business_name}, saya dari tim JalurStok.`)?<a href={buildWhatsAppContactUrl(selectedTenant.phone??selectedTenant.owner?.phone,`Halo pemilik ${selectedTenant.business_name}, saya dari tim JalurStok.`)!} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#0D9488] px-3 text-sm font-bold text-white"><MessageCircleIcon size={16}/>Hubungi via WhatsApp</a>:<p className="mt-1 text-xs text-slate-500">Nomor telepon belum diisi</p>}</div>
      <section className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-sm font-bold text-slate-900">Integritas Persediaan</h3><p className="text-xs text-slate-500">Pemeriksaan dijalankan hanya saat diminta.</p></div><button type="button" disabled={integrityAuditLoading} onClick={()=>void runTenantIntegrityAudit()} className="min-h-10 rounded-lg bg-[#102b5c] px-3 text-xs font-bold text-white disabled:opacity-50">{integrityAuditLoading?"Memeriksa...":"Cek Integritas Stok"}</button></div>{integrityAudit&&<IntegrityAuditSummary result={integrityAudit} className="mt-3 grid gap-2 sm:grid-cols-2" itemClassName="rounded-lg border border-slate-200 bg-white p-2" />}</section>
      <div className="grid gap-3 sm:grid-cols-2"><label className="space-y-1 text-xs font-bold text-slate-600">Paket<select value={draft.plan_id} onChange={event=>setDraft(current=>({...current,plan_id:event.target.value}))} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm"><option value="STARTER">Starter</option><option value="SALES_PRO">Sales Pro</option><option value="WHOLESALE">Wholesale</option></select></label><label className="space-y-1 text-xs font-bold text-slate-600">Status Langganan<select value={draft.status} onChange={event=>setDraft(current=>({...current,status:event.target.value}))} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm"><option value="TRIALING">Trial</option><option value="ACTIVE">Aktif</option><option value="PAST_DUE">Tertunggak</option><option value="CANCELED">Dibatalkan</option></select></label><label className="space-y-1 text-xs font-bold text-slate-600">Siklus Tagihan<select value={draft.billing_cycle} onChange={event=>setDraft(current=>({...current,billing_cycle:event.target.value}))} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm"><option value="MONTHLY">Bulanan</option><option value="YEARLY">Tahunan</option></select></label><label className="space-y-1 text-xs font-bold text-slate-600">Tanggal Berakhir<input type="date" value={draft.end_date} onChange={event=>setDraft(current=>({...current,end_date:event.target.value}))} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm"/></label></div>
      <button type="button" disabled={loading} onClick={()=>void saveSubscription(draft.end_date?{current_period_end:new Date(draft.end_date+"T23:59:59+07:00").toISOString()}: {})} className="mt-3 min-h-11 w-full rounded-xl bg-[#102b5c] text-sm font-bold text-white disabled:opacity-50">Simpan Paket & Status</button>
      <div className="mt-4 space-y-2"><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Perpanjangan Cepat</p><div className="grid grid-cols-3 gap-2">{[14,30,365].map(days=><button key={days} type="button" disabled={loading} onClick={()=>void saveSubscription({extend_days:days})} className="min-h-11 rounded-xl border border-slate-200 text-sm font-bold text-[#102b5c] hover:bg-slate-50">+{days} hari</button>)}</div></div>
      <div className="mt-4"><button type="button" disabled={loading} onClick={()=>void toggleSuspend()} className={"min-h-11 w-full rounded-xl border px-3 text-sm font-bold "+(selectedTenant.is_suspended?"border-emerald-200 bg-emerald-50 text-emerald-700":"border-rose-200 bg-rose-50 text-rose-700")}>{selectedTenant.is_suspended?"Aktifkan Usaha":"Tangguhkan Usaha"}</button></div>
      <section className="mt-5 space-y-3 rounded-xl border border-rose-200 bg-rose-50/50 p-4"><div><h3 className="font-bold text-rose-800">Zona Bahaya · Hapus Akun Usaha</h3><p className="mt-1 text-xs leading-5 text-rose-700">Penghapusan permanen akan menghapus data usaha dan akun pengguna yang terhubung. Tindakan ini tidak dapat dibatalkan.</p></div><label className="block space-y-1 text-xs font-semibold text-slate-700">Ketik ulang nama usaha persis: <strong>{selectedTenant.business_name}</strong><input value={confirmDeleteName} onChange={event=>setConfirmDeleteName(event.target.value)} autoComplete="off" placeholder="Nama usaha sesuai judul" className="min-h-11 w-full rounded-xl border border-rose-200 bg-white px-3 text-sm font-normal text-slate-900"/></label><button type="button" disabled={loading||confirmDeleteName.trim()!==selectedTenant.business_name.trim()} onClick={()=>void deleteTenantPermanently()} className="min-h-11 w-full rounded-xl bg-rose-700 px-4 text-sm font-bold text-white hover:bg-rose-800 disabled:cursor-not-allowed disabled:opacity-40">{loading?"Menghapus...":"Hapus Usaha Permanen"}</button></section>
      <section className="mt-5 space-y-2 border-t border-slate-100 pt-4"><div className="flex items-center justify-between"><h3 className="font-bold text-[#102b5c]">Akun Staf Usaha</h3><span className="text-xs text-slate-500">{selectedTenant.active_users_count}/{selectedTenant.users_count} aktif</span></div>{usersLoading?<div className="animate-pulse space-y-2"><div className="h-14 rounded-xl bg-slate-100"/><div className="h-14 rounded-xl bg-slate-100"/></div>:<div className="space-y-2">{tenantUsers.map(user=><article key={user.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3"><div className="min-w-0"><p className="truncate text-sm font-semibold text-slate-800">{user.name}</p><p className="truncate text-xs text-slate-500">{user.email}</p></div><div className="shrink-0 text-right"><p className="text-xs font-semibold text-slate-700">{user.role}</p><span className={"text-xs font-semibold "+(user.is_active?"text-emerald-700":"text-slate-500")}>{user.is_active?"Aktif":"Nonaktif"}</span></div></article>)}{tenantUsers.length===0&&<p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-500">Belum ada akun staf.</p>}</div>}</section>
      </>}
    </Modal>}

  </main>;
}

function SystemPanel({data,loading,onRefresh,onCleanup}:{data:SystemData|null;loading:boolean;onRefresh:()=>void;onCleanup:()=>void}){
  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-wide text-[#0D9488]">Observabilitas platform</p><h2 className="text-xl font-bold text-[#102b5c]">System Monitoring</h2><p className="text-sm text-slate-600">Ringkasan error terbaru, aktivitas administrator, dan perangkat owner.</p></div><div className="flex gap-2"><button type="button" onClick={onRefresh} className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold">Muat ulang</button><button type="button" onClick={onCleanup} className="min-h-11 rounded-xl bg-rose-700 px-3 text-sm font-bold text-white">Bersihkan Log &gt; 30 Hari</button></div></div>
    {loading?<div role="status" className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500">Memuat data sistem...</div>:<>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{(["HP","TABLET","PC","UNKNOWN"] as const).map(type=><article key={type} className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">{type==="UNKNOWN"?"Belum tercatat":type==="TABLET"?"Tablet":type}</p><p className="mt-1 text-2xl font-extrabold text-[#102b5c]">{data?.owner_devices[type]??0}</p></article>)}</div>
      <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4"><h3 className="font-bold text-[#102b5c]">Error terbaru</h3>{data?.errors.map((item,index)=><article key={item.created_at+item.error_code+index} className="rounded-xl border border-slate-100 p-3"><div className="flex flex-wrap justify-between gap-2"><strong className="text-sm text-rose-700">{item.error_code}</strong><span className="text-xs text-slate-500">{formatDate(item.created_at)}</span></div><p className="mt-1 break-all text-xs text-slate-600">{item.request_method} {item.request_path}</p><p className="mt-1 text-sm text-slate-700">{item.message}</p></article>)}{!data?.errors.length&&<p className="text-sm text-slate-500">Tidak ada error terbaru.</p>}</section>
      <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4"><h3 className="font-bold text-[#102b5c]">Riwayat aksi admin</h3>{data?.admin_actions.map((item,index)=><article key={item.created_at+item.action+index} className="flex flex-wrap justify-between gap-2 rounded-xl border border-slate-100 p-3"><span className="text-sm font-semibold text-slate-700">{item.action}</span><span className="text-xs text-slate-500">{formatDate(item.created_at)}</span></article>)}{!data?.admin_actions.length&&<p className="text-sm text-slate-500">Belum ada riwayat aksi.</p>}</section>
    </>}
  </section>;
}

