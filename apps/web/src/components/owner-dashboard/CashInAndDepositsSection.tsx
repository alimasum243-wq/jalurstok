import type { Dispatch, SetStateAction } from "react";
import type { Deposit, Summary } from "./types";
type Props={summary:Summary|null;payments:{cash:number;nonCash:number;count:number};displayMoney:(value:number|null|undefined)=>string;showSalesFeatures:boolean;outstandingDeposits:Deposit[];pendingDeposits:Deposit[];correctionDeposits:Deposit[];reviewNotes:Record<string,string>;setReviewNotes:Dispatch<SetStateAction<Record<string,string>>>;reviewBusy:boolean;reviewDeposit:(id:string,status:"ACCEPTED"|"NEEDS_CORRECTION")=>void};
export default function CashInAndDepositsSection({summary,payments,displayMoney,showSalesFeatures,outstandingDeposits,pendingDeposits,correctionDeposits,reviewNotes,setReviewNotes,reviewBusy,reviewDeposit}:Props){return(
<section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between gap-2"><div><h2 className="font-bold text-slate-900">Uang Masuk</h2><p className="text-xs text-slate-500">Rekap pembayaran dari transaksi tersimpan</p></div>{summary != null && <p className="text-xs text-slate-500">{payments.count} transaksi</p>}</div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <div className="flex h-full flex-col justify-between rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Tunai</p><p className="mt-1 font-bold tabular-nums text-slate-900">{displayMoney(payments.cash)}</p></div>
        <div className="flex h-full flex-col justify-between rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Non-Tunai</p><p className="mt-1 font-bold tabular-nums text-slate-900">{displayMoney(payments.nonCash)}</p></div>
      </div>
      {Number(summary?.payment_credit??0)>0&&<div className="mt-2 flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3"><div><p className="text-xs font-semibold text-amber-900">Penjualan Kredit</p><p className="text-xs text-amber-800">Belum diterima sebagai kas.</p></div><b className="tabular-nums text-amber-950">{displayMoney(summary?.payment_credit)}</b></div>}
      <p className="mt-2 text-xs text-slate-500">Pencatatan pembayaran non-tunai (diproses di luar aplikasi).</p>
      {showSalesFeatures && outstandingDeposits.length > 0 && <div id="sales-deposit-review" className="mt-3 scroll-mt-24 border-t border-slate-100 pt-3">
        <div className="space-y-3"><p className="text-sm font-semibold text-amber-800">{pendingDeposits.length} setoran menunggu · {correctionDeposits.length} perlu perbaikan</p>
          {outstandingDeposits.slice(0,3).map(deposit=><article key={deposit.id} className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
            <div className="flex flex-wrap justify-between gap-2 text-sm"><b>{deposit.sales_user?.name ?? "Sales"} · {deposit.location?.name ?? "Lokasi"}</b><span className="text-xs text-slate-500">{deposit.deposit_date}</span></div>
            <p className="mt-1 text-sm">Setoran {displayMoney(deposit.deposit_amount)}</p>
            <label className="mt-2 block text-xs font-medium text-slate-600">Catatan pemeriksaan<textarea value={reviewNotes[deposit.id] ?? ""} onChange={event=>setReviewNotes(current=>({...current,[deposit.id]:event.target.value}))} className="mt-1 min-h-11 w-full rounded-lg border px-3 py-2 text-sm"/></label>
            <div className="mt-2 flex flex-wrap gap-2"><button type="button" disabled={reviewBusy} onClick={()=>void reviewDeposit(deposit.id,"ACCEPTED")} className="min-h-11 rounded-xl bg-emerald-700 px-3 text-xs font-semibold text-white disabled:opacity-50">Terima</button><button type="button" disabled={reviewBusy} onClick={()=>void reviewDeposit(deposit.id,"NEEDS_CORRECTION")} className="min-h-11 rounded-xl border border-amber-300 bg-white px-3 text-xs font-semibold text-amber-800 disabled:opacity-50">Minta Perbaikan</button></div>
          </article>)}
        </div>
      </div>}
    </section>
);}
