import { useEffect, useRef, useState, type FormEvent } from "react";
import { apiFetch } from "../lib/api";

interface ApiResponse<T>{success:boolean;data:T;message?:string;}
export default function BugReportButton(){
  const [open,setOpen]=useState(false);
  const [title,setTitle]=useState("");
  const [description,setDescription]=useState("");
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const lastEventRef=useRef("");
  useEffect(()=>{
    const send=(raw:string)=>{
      const safe=raw.replace(/Bearer\s+[^\s]+/gi,"[redacted]").slice(0,500);
      if(!safe||safe===lastEventRef.current)return;
      lastEventRef.current=safe;
      void apiFetch<ApiResponse<unknown>>("/api/support/events",{method:"POST",body:JSON.stringify({message:safe,error_code:"CLIENT_ERROR"})}).catch(()=>undefined);
    };
    const onError=(event:ErrorEvent)=>send(event.message||"Frontend runtime error");
    const onRejection=(event:PromiseRejectionEvent)=>send(event.reason instanceof Error?event.reason.message:String(event.reason??"Unhandled promise rejection"));
    window.addEventListener("error",onError);
    window.addEventListener("unhandledrejection",onRejection);
    return()=>{window.removeEventListener("error",onError);window.removeEventListener("unhandledrejection",onRejection);};
  },[]);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();setBusy(true);setMessage("");
    try{
      const result=await apiFetch<ApiResponse<{id:string}>>("/api/support/reports",{method:"POST",body:JSON.stringify({title,description,app_version:"1.0.0"})});
      if(!result.ok)throw new Error(result.data.message||"Laporan gagal dikirim.");
      setTitle("");setDescription("");setMessage("Laporan berhasil dikirim. Tim JalurStok akan meninjaunya.");
    }catch(error){setMessage(error instanceof Error?error.message:"Laporan gagal dikirim.");}
    finally{setBusy(false);}
  }
  return <div className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] right-3 z-30 md:bottom-6 md:right-4">
    {open&&<section aria-label="Form laporan masalah" className="mb-3 w-[min(92vw,380px)] rounded-2xl border border-slate-200 bg-white p-4 shadow-xl">
      <div className="mb-3 flex items-center justify-between"><h2 className="font-bold text-slate-900">Laporkan Masalah</h2><button type="button" onClick={()=>setOpen(false)} aria-label="Tutup" className="rounded-lg px-2 py-1 text-slate-500">✕</button></div>
      <form onSubmit={submit} className="space-y-3">
        <label className="block space-y-1 text-sm font-medium text-slate-700">Judul masalah<input required minLength={4} maxLength={160} value={title} onChange={e=>setTitle(e.target.value)} placeholder="Contoh: Transaksi gagal disimpan" className="w-full rounded-lg border px-3 py-2"/></label>
        <label className="block space-y-1 text-sm font-medium text-slate-700">Jelaskan masalah<textarea required minLength={10} maxLength={5000} rows={4} value={description} onChange={e=>setDescription(e.target.value)} placeholder="Apa yang terjadi dan langkah sebelum masalah muncul?" className="w-full resize-y rounded-lg border px-3 py-2"/></label>
        {message&&<p role="status" className="rounded-lg bg-slate-50 p-2 text-xs text-slate-700">{message}</p>}
        <button disabled={busy} className="w-full rounded-lg bg-[#102b5c] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy?"Mengirim...":"Kirim Laporan"}</button>
      </form>
    </section>}
    <button type="button" onClick={()=>setOpen(v=>!v)} className="rounded-full bg-[#102b5c] px-4 py-3 text-sm font-semibold text-white shadow-lg hover:bg-[#1f3e75]">Laporkan Bug</button>
  </div>;
}
