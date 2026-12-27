import type { SalesPerformance } from "./types";
type Props={showSalesFeatures:boolean;salesPerformance:SalesPerformance|null;displayMoney:(value:number|null|undefined)=>string;periodLabel:string};
export default function SalesPerformanceSection({showSalesFeatures,salesPerformance,displayMoney,periodLabel}:Props){return(
<>
{showSalesFeatures && <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-bold text-slate-900">Performa Tim Sales</h2><p className="text-xs text-slate-500">Omzet bersih, setoran, dan barang rusak · {periodLabel}</p></div><span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-600">{salesPerformance?.sales.length ?? 0} akun</span></div>
      {(salesPerformance?.sales ?? []).length ? <div className="mt-3 space-y-3">{salesPerformance!.sales.map(sales => <article key={sales.user_id} className="rounded-xl border border-slate-200 p-3">
        <h3 className="font-semibold text-slate-900">{sales.name}</h3>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
          <div className="rounded-lg bg-slate-50 p-2"><p className="text-xs text-slate-500">Omzet bersih</p><p className="text-sm font-bold tabular-nums">{displayMoney(sales.net_revenue)}</p></div>
          <div className="rounded-lg bg-emerald-50 p-2"><p className="text-xs text-emerald-800">Setoran diterima</p><p className="text-sm font-bold tabular-nums">{displayMoney(sales.deposit_accepted)}</p></div>
          <div className="rounded-lg bg-amber-50 p-2"><p className="text-xs text-amber-900">Setoran menunggu</p><p className="text-sm font-bold tabular-nums">{displayMoney(sales.deposit_pending)}</p></div>
          <div className="rounded-lg bg-rose-50 p-2"><p className="text-xs text-rose-800">Barang rusak</p><p className="text-sm font-bold tabular-nums">{sales.damaged_qty.toLocaleString("id-ID")} unit</p></div>
          <div className="rounded-lg bg-rose-50 p-2"><p className="text-xs text-rose-800">Estimasi kerugian</p><p className="text-sm font-bold tabular-nums">{displayMoney(sales.damaged_loss)}</p></div>
        </div>
      </article>)}</div> : <p className="mt-3 rounded-xl bg-slate-50 p-3 text-sm text-slate-500">Belum ada akun Sales aktif pada usaha ini.</p>}
      <div className="mt-4 border-t border-slate-100 pt-3"><div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-semibold text-slate-900">Kerugian Barang Rusak</h3><p className="text-xs text-slate-500">Qty rusak × HPP produk saat ini</p></div><div className="text-right"><p className="text-xs text-slate-500">{(salesPerformance?.damaged_total_qty ?? 0).toLocaleString("id-ID")} unit</p><p className="font-bold tabular-nums text-rose-700">{displayMoney(salesPerformance?.damaged_total_loss ?? 0)}</p></div></div>
        {(salesPerformance?.damaged_products ?? []).length ? <div className="mt-2 divide-y divide-slate-100">{salesPerformance!.damaged_products.map(product => <div key={product.product_id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"><div className="min-w-0"><p className="font-semibold text-slate-800">{product.name}</p><p className="text-xs text-slate-500">{product.qty_damaged} unit × {displayMoney(product.unit_cost)}</p></div><strong className="tabular-nums text-rose-700">{displayMoney(product.loss)}</strong></div>)}</div> : <p className="mt-2 text-sm text-slate-500">Belum ada barang rusak pada periode ini.</p>}
      </div>
    </section>}
</>
);}
