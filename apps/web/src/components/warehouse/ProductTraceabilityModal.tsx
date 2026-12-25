import type { Dispatch, SetStateAction } from "react";
import type { Product } from "../PosView";
import { labelMovement } from "../../lib/labels";
import { exportCsv } from "../../lib/csv";
import { EmptyState, fieldClass as field, Modal } from "../ui";

type TraceLocation = { id: string; name: string };
type TraceLedger = {
  id: string;
  created_at: string;
  reference_type: string;
  reference_id: string | null;
  qty_change: number;
  balance_after: number;
  notes: string | null;
  product?: { name: string; sku: string } | null;
  location?: { name: string } | null;
  actor?: { name: string } | null;
};
type Props = {
  traceProduct: Product | null;
  setTraceProduct: Dispatch<SetStateAction<Product | null>>;
  locs: TraceLocation[];
  traceLedgers: TraceLedger[];
  traceLocation: string;
  setTraceLocation: Dispatch<SetStateAction<string>>;
  traceFrom: string;
  setTraceFrom: Dispatch<SetStateAction<string>>;
  traceTo: string;
  setTraceTo: Dispatch<SetStateAction<string>>;
  traceLoading: boolean;
  traceError: string;
};

export default function ProductTraceabilityModal({
  traceProduct, setTraceProduct, locs, traceLedgers,
  traceLocation, setTraceLocation, traceFrom, setTraceFrom,
  traceTo, setTraceTo, traceLoading, traceError
}: Props) {
  return (
    <Modal
        open={Boolean(traceProduct)}
        onClose={()=>setTraceProduct(null)}
        title={traceProduct?"Riwayat Pergerakan Produk — "+traceProduct.name:"Lacak Produk"}
        className="max-w-4xl"
      >
        <div
          className="space-y-3"
        >
          <p
            className="text-xs text-slate-500"
          >{traceProduct?.sku} · Timeline mutasi stok dari Kartu Mutasi. HPP dan harga modal tidak ditampilkan.</p>
          <div
            className="grid gap-2 sm:grid-cols-3"
          >
            <label
              className="space-y-1 text-xs font-semibold"
            >Lokasi<select className={field} value={traceLocation} onChange={e=>setTraceLocation(e.target.value)}>
              <option
                value=""
              >Semua lokasi</option>{locs.map(location=>
                <option
                  key={location.id}
                  value={location.id}
                >{location.name}</option>)}</select>
          </label>
        <label
          className="space-y-1 text-xs font-semibold"
        >Dari tanggal<input type="date" className={field} value={traceFrom} onChange={e=>setTraceFrom(e.target.value)}/>
        </label>
      <label
        className="space-y-1 text-xs font-semibold"
      >Sampai tanggal<input type="date" className={field} value={traceTo} onChange={e=>setTraceTo(e.target.value)}/>
      </label>
      </div>
      <div
        className="flex justify-end"
      >
        <button
          type="button"
          disabled={!traceLedgers.length}
          onClick={()=>exportCsv("jalurstok-traceability-"+(traceProduct?.sku??"produk"),["Waktu","Jenis Mutasi","SKU","Produk","Lokasi","Reference Type","Reference ID","Perubahan","Saldo Setelah","Catatan","Pelaku"],traceLedgers.map(row=>[new Date(row.created_at).toLocaleString("id-ID"),labelMovement(row.reference_type),row.product?.sku??"",row.product?.name??"",row.location?.name??"",row.reference_type,row.reference_id??"",row.qty_change,row.balance_after,row.notes??"",row.actor?.name??""]))}
          className="min-h-10 rounded-lg border border-[#102b5c] px-3 text-xs font-semibold text-[#102b5c]"
        >Ekspor CSV</button>
      </div>{traceError&&<p
        role="alert"
        className="rounded-lg bg-red-50 p-3 text-sm text-red-700"
      >{traceError}</p>}{traceLoading?<p
        className="py-6 text-center text-sm text-slate-500"
      >Memuat riwayat...</p>:traceLedgers.length===0?<EmptyState title="Belum ada pergerakan stok" description="Tidak ada pergerakan stok yang sesuai dengan filter ini." action={(traceLocation||traceFrom||traceTo)?<button type="button" onClick={()=>{setTraceLocation("");setTraceFrom("");setTraceTo("");}} className="min-h-11 rounded-xl border border-[#102b5c] px-4 text-sm font-semibold text-[#102b5c]">Reset filter</button>:undefined}/>:<ol
        className="max-h-[55vh] space-y-3 overflow-y-auto"
      >{traceLedgers.slice().reverse().map(row=>
          <li
            key={row.id}
            className="relative rounded-xl border border-slate-200 p-3"
          >
            <div
              className="flex flex-wrap items-start justify-between gap-2"
            >
              <div>
                <b
                  className="text-sm"
                >{labelMovement(row.reference_type)}</b>
                <p
                  className="text-xs text-slate-500"
                >{row.location?.name??"Lokasi"} · {new Date(row.created_at).toLocaleString("id-ID")}</p>
              </div>
            <span
              className={"rounded-full px-2 py-1 text-xs font-semibold "+(row.qty_change>=0?"bg-emerald-50 text-emerald-800":"bg-rose-50 text-rose-800")}
            >{row.qty_change>0?"+":""}{row.qty_change}</span>
          </div>
          <div
            className="mt-2 grid grid-cols-2 gap-2 text-xs text-slate-600"
          >
            <p>Saldo setelah: <b>{row.balance_after}</b>
            </p>
          <p>Pelaku: <b>{row.actor?.name??"—"}</b>
          </p>
          </div>{row.notes&&<p
            className="mt-2 text-xs text-slate-600"
          >{row.notes}</p>}</li>)}</ol>}</div>
      </Modal>
  );
}
