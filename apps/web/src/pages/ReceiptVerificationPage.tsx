import { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
import { CheckCircle2, XCircle } from "lucide-react";

interface VerificationData {
  business_name: string;
  invoice_number: string;
  created_at: string;
  total_amount: number;
  payment_label: "Tunai" | "Non-Tunai" | "Kredit / Tempo";
  status: "LUNAS" | "BELUM LUNAS" | "DIBATALKAN";
  item_count: number;
  due_date?: string | null;
  paid_amount?: number | null;
  remaining_amount?: number | null;
}
export default function ReceiptVerificationPage({ token }: { token: string }) {
  const [data,setData]=useState<VerificationData|null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  useEffect(()=>{
    let active=true;
    setLoading(true);setError("");
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)){setError("Tautan verifikasi nota tidak valid. Pindai ulang kode QR pada nota.");setLoading(false);return;}
    apiFetch<{success:boolean;data?:VerificationData;message?:string}>("/api/transactions/verify/"+encodeURIComponent(token))
      .then(result=>{if(!active)return;if(!result.ok||!result.data.data)throw new Error(result.data.message||"Nota tidak dapat diverifikasi.");setData(result.data.data);})
      .catch(reason=>{if(active)setError(reason instanceof Error?reason.message:"Verifikasi nota gagal.");})
      .finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[token]);
  const money=(value:number)=>"Rp"+Number(value||0).toLocaleString("id-ID");
  const date=(value:string)=>new Intl.DateTimeFormat("id-ID",{dateStyle:"long",timeStyle:"short",timeZone:"Asia/Jakarta"}).format(new Date(value))+" WIB";
  const shortDate=(value:string)=>new Intl.DateTimeFormat("id-ID",{dateStyle:"long",timeZone:"Asia/Jakarta"}).format(new Date(value+"T00:00:00+07:00"));
  return <main className="grid min-h-screen place-items-center bg-slate-50 px-4 py-10">
    <section className="w-full max-w-lg overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xl shadow-slate-900/5">
      <header className="flex items-center gap-3 border-b border-slate-100 p-5"><img src="/logo/jalurstok-logo.svg" alt="JalurStok" className="h-6 w-auto max-w-[135px] object-contain sm:h-7 sm:max-w-[150px]"/><div className="h-6 w-px bg-slate-200" aria-hidden="true" /><p className="text-xs font-medium text-slate-500">Verifikasi nota resmi</p></header>
      <div className="space-y-5 p-5 sm:p-7">
        {loading?<div role="status" className="space-y-3"><div className="h-6 w-48 animate-pulse rounded bg-slate-100"/><div className="h-24 animate-pulse rounded-2xl bg-slate-100"/></div>:error?<div className="space-y-3 text-center"><XCircle size={44} className="mx-auto text-rose-600"/><h1 className="text-xl font-bold text-slate-900">Nota belum dapat diverifikasi</h1><p role="alert" className="text-sm leading-6 text-slate-600">{error}</p></div>:data?<><div className="text-center"><CheckCircle2 size={48} className="mx-auto text-emerald-600"/><h1 className="mt-3 text-xl font-extrabold text-slate-900">Nota Terverifikasi</h1><p className="mt-1 text-sm text-slate-500">Data berikut cocok dengan catatan resmi usaha.</p></div><div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4"><p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">Nama Usaha</p><p className="mt-1 text-lg font-bold text-slate-950">{data.business_name}</p><span className={"mt-3 inline-flex rounded-full px-3 py-1 text-xs font-bold "+(data.status==="LUNAS"?"bg-emerald-100 text-emerald-800":data.status==="BELUM LUNAS"?"bg-amber-100 text-amber-900":"bg-rose-100 text-rose-800")}>{data.payment_label==="Kredit / Tempo"&&data.status==="BELUM LUNAS"?"KREDIT · BELUM LUNAS":data.status}</span></div><dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-3 text-sm"><dt className="text-slate-500">Nomor Nota</dt><dd className="text-right font-semibold text-slate-900">{data.invoice_number}</dd><dt className="text-slate-500">Tanggal & Jam</dt><dd className="text-right font-medium text-slate-900">{date(data.created_at)}</dd><dt className="text-slate-500">Jumlah Item</dt><dd className="text-right font-medium text-slate-900">{data.item_count}</dd><dt className="text-slate-500">Pembayaran</dt><dd className="text-right font-medium text-slate-900">{data.payment_label}</dd><dt className="text-slate-500">Total Nota</dt><dd className="text-right text-lg font-extrabold text-[#102b5c]">{money(data.total_amount)}</dd>{data.payment_label==="Kredit / Tempo"&&<>{data.due_date&&<><dt className="text-slate-500">Jatuh Tempo</dt><dd className="text-right font-medium text-amber-900">{shortDate(data.due_date)}</dd></>}<dt className="text-slate-500">Jumlah Dibayar</dt><dd className="text-right font-medium text-slate-900">{money(Number(data.paid_amount??0))}</dd><dt className="text-slate-500">Sisa Piutang</dt><dd className="text-right font-bold text-amber-900">{money(Number(data.remaining_amount??data.total_amount))}</dd></>}</dl><p className="rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600">Verifikasi ini memastikan nomor nota, total, dan status sesuai dengan catatan server JalurStok. Informasi pribadi pembeli tidak ditampilkan.</p></>:null}
      </div>
      <footer className="border-t border-slate-100 px-5 py-4 text-center text-xs text-slate-500">Verifikasi nota · jalurstok.my.id</footer>
    </section>
  </main>;
}
