import { useCallback, useEffect, useRef, useState } from "react";
import { supabase, supabaseConfigError } from "./lib/supabase";
import { apiFetch } from "./lib/api";
import { offlineDb, type OfflineTx } from "./lib/offlineDb";
import AuthPage from "./pages/AuthPage";
import AdminPage from "./pages/AdminPage";
import PosView from "./components/PosView";
import WarehouseView from "./components/WarehouseView";
import TransactionsView from "./components/TransactionsView";
import TeamLocationsView from "./components/TeamLocationsView";
interface ApiResponse { message?: string; }
interface MeData { tenant: { id: string; business_name: string }; user: { name: string; role: string }; location: { name: string } | null; access: { read_only: boolean }; subscription?: { current_period_end?: string; status?: string }; }
type Tab="POS"|"WH"|"TX"|"TEAM";
export default function App() {
 const isAdminPath=window.location.pathname==="/admin"||window.location.pathname.startsWith("/admin/");
 const [session,setSession]=useState<unknown>(null);const [me,setMe]=useState<MeData|null>(null);const [tab,setTab]=useState<Tab>("POS");
 const [offlineRows,setOfflineRows]=useState<OfflineTx[]>([]);const [syncBusy,setSyncBusy]=useState(false);const syncingRef=useRef(false);
 const refreshOfflineRows=useCallback(async()=>{setOfflineRows(await offlineDb.offlineTxs.orderBy("created_at").toArray());},[]);
 const syncOfflineQueue=useCallback(async()=>{if(!session||!navigator.onLine||syncingRef.current)return;syncingRef.current=true;setSyncBusy(true);try{const pending=await offlineDb.offlineTxs.where("status").equals("PENDING").sortBy("created_at");for(const row of pending){if(!row.id)continue;try{const res=await apiFetch<ApiResponse>("/api/transactions/checkout",{method:"POST",body:JSON.stringify(row.payload)});if(res.ok)await offlineDb.offlineTxs.delete(row.id);else if([400,403,423].includes(res.status))await offlineDb.offlineTxs.update(row.id,{status:"FAILED",error_message:res.data.message||"Transaksi ditolak server (HTTP "+res.status+")."});else if(res.status===0)break;}catch{break;}}}finally{syncingRef.current=false;setSyncBusy(false);await refreshOfflineRows();}},[session,refreshOfflineRows]);
 useEffect(()=>{if(supabaseConfigError)return;supabase.auth.getSession().then(({data})=>setSession(data.session));const {data:sub}=supabase.auth.onAuthStateChange((_e,s)=>setSession(s));return()=>sub.subscription.unsubscribe();},[]);
 useEffect(()=>{if(!session||isAdminPath)return;apiFetch<{data:MeData}>("/api/me").then(r=>{if(r.ok)setMe(r.data.data);}).catch(()=>undefined);void refreshOfflineRows();if(navigator.onLine)void syncOfflineQueue();const online=()=>{void syncOfflineQueue();};window.addEventListener("online",online);return()=>window.removeEventListener("online",online);},[session,isAdminPath,refreshOfflineRows,syncOfflineQueue]);
 if(supabaseConfigError)return <main className="min-h-screen flex items-center justify-center p-6"><div role="alert">{supabaseConfigError}</div></main>;if(isAdminPath)return <AdminPage/>;if(!session)return <AuthPage/>;
 const role=me?.user.role??"";const canWh=["OWNER","WAREHOUSE_ADMIN"].includes(role);const isOwner=role==="OWNER";
 const days=me?.subscription?.current_period_end?Math.max(0,Math.ceil((new Date(me.subscription.current_period_end).getTime()-Date.now())/86400000)):null;
 const pendingCount=offlineRows.filter(r=>r.status==="PENDING").length;const failedRows=offlineRows.filter(r=>r.status==="FAILED");
 const nav: {id:Tab;label:string}[]=[{id:"POS",label:"Kasir / Sales"},...(canWh?[{id:"WH" as const,label:"Gudang & Produk"}]:[]),{id:"TX",label:"Riwayat Transaksi"},...(isOwner?[{id:"TEAM" as const,label:"Tim & Lokasi"}]:[])];
 return <div className="mx-auto min-h-screen max-w-6xl space-y-4 p-4">
 <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white p-3"><div><div className="font-bold">JalurStok</div><div className="text-xs text-slate-500">{me?.user.name} ({role}) · {me?.location?.name||"Pusat"}</div></div><div className="flex flex-wrap gap-2">{nav.map(n=><button key={n.id} onClick={()=>setTab(n.id)} className={"rounded px-3 py-1.5 text-xs font-medium "+(tab===n.id?"bg-slate-900 text-white":"border")}>{n.label}</button>)}<button onClick={()=>supabase.auth.signOut()} className="rounded border px-3 py-1.5 text-xs text-red-600">Keluar</button></div></header>
 {days!==null&&<div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">{me?.subscription?.status==="TRIALING"?"Trial":"Masa aktif"} tersisa {days} hari.</div>}
 {(pendingCount>0||failedRows.length>0)&&<section className="space-y-2 rounded-xl border bg-white p-3" aria-live="polite"><div className="flex flex-wrap items-center justify-between gap-2"><b>Antrean Sinkronisasi: {pendingCount} menunggu · {failedRows.length} gagal</b><button type="button" onClick={()=>void syncOfflineQueue()} disabled={syncBusy||!navigator.onLine||pendingCount===0}>{syncBusy?"Menyinkronkan...":"Sinkronkan Sekarang"}</button></div>{failedRows.map(row=><div key={row.id}><strong>{row.offline_sync_id}</strong><p>{row.error_message||"Transaksi ditolak server."}</p><button type="button" onClick={async()=>{if(row.id)await offlineDb.offlineTxs.delete(row.id);await refreshOfflineRows();}}>Hapus antrean</button></div>)}</section>}
 {me?.access.read_only&&<div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">Masa aktif habis — akun dalam mode Read-Only.</div>}
 {tab==="POS"&&<PosView businessName={me?.tenant?.business_name||"Usaha"} readOnly={Boolean(me?.access.read_only)}/>}
 {tab==="WH"&&canWh&&<WarehouseView readOnly={Boolean(me?.access.read_only)}/>}
 {tab==="TX"&&<TransactionsView businessName={me?.tenant?.business_name||"Usaha"}/>}
 {tab==="TEAM"&&isOwner&&<TeamLocationsView readOnly={Boolean(me?.access.read_only)}/>}
 </div>;
}
