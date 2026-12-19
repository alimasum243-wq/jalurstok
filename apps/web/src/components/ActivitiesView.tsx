import { useCallback, useEffect, useState, type FormEvent } from "react";
import { apiFetch } from "../lib/api";
type Activity={id:string;title:string;notes?:string|null;priority:"LOW"|"NORMAL"|"HIGH";due_date?:string|null;status:"OPEN"|"DONE"|"CANCELLED";entity_type?:string|null;assigned_to?:string|null;assignee?:{name:string}|null;creator?:{name:string}|null};
type Api<T>={data?:T;message?:string};
const field="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900";
export default function ActivitiesView({userId,role,readOnly}:{userId:string;role:string;readOnly:boolean}){
 const [rows,setRows]=useState<Activity[]>([]),[users,setUsers]=useState<Array<{id:string;name:string;is_active?:boolean}>>([]);
 const [filter,setFilter]=useState<"OPEN"|"DONE"|"MINE">("OPEN");
 const [title,setTitle]=useState(""),[notes,setNotes]=useState(""),[priority,setPriority]=useState("NORMAL"),[due,setDue]=useState(""),[assignee,setAssignee]=useState("");
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
 const load=useCallback(async()=>{
  const [a,u]=await Promise.all([apiFetch<Api<Activity[]>>("/api/operations/activities?"+(filter==="MINE"?"mine=1":"status="+filter)),apiFetch<Api<Array<{id:string;name:string}>>>("/api/users")]);
  if(!a.ok)throw new Error(a.data.message||"Gagal memuat aktivitas.");
  setRows(a.data.data??[]);if(u.ok)setUsers(u.data.data??[]);
 },[filter]);
 useEffect(()=>{void load().catch(e=>setError(e instanceof Error?e.message:"Gagal memuat."));},[load]);
 async function create(event:FormEvent){
  event.preventDefault();if(readOnly||busy)return;setBusy(true);setError("");setMessage("");
  try{const r=await apiFetch<Api<Activity>>("/api/operations/activities",{method:"POST",body:JSON.stringify({title,notes,priority,due_date:due||null,assigned_to:assignee||userId,entity_type:"GENERAL"})});if(!r.ok)throw new Error(r.data.message||"Gagal membuat tugas.");setTitle("");setNotes("");setDue("");setMessage("Tindak lanjut berhasil dibuat.");await load();}
  catch(e){setError(e instanceof Error?e.message:"Gagal menyimpan.");}finally{setBusy(false);}
 }
 async function finish(id:string){
  setBusy(true);setError("");try{const r=await apiFetch<Api<Activity>>("/api/operations/activities/"+id,{method:"PATCH",body:JSON.stringify({status:"DONE"})});if(!r.ok)throw new Error(r.data.message||"Gagal menyelesaikan tugas.");setMessage("Tugas ditandai selesai.");await load();}
  catch(e){setError(e instanceof Error?e.message:"Gagal memperbarui.");}finally{setBusy(false);}
 }
 const urgent=rows.filter(x=>x.status==="OPEN"&&x.priority==="HIGH").length;
 return <section className="space-y-4"><header><p className="text-xs font-semibold uppercase tracking-wide text-teal-700">Kolaborasi</p><h1 className="text-2xl font-bold text-slate-950">Tindak Lanjut Tim</h1><p className="mt-1 text-sm text-slate-600">Catat pekerjaan, tentukan penanggung jawab, dan pantau penyelesaiannya.</p></header>
  <div className="grid grid-cols-2 gap-3"><div className="rounded-2xl border bg-white p-4"><p className="text-xs text-slate-500">Tugas terbuka</p><b className="text-2xl tabular-nums">{rows.filter(x=>x.status==="OPEN").length}</b></div><div className="rounded-2xl border border-amber-200 bg-amber-50 p-4"><p className="text-xs text-amber-800">Prioritas mendesak</p><b className="text-2xl tabular-nums text-amber-900">{urgent}</b></div></div>
  {error&&<p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}{message&&<p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-700">{message}</p>}
  <form onSubmit={create} className="grid gap-3 rounded-2xl border bg-white p-4"><h2 className="font-bold text-slate-900">Tambah Tindak Lanjut</h2><label className="space-y-1 text-sm font-semibold">Judul<input className={field} required maxLength={160} value={title} onChange={e=>setTitle(e.target.value)}/></label><label className="space-y-1 text-sm font-semibold">Catatan<textarea className={field+" min-h-20 py-3"} maxLength={4000} value={notes} onChange={e=>setNotes(e.target.value)}/></label><div className="grid gap-3 sm:grid-cols-3"><label className="space-y-1 text-sm font-semibold">Prioritas<select className={field} value={priority} onChange={e=>setPriority(e.target.value)}><option value="LOW">Rendah</option><option value="NORMAL">Normal</option><option value="HIGH">Tinggi</option></select></label><label className="space-y-1 text-sm font-semibold">Jatuh tempo<input className={field} type="date" value={due} onChange={e=>setDue(e.target.value)}/></label><label className="space-y-1 text-sm font-semibold">Penanggung jawab<select className={field} value={assignee} onChange={e=>setAssignee(e.target.value)}><option value="">Saya sendiri</option>{users.filter(x=>x.id!==userId&&x.is_active!==false).map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label></div><button disabled={busy||readOnly} className="min-h-11 rounded-xl bg-[#102b5c] px-4 text-sm font-bold text-white disabled:opacity-50">{busy?"Menyimpan...":"Tambah Tugas"}</button></form>
  <div className="flex flex-wrap gap-2">{([["OPEN","Terbuka"],["DONE","Selesai"],["MINE","Tugas Saya"]] as const).map(([value,label])=><button key={value} type="button" onClick={()=>setFilter(value)} className={"min-h-10 rounded-xl px-4 text-sm font-semibold "+(filter===value?"bg-[#102b5c] text-white":"border border-slate-200 bg-white text-slate-700")}>{label}</button>)}</div>
  <div className="space-y-2">{rows.map(row=><article key={row.id} className="rounded-2xl border bg-white p-4"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><h3 className="font-bold text-slate-900">{row.title}</h3><p className="mt-1 text-xs text-slate-500">{row.assignee?.name?"Untuk "+row.assignee.name:"Belum ditugaskan"}{row.due_date?" · Jatuh tempo "+row.due_date:""}</p>{row.notes&&<p className="mt-2 whitespace-pre-wrap text-sm text-slate-600">{row.notes}</p>}</div><span className={"shrink-0 rounded-full px-2 py-1 text-xs font-bold "+(row.priority==="HIGH"?"bg-rose-100 text-rose-800":row.priority==="LOW"?"bg-slate-100 text-slate-600":"bg-blue-50 text-blue-800")}>{row.priority==="HIGH"?"Tinggi":row.priority==="LOW"?"Rendah":"Normal"}</span></div>{row.status==="OPEN"&&<button type="button" disabled={busy||readOnly} onClick={()=>void finish(row.id)} className="mt-3 min-h-10 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white disabled:opacity-40">✓ Selesai</button>}{row.status==="DONE"&&<p className="mt-2 text-xs font-semibold text-emerald-700">Selesai</p>}</article>)}{rows.length===0&&<p className="rounded-xl border border-dashed p-5 text-sm text-slate-500">Tidak ada aktivitas pada filter ini.</p>}</div>
 </section>;
}
