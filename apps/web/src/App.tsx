import { useEffect, useState } from "react";
import { supabase } from "./lib/supabase";
import { apiFetch } from "./lib/api";
import { offlineDb } from "./lib/offlineDb";
import AuthPage from "./pages/AuthPage";
import AdminPage from "./pages/AdminPage";
import PosView from "./components/PosView";
import WarehouseView from "./components/WarehouseView";
import TransactionsView from "./components/TransactionsView";
import TeamLocationsView from "./components/TeamLocationsView";
interface MeData { user: { name: string; role: string }; location: { name: string } | null; access: { read_only: boolean }; subscription?: { current_period_end?: string; status?: string }; }
type Tab="POS"|"WH"|"TX"|"TEAM";
export default function App() {
 const isAdminPath=window.location.pathname==="/admin"||window.location.pathname.startsWith("/admin/");
 const [session,setSession]=useState<unknown>(null);const [me,setMe]=useState<MeData|null>(null);const [tab,setTab]=useState<Tab>("POS");
 useEffect(()=>{supabase.auth.getSession().then(({data})=>setSession(data.session));const {data:sub}=supabase.auth.onAuthStateChange((_e,s)=>setSession(s));return()=>sub.subscription.unsubscribe();},[]);
 useEffect(()=>{if(!session||isAdminPath)return;apiFetch<{data:MeData}>("/api/me").then(r=>{if(r.ok)setMe(r.data.data);});offlineDb.offlineTxs.toArray().then(async rows=>{for(const r of rows){const res=await apiFetch("/api/transactions/checkout",{method:"POST",body:JSON.stringify(r.payload)});if(res.ok&&r.id)await offlineDb.offlineTxs.delete(r.id);}});},[session,isAdminPath]);
 if(isAdminPath)return <AdminPage/>;if(!session)return <AuthPage/>;
 const role=me?.user.role??"";const canWh=["OWNER","WAREHOUSE_ADMIN"].includes(role);const isOwner=role==="OWNER";
 const days=me?.subscription?.current_period_end?Math.max(0,Math.ceil((new Date(me.subscription.current_period_end).getTime()-Date.now())/86400000)):null;
 const nav: {id:Tab;label:string}[]=[{id:"POS",label:"Kasir / Sales"},...(canWh?[{id:"WH" as const,label:"Gudang & Produk"}]:[]),{id:"TX",label:"Riwayat Transaksi"},...(isOwner?[{id:"TEAM" as const,label:"Tim & Lokasi"}]:[])];
 return <div className="mx-auto min-h-screen max-w-6xl space-y-4 p-4">
 <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white p-3"><div><div className="font-bold">JalurStok</div><div className="text-xs text-slate-500">{me?.user.name} ({role}) · {me?.location?.name||"Pusat"}</div></div><div className="flex flex-wrap gap-2">{nav.map(n=><button key={n.id} onClick={()=>setTab(n.id)} className={"rounded px-3 py-1.5 text-xs font-medium "+(tab===n.id?"bg-slate-900 text-white":"border")}>{n.label}</button>)}<button onClick={()=>supabase.auth.signOut()} className="rounded border px-3 py-1.5 text-xs text-red-600">Keluar</button></div></header>
 {days!==null&&<div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">{me?.subscription?.status==="TRIALING"?"Trial":"Masa aktif"} tersisa {days} hari.</div>}
 {me?.access.read_only&&<div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">Masa aktif habis — akun dalam mode Read-Only.</div>}
 {tab==="POS"&&<PosView businessName="JalurStok" readOnly={Boolean(me?.access.read_only)}/>}
 {tab==="WH"&&canWh&&<WarehouseView readOnly={Boolean(me?.access.read_only)}/>}
 {tab==="TX"&&<TransactionsView businessName="JalurStok"/>}
 {tab==="TEAM"&&isOwner&&<TeamLocationsView readOnly={Boolean(me?.access.read_only)}/>}
 </div>;
}
