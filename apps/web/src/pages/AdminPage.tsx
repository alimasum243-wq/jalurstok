import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Eye, EyeOff, X, LogOut, Menu, MoreHorizontal, LayoutDashboard, Building2, BarChart3, Activity, ShieldCheck, MessageSquareText, CreditCard, Layers, Users, Megaphone, Settings, Search } from "lucide-react";
import { supabase } from "../lib/supabase";
import { apiFetch } from "../lib/api";
import AdminInsights from "./AdminInsights";
import { Modal, PageHeader, Sheet } from "../components/ui";
import IntegrityAuditSummary from "../components/IntegrityAuditSummary";
import BrandLoader from "../components/BrandLoader";
import { TURNSTILE_REQUIRED, TurnstileWidget } from "../components/TurnstileWidget";
import PlansPanel from "../components/admin/PlansPanel";
import BillingPanel from "../components/admin/BillingPanel";
import GlobalUsersPanel from "../components/admin/GlobalUsersPanel";
import AnnouncementsPanel from "../components/admin/AnnouncementsPanel";
import PlatformSettingsPanel from "../components/admin/PlatformSettingsPanel";
import SystemPanel from "../components/admin/SystemPanel";
import AdminTenantsSection from "../components/admin/AdminTenantsSection";
import AdminAuditSection from "../components/admin/AdminAuditSection";
import ManageTenantModal from "../components/admin/ManageTenantModal";
import { TENANT_PAGE_SIZE, tenantStatusGroup, money } from "../components/admin/types";
import type { AdminProfile, AdminTenant, AdminTenantUser, AdminFeedbackCount, ApiResponse, AdminTab, SystemData, DashboardData, AuditLog, AuditResponse, TenantStatusFilter, SubscriptionDraft, TenantSubscription } from "../components/admin/types";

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
    if(TURNSTILE_REQUIRED&&!captchaToken){setError("Selesaikan verifikasi keamanan terlebih dahulu.");return;}
    const token=captchaToken;setCaptchaToken("");setCaptchaKey(value=>value+1);
    setLoading(true);setError("");setNotice("");
    try{const {error:resetError}=await supabase.auth.resetPasswordForEmail(email.trim(),{redirectTo:`${window.location.origin}/admin`,captchaToken:token||undefined});if(resetError)throw resetError;setNotice("Jika email terdaftar, tautan reset kata sandi akan dikirim. Periksa kotak masuk dan folder spam.");}
    catch(cause){setError(cause instanceof Error?cause.message:"Gagal mengirim tautan reset.");}
    finally{setLoading(false);}
  }
  async function handleLogin(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(TURNSTILE_REQUIRED&&!captchaToken){setError("Selesaikan verifikasi keamanan terlebih dahulu.");return;}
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
  if(checking)return <main className="js-flow-surface grid min-h-[100svh] place-items-center bg-slate-50 p-4"><BrandLoader label="Memuat Control Panel" size="md" /></main>;

  if(!admin)return <main className="relative grid min-h-[100svh] items-start justify-items-center overflow-hidden bg-slate-50 px-4 pb-4 pt-5 sm:items-center sm:p-4"><div className="pointer-events-none absolute inset-x-0 top-0 h-64 bg-gradient-to-br from-[#102b5c] to-[#0D9488]"/><form onSubmit={handleLogin} className="relative w-full max-w-md space-y-3.5 rounded-2xl border border-slate-200 bg-white p-5 shadow-xl sm:space-y-4 sm:p-8">
    <img src="/logo/jalurstok-logo-tagline.svg" alt="JalurStok — Stok Terlacak, Usaha Tenang." width={541} height={175} className="mx-auto mb-6 h-auto w-full max-w-[165px] sm:mb-5 sm:max-w-[180px]"/>
    <div><p className="text-xs font-bold uppercase tracking-[0.18em] text-[#0F766E]">Panel Admin</p><h1 className="mt-1 text-2xl font-bold text-[#102b5c]">Login Superadmin</h1><p className="mt-1 text-sm leading-6 text-slate-600">Masuk menggunakan akun administrator platform yang terdaftar.</p></div>
    <label className="block space-y-1"><span className="text-sm font-semibold text-slate-700">Email</span><input autoComplete="username" required type="email" value={email} onChange={event=>setEmail(event.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm outline-none focus:border-[#0D9488] focus:ring-2 focus:ring-teal-100" placeholder="nama@contoh.com"/></label>
    {!forgot&&<label className="block space-y-1"><span className="text-sm font-semibold text-slate-700">Kata sandi</span><span className="relative block"><input autoComplete="current-password" required minLength={6} type={showPassword?"text":"password"} value={password} onChange={event=>setPassword(event.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 pr-12 text-sm outline-none focus:border-[#0D9488] focus:ring-2 focus:ring-teal-100"/><button type="button" aria-label={showPassword?"Sembunyikan kata sandi":"Tampilkan kata sandi"} onClick={()=>setShowPassword(value=>!value)} className="absolute inset-y-0 right-3 text-slate-500">{showPassword?<EyeOff size={18}/>:<Eye size={18}/>}</button></span></label>}
    {!forgot&&<button type="button" onClick={()=>{setForgot(true);setError("");setNotice("");}} className="-mt-2 self-start text-xs font-semibold text-[#102b5c] underline">Lupa kata sandi?</button>}
    {forgot&&<div className="space-y-2"><button type="button" disabled={loading||!email.trim()} onClick={()=>void handleResetRequest()} className="min-h-11 w-full rounded-xl border border-[#102b5c] text-sm font-semibold text-[#102b5c] disabled:opacity-50">{loading?"Mengirim...":"Kirim tautan reset kata sandi"}</button><button type="button" onClick={()=>{setForgot(false);setCaptchaToken("");setCaptchaKey(value=>value+1);setNotice("");setError("");}} className="w-full text-xs text-slate-600 underline">Kembali ke login</button></div>}
    {TURNSTILE_REQUIRED&&<TurnstileWidget key={captchaKey} onToken={handleCaptchaToken}/>}
    {notice&&<p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}{error&&<p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    {!forgot&&<button disabled={loading} className="min-h-11 w-full rounded-xl bg-[#102b5c] px-4 text-sm font-bold text-white hover:bg-[#1b477f] disabled:opacity-50">{loading?"Memeriksa akses...":"Masuk sebagai Superadmin"}</button>}
    <a href="/" className="block pt-1 text-center text-xs font-medium text-slate-500 underline">Kembali ke aplikasi usaha</a>
  </form></main>;

  const tabs:[AdminTab,string,typeof LayoutDashboard][]=[
    ["dashboard","Dashboard",LayoutDashboard],
    ["tenants","Tenant Management",Building2],
    ["plans","Subscription & Plans",Layers],
    ["billing","Billing & Payments",CreditCard],
    ["analytics","Revenue Analytics",BarChart3],
    ["users","User Management",Users],
    ["system","System Monitoring",Activity],
    ["audit","Riwayat Aktivitas",ShieldCheck],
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
    <header className="sticky top-0 z-20 border-b border-slate-200 bg-white shadow-sm"><div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-3 sm:gap-3 sm:px-6 sm:py-4"><div className="flex min-w-0 items-center gap-2 sm:gap-3"><img src="/logo/jalurstok-logo.svg" alt="JalurStok" className="h-8 w-auto max-w-[88px] shrink-0 object-contain sm:h-9 sm:max-w-[150px]"/><div className="min-w-0"><p className="hidden text-xs font-bold uppercase tracking-wide text-[#0F766E] sm:block">JalurStok</p><h1 className="whitespace-nowrap text-sm font-bold leading-tight text-[#102b5c] sm:text-xl">Panel Admin</h1><p className="hidden truncate text-xs text-slate-500 sm:block">Administrator platform</p></div></div><button type="button" onClick={()=>{setQuickJumpQuery("");setQuickJumpOpen(true);}} aria-label="Cari cepat (Ctrl+K)" className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border border-slate-200 px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:px-3"><Search size={15}/><span className="hidden sm:inline">Cari cepat</span><kbd className="hidden rounded border border-slate-200 px-1.5 py-0.5 text-xs sm:inline">Ctrl K</kbd></button><button type="button" aria-label="Keluar dari Super Admin" onClick={()=>void handleLogout()} className="hidden min-h-11 shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 lg:inline-flex lg:gap-2 lg:px-3 lg:text-sm"><LogOut size={15}/><span className="hidden sm:inline">Keluar</span></button></div></header>
    <section className="mx-auto max-w-7xl space-y-5 px-4 pb-24 pt-4 sm:px-6 sm:py-7 lg:pb-8">
      {error&&<p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      {notice&&<p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
      <div className="grid gap-5 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <aside className="min-w-0 lg:w-64">
          <button type="button" aria-label="Buka menu navigasi" aria-expanded={sidebarOpen} onClick={()=>setSidebarOpen(value=>!value)} className="flex min-h-11 w-full items-center justify-between rounded-xl border border-slate-200 bg-white px-4 text-sm font-bold text-[#102b5c] shadow-sm lg:hidden"><span className="inline-flex items-center gap-2"><Menu size={18}/>Menu Admin</span></button>
          <nav aria-label="Navigasi Panel Admin" className="hidden gap-1 lg:sticky lg:top-24 lg:flex lg:w-64 lg:flex-col lg:rounded-2xl lg:border lg:border-slate-200 lg:bg-white lg:p-3 lg:shadow-sm">
            <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-2 pb-3 lg:hidden"><span className="text-sm font-bold text-[#102b5c]">Menu Admin</span><button type="button" aria-label="Tutup menu navigasi" onClick={()=>setSidebarOpen(false)} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100"><X size={18}/></button></div>
            {tabs.map(([id,label,Icon],index)=><div key={id}>{(index===0||index===3||index===5)&&<p className="px-3 pb-1 pt-3 text-[11px] font-extrabold uppercase tracking-wider text-slate-400">{index===0?"Usaha":index===3?"Keuangan":"Sistem"}</p>}<button type="button" onClick={()=>{setActiveTab(id);setSidebarOpen(false);if(id==="system")void loadSystem();if(id==="audit")void loadAuditLogs(0);}} aria-current={activeTab===id?"page":undefined} className={"flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-bold "+(activeTab===id?"bg-[#102b5c] text-white shadow-sm":"text-slate-600 hover:bg-slate-50")}><Icon size={18} className="shrink-0"/><span className="min-w-0 flex-1">{label}</span>{id==="feedback"&&newFeedbackCount>0&&<span className={"inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-xs "+(activeTab===id?"bg-white text-[#102b5c]":"bg-rose-100 text-rose-700")}>{newFeedbackCount}</span>}</button></div>)}
            <button type="button" onClick={()=>void handleLogout()} aria-label="Keluar dari Super Admin" className="shrink-0 mt-auto pt-3 flex min-h-11 w-full items-center gap-2 rounded-xl border border-slate-200 px-3 text-sm font-semibold text-slate-700 lg:hidden"><LogOut size={17}/>Keluar</button>
          </nav>
        </aside>
        <div className="min-w-0 space-y-4">
      {activeTab==="dashboard"&&<section className="space-y-4">
        <PageHeader eyebrow="Ikhtisar platform" title="Dashboard" description="Ringkasan tenant dan estimasi pendapatan berdasarkan data langganan aktual."/>
        <div className="grid gap-3 sm:grid-cols-2">
          <article className="rounded-2xl bg-gradient-to-br from-[#102b5c] to-[#1b477f] p-4 text-white shadow-sm"><p className="text-xs font-semibold text-blue-100">Estimasi MRR Bulanan</p><p className="mt-1 text-2xl font-bold tabular-nums">{money(dashboardData?.estimated_mrr??0)}</p><p className="mt-1 text-xs text-blue-100">Estimasi dari paket usaha berstatus aktif.</p></article>
          <article className="rounded-2xl border border-amber-200 bg-amber-50 p-4"><p className="text-xs font-semibold text-amber-800">Trial Segera Habis</p><p className="mt-1 text-2xl font-bold tabular-nums text-amber-900">{dashboardData?.trial_expiring??0}</p><button type="button" onClick={()=>{setActiveTab("tenants");setTenantStatusFilter("TRIAL_EXPIRING");}} className="mt-1 text-xs font-semibold text-amber-900 underline">Lihat usaha</button></article>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
          {([["Total Usaha",dashboardData?.total??0,"text-[#102b5c]"],["Trial",dashboardData?.trial??0,"text-sky-700"],["Aktif",dashboardData?.active??0,"text-emerald-700"],["Kedaluwarsa",dashboardData?.expired??0,"text-slate-700"],["Ditangguhkan",dashboardData?.suspended??0,"text-rose-700"]] as [string,number,string][]).map(([label,value,color])=><article key={label} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm"><p className="text-[11px] font-semibold text-slate-500">{label}</p><p className={"mt-1 text-xl font-bold tabular-nums "+color}>{value.toLocaleString("id-ID")}</p></article>)}
        </div>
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
      {activeTab==="system"&&<SystemPanel data={systemData} loading={systemLoading} onRefresh={()=>void loadSystem()} onCleanup={()=>setCleanupConfirm(true)} onOpenAudit={()=>{setActiveTab("audit");void loadAuditLogs(0);}}/>}
      {activeTab==="audit"&&<AdminAuditSection auditLoading={auditLoading} loadAuditLogs={loadAuditLogs} auditOffset={auditOffset} auditAction={auditAction} setAuditAction={setAuditAction} auditRows={auditRows} auditTotal={auditTotal}/>}
      {activeTab==="tenants"&&<AdminTenantsSection loading={loading} loadTenants={loadTenants} setError={setError} dashboardData={dashboardData} tenantStatusFilter={tenantStatusFilter} setTenantStatusFilter={setTenantStatusFilter} expiringTrials={expiringTrials} deviceCounts={deviceCounts} tenantCounts={tenantCounts} tenants={tenants} tenantOffset={tenantOffset} tenantHasMore={tenantHasMore} visibleTenants={visibleTenants} openManage={openManage} tenantQuery={tenantQuery} setTenantQuery={setTenantQuery}/>}
        </div>
      </div>
    </section>
    <Sheet open={sidebarOpen} onOpenChange={setSidebarOpen} title="Menu Admin" side="left" className="pb-[max(1rem,env(safe-area-inset-bottom))]"><nav aria-label="Navigasi Panel Admin mobile" className="flex flex-1 flex-col gap-1">{tabs.map(([id,label,Icon],index)=><div key={id}>{(index===0||index===3||index===5)&&<p className="px-3 pb-1 pt-3 text-[11px] font-extrabold uppercase tracking-wider text-slate-400">{index===0?"Usaha":index===3?"Keuangan":"Sistem"}</p>}<button type="button" onClick={()=>{setActiveTab(id);setSidebarOpen(false);if(id==="system")void loadSystem();if(id==="audit")void loadAuditLogs(0);}} aria-current={activeTab===id?"page":undefined} className={"flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-bold "+(activeTab===id?"bg-[#102b5c] text-white":"text-slate-600 hover:bg-slate-50")}><Icon size={18} className="shrink-0"/><span className="min-w-0 flex-1">{label}</span>{id==="feedback"&&newFeedbackCount>0&&<span className={"inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-xs "+(activeTab===id?"bg-white text-[#102b5c]":"bg-rose-100 text-rose-700")}>{newFeedbackCount}</span>}</button></div>)}<button type="button" onClick={()=>void handleLogout()} aria-label="Keluar dari Super Admin" className="mt-auto flex min-h-11 w-full items-center gap-2 rounded-xl border border-slate-200 px-3 text-sm font-semibold text-slate-700"><LogOut size={17}/>Keluar</button></nav></Sheet>
    <nav aria-label="Navigasi cepat Panel Admin" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 gap-1 border-t border-slate-200 bg-white/95 px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-8px_24px_rgba(16,43,92,.10)] backdrop-blur lg:hidden">
      <button type="button" onClick={()=>setActiveTab("dashboard")} aria-current={activeTab==="dashboard"?"page":undefined} className={"flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl text-xs font-bold "+(activeTab==="dashboard"?"text-js-navy":"text-slate-500")}><LayoutDashboard size={19}/>Ringkasan</button>
      <button type="button" onClick={()=>setActiveTab("tenants")} aria-current={activeTab==="tenants"?"page":undefined} className={"flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl text-xs font-bold "+(activeTab==="tenants"?"text-js-navy":"text-slate-500")}><Building2 size={19}/>Usaha</button>
      <button type="button" onClick={()=>setActiveTab("billing")} aria-current={activeTab==="billing"?"page":undefined} className={"flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl text-xs font-bold "+(activeTab==="billing"?"text-js-navy":"text-slate-500")}><CreditCard size={19}/>Tagihan</button>
      <button type="button" onClick={()=>setSidebarOpen(true)} aria-expanded={sidebarOpen} className={"flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl text-xs font-bold "+(sidebarOpen?"text-js-navy":"text-slate-500")}><MoreHorizontal size={19}/>Lainnya{newFeedbackCount>0&&<span className="absolute right-[8%] top-1 inline-flex min-w-5 items-center justify-center rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white">{newFeedbackCount}</span>}</button>
    </nav>
    <Modal open={quickJumpOpen} onClose={()=>setQuickJumpOpen(false)} title="Cari cepat" className="max-w-xl">
      <label className="block space-y-1"><span className="text-xs font-semibold text-slate-600">Cari tab atau tenant yang sudah dimuat</span><input autoFocus value={quickJumpQuery} onChange={event=>setQuickJumpQuery(event.target.value)} placeholder="Nama tab, usaha, pemilik, atau email..." className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-[#0D9488] focus:ring-2 focus:ring-teal-100"/></label>
      <div className="mt-3 max-h-[55dvh] space-y-3 overflow-y-auto">
        <section><p className="mb-1 px-2 text-xs font-bold uppercase tracking-wide text-slate-500">Navigasi</p>{quickTabMatches.map(([id,label,Icon])=><button key={id} type="button" onClick={()=>{setActiveTab(id);setSidebarOpen(false);setQuickJumpOpen(false);if(id==="system")void loadSystem();if(id==="audit")void loadAuditLogs(0);}} className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold text-slate-700 hover:bg-slate-50"><Icon size={17}/>{label}</button>)}{quickTabMatches.length===0&&<p className="px-3 py-2 text-sm text-slate-500">Tidak ada tab yang cocok.</p>}</section>
        <section><p className="mb-1 px-2 text-xs font-bold uppercase tracking-wide text-slate-500">Tenant dimuat ({tenants.length})</p>{quickTenantMatches.map(tenant=><button key={tenant.id} type="button" onClick={()=>openLoadedTenant(tenant)} className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm text-slate-700 hover:bg-slate-50"><Building2 size={17} className="shrink-0"/><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{tenant.business_name}</span><span className="block truncate text-xs text-slate-500">{tenant.owner?.name??"Pemilik belum tersedia"} · {tenant.owner?.email??"—"}</span></span><span className="text-xs text-slate-400">Buka</span></button>)}{quickTenantMatches.length===0&&<p className="px-3 py-2 text-sm text-slate-500">{tenants.length===0?"Belum ada data tenant yang dimuat.":"Tidak ada tenant yang cocok."}</p>}</section>
      </div>
      <p className="mt-3 text-xs text-slate-400">Pencarian tenant hanya memakai state lokal; tidak memanggil API tambahan.</p>
    </Modal>
    {cleanupConfirm&&<Modal open={cleanupConfirm} onClose={()=>setCleanupConfirm(false)} title="Konfirmasi pembersihan log"><p className="text-sm leading-6 text-slate-600">Pembersihan hanya menghapus error sistem dan idempotency key yang selesai lebih dari 30 hari. Jejak audit perubahan administrator maupun usaha tidak dihapus.</p><div className="mt-5 flex justify-end gap-2"><button type="button" onClick={()=>setCleanupConfirm(false)} className="min-h-11 rounded-xl border border-slate-200 px-4 text-sm font-semibold">Batal</button><button type="button" disabled={loading} onClick={()=>void cleanupLogs()} className="min-h-11 rounded-xl bg-rose-700 px-4 text-sm font-bold text-white disabled:opacity-50">{loading?"Membersihkan...":"Bersihkan Log"}</button></div></Modal>}
    <ManageTenantModal selectedTenant={selectedTenant} setManageTenantId={setManageTenantId} error={error} notice={notice} integrityAudit={integrityAudit} integrityAuditLoading={integrityAuditLoading} runTenantIntegrityAudit={runTenantIntegrityAudit} draft={draft} setDraft={setDraft} loading={loading} saveSubscription={saveSubscription} toggleSuspend={toggleSuspend} confirmDeleteName={confirmDeleteName} setConfirmDeleteName={setConfirmDeleteName} deleteTenantPermanently={deleteTenantPermanently} usersLoading={usersLoading} tenantUsers={tenantUsers}/>

  </main>;
}

