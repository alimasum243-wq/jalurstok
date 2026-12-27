import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { apiFetch } from "../lib/api";
import { EmptyState, SkeletonBlock } from "./ui";
import { useToast } from "./ui";

type Location={id:string;name:string};
type Row={id:string;location_id:string;reconciliation_date:string;opening_cash:number;cash_sales:number;cash_refunds:number;expected_cash:number;actual_cash:number;cash_difference:number;non_cash_sales:number;non_cash_refunds:number;expected_non_cash:number;actual_non_cash:number;non_cash_difference:number;status:"BALANCED"|"DISCREPANCY"|"REVIEWED";review_note?:string|null;location?:Location|null};
type Api<T>={data?:T;message?:string};
const money=(value:number)=>"Rp "+Number(value??0).toLocaleString("id-ID",{minimumFractionDigits:0,maximumFractionDigits:2});
const field="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900";
export default function ReconciliationView({role,assignedLocationId,readOnly}:{role:string;assignedLocationId?:string|null;readOnly:boolean}){
 const owner=role==="OWNER";
 const [locations,setLocations]=useState<Location[]>([]);
 const [rows,setRows]=useState<Row[]>([]);
 const [locationId,setLocationId]=useState(assignedLocationId??"");
 const [opening,setOpening]=useState("0"),[actualCash,setActualCash]=useState("0"),[actualNonCash,setActualNonCash]=useState("0");
 const [notes,setNotes]=useState(""),[reviewNotes,setReviewNotes]=useState<Record<string,string>>({});
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState(""),[loading,setLoading]=useState(true);
 const {toast}=useToast();
 const load=useCallback(async()=>{
  setLoading(true);
  try {
  const [lr,rr]=await Promise.all([apiFetch<Api<Location[]>>("/api/locations"),apiFetch<Api<Row[]>>("/api/operations/reconciliations")]);
  if(!rr.ok)throw new Error(rr.data.message||"Gagal memuat rekonsiliasi.");
  const visible=owner?(lr.data.data??[]):(lr.data.data??[]).filter(x=>x.id===assignedLocationId);
  setLocations(visible);setRows(rr.data.data??[]);
  setLocationId(current=>visible.some(x=>x.id===current)?current:visible[0]?.id??"");
  } finally { setLoading(false); }
 },[owner,assignedLocationId]);
 useEffect(()=>{void load().catch(e=>setError(e instanceof Error?e.message:"Gagal memuat data."));},[load]);
 const todayDone=useMemo(()=>rows.some(row=>row.location_id===locationId&&row.reconciliation_date===new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Jakarta"})&&row.status!=="REVIEWED"),[rows,locationId]);
 async function submit(event:FormEvent){
  event.preventDefault();if(readOnly||busy)return;setBusy(true);setError("");setMessage("");
  try{
   const response=await apiFetch<Api<Row>>("/api/operations/reconciliations",{method:"POST",body:JSON.stringify({location_id:locationId,opening_cash:Number(opening),actual_cash:Number(actualCash),actual_non_cash:Number(actualNonCash),notes})});
   if(!response.ok)throw new Error(response.data.message||"Gagal menyimpan tutup kasir.");
   setMessage("");setNotes("");toast({title:"Rekonsiliasi berhasil disimpan",variant:"success"});await load();
  }catch(e){const detail=e instanceof Error?e.message:"Gagal menyimpan.";setError(detail);toast({title:"Rekonsiliasi gagal disimpan",message:detail,variant:"error"});}finally{setBusy(false);}
 }
 async function review(id:string){
  if(!owner||busy)return;setBusy(true);setError("");setMessage("");
  try{const response=await apiFetch<Api<Row>>("/api/operations/reconciliations/"+id+"/review",{method:"PATCH",body:JSON.stringify({review_note:reviewNotes[id]??""})});if(!response.ok)throw new Error(response.data.message||"Gagal menandai diperiksa.");setMessage("");toast({title:"Rekonsiliasi ditandai sudah diperiksa",variant:"success"});await load();}
  catch(e){const detail=e instanceof Error?e.message:"Gagal memperbarui.";setError(detail);toast({title:"Gagal memperbarui rekonsiliasi",message:detail,variant:"error"});}finally{setBusy(false);}
 }
 return <section className="space-y-4">
  <header><p className="text-xs font-semibold uppercase tracking-wide text-teal-700">Kas harian</p><h1 className="text-2xl font-bold text-slate-950">Rekonsiliasi Kas</h1><p className="mt-1 text-sm text-slate-600">Cocokkan uang fisik dan saldo non-tunai dengan transaksi hari ini.</p></header>
  {error&&<p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}{message&&<p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-700">{message}</p>}
  <form onSubmit={submit} className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
   {owner&&<label className="space-y-1 text-sm font-semibold text-slate-700">Lokasi<select className={field} required value={locationId} onChange={e=>setLocationId(e.target.value)}>{locations.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
   {!owner&&<p className="text-sm font-semibold text-slate-700">Lokasi: {locations.find(x=>x.id===locationId)?.name??"Lokasi tugas"}</p>}
   <label className="space-y-1 text-sm font-semibold text-slate-700">Modal awal (Rp)<input className={field} type="number" min="0" step="0.01" inputMode="decimal" value={opening} onChange={e=>setOpening(e.target.value)}/><span className="block text-xs font-normal tabular-nums text-slate-500">{Number(opening)>0?money(Number(opening)):null}</span></label>
   <label className="space-y-1 text-sm font-semibold text-slate-700">Uang fisik di laci (Rp)<input className={field} type="number" min="0" step="0.01" inputMode="decimal" value={actualCash} onChange={e=>setActualCash(e.target.value)}/><span className="block text-xs font-normal tabular-nums text-slate-500">{Number(actualCash)>0?money(Number(actualCash)):null}</span></label>
   <label className="space-y-1 text-sm font-semibold text-slate-700">Total non-tunai / transfer aktual (Rp)<input className={field} type="number" min="0" step="0.01" inputMode="decimal" value={actualNonCash} onChange={e=>setActualNonCash(e.target.value)}/><span className="block text-xs font-normal tabular-nums text-slate-500">{Number(actualNonCash)>0?money(Number(actualNonCash)):null}</span></label>
   <label className="space-y-1 text-sm font-semibold text-slate-700">Catatan (opsional)<textarea className={field+" min-h-20 py-3"} maxLength={2000} value={notes} onChange={e=>setNotes(e.target.value)}/></label>
   <button disabled={busy||readOnly||!locationId||todayDone} className="min-h-12 rounded-xl bg-[#102b5c] px-4 text-sm font-bold text-white disabled:opacity-50">{busy?"Menyimpan...":todayDone?"Rekonsiliasi hari ini sudah dibuat":"Simpan Rekonsiliasi Kas"}</button>
  </form>
  <section className="space-y-2"><h2 className="text-lg font-bold text-slate-900">Riwayat Rekonsiliasi Kas</h2>{loading?<div className="space-y-3"><SkeletonBlock className="h-32"/><SkeletonBlock className="h-32"/></div>:rows.map(row=><article key={row.id} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
   <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="font-bold text-slate-900">{row.location?.name??"Lokasi"} · {row.reconciliation_date}</p><p className="text-xs text-slate-500">Kas: {money(Number(row.cash_difference))} · Non-tunai: {money(Number(row.non_cash_difference))}</p></div><span className={"rounded-full px-3 py-1 text-xs font-bold "+(row.status==="BALANCED"?"bg-emerald-100 text-emerald-800":row.status==="REVIEWED"?"bg-blue-100 text-blue-800":"bg-amber-100 text-amber-900")}>{row.status==="BALANCED"?"Cocok":row.status==="REVIEWED"?"Sudah Diperiksa":"Ada Selisih"}</span></div>
   <div className="grid grid-cols-2 gap-3 text-sm"><div><p className="text-slate-500">Kas diharapkan</p><b className="tabular-nums">{money(Number(row.expected_cash))}</b></div><div><p className="text-slate-500">Kas aktual</p><b className="tabular-nums">{money(Number(row.actual_cash))}</b></div><div><p className="text-slate-500">Non-tunai diharapkan</p><b className="tabular-nums">{money(Number(row.expected_non_cash))}</b></div><div><p className="text-slate-500">Non-tunai aktual</p><b className="tabular-nums">{money(Number(row.actual_non_cash))}</b></div></div>
   {row.review_note&&<p className="rounded-lg bg-slate-50 p-2 text-sm text-slate-600">Catatan Owner: {row.review_note}</p>}
   {owner&&row.status!=="REVIEWED"&&<div className="flex flex-col gap-2 sm:flex-row"><input aria-label="Catatan pemeriksaan" className={field+" flex-1"} maxLength={1000} placeholder="Catatan pemeriksaan (opsional)" value={reviewNotes[row.id]??""} onChange={e=>setReviewNotes(current=>({...current,[row.id]:e.target.value}))}/><button type="button" disabled={busy||readOnly} onClick={()=>void review(row.id)} className="min-h-12 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white">Tandai Diperiksa</button></div>}
  </article>)}{!loading&&rows.length===0&&<EmptyState title="Belum ada rekonsiliasi" description="Riwayat rekonsiliasi kas akan muncul setelah rekonsiliasi pertama disimpan."/>}</section>
 </section>;
}
