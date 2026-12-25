import type { FormEvent } from "react";
import { fieldClass as field } from "../ui";
import ProductQuickSearch from "../ProductQuickSearch";
import type { Product } from "../PosView";
import type { WarehouseLocation as Loc } from "./types";

export type TransferItem = { product_id: string; qty: string };

export interface StockTransferFormProps {
  readOnly: boolean;
  busy: boolean;
  products: Product[];
  locs: Loc[];
  from: string;
  onFromChange: (locationId: string) => void;
  to: string;
  onToChange: (locationId: string) => void;
  items: TransferItem[];
  onItemsChange: (items: TransferItem[]) => void;
  onScanItem: (index: number) => void;
  notes: string;
  onNotesChange: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
}

export default function StockTransferForm(props: StockTransferFormProps) {
  const { readOnly, busy, products, locs, from, to, items: transferItems, notes } = props;
  const setTransferItems = props.onItemsChange;
  return <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,0.8fr)]">
    <form onSubmit={props.onSubmit} className="max-w-2xl space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <h2 className="font-bold">Transfer Antar Lokasi</h2>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="text-xs font-semibold">Lokasi Asal</span>
          <select className={field} value={from} onChange={e=>props.onFromChange(e.target.value)}>{locs.map(l=>
            <option key={l.id} value={l.id}>{l.name}</option>)}</select>
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-semibold">Lokasi Tujuan</span>
          <select className={field} value={to} onChange={e=>props.onToChange(e.target.value)}>{locs.map(l=>
            <option key={l.id} value={l.id}>{l.name}</option>)}</select>
        </label>
      </div>{transferItems.map((item,index)=>
      <div key={index} className="grid grid-cols-[minmax(0,1fr)_90px_auto] items-end gap-2">
        <label className="min-w-0 space-y-1">
          <span className="text-xs font-semibold">Produk · Stok asal: {products.find(p=>p.id===item.product_id)?.stock_qty??"-"}</span>
          <div className="flex gap-2">
            <div className="min-w-0 flex-1">
              <ProductQuickSearch products={products.filter(product=>product.is_active!==false)} value={item.product_id} onChange={product_id=>setTransferItems(transferItems.map((v,i)=>i===index?{...v,product_id}:v))}/>
            </div>
            <button type="button" onClick={()=>props.onScanItem(index)} className="min-h-11 shrink-0 rounded-xl border border-[#102b5c] px-2 text-xs font-semibold text-[#102b5c]">Scan</button>
          </div>
        </label>
        <label className="space-y-1">
          <span className="text-xs font-semibold">Jumlah</span>
          <input className={field} type="number" min="1" value={item.qty} onChange={e=>setTransferItems(transferItems.map((v,i)=>i===index?{...v,qty:e.target.value}:v))}/>
        </label>
        <button type="button" disabled={transferItems.length===1} onClick={()=>setTransferItems(transferItems.length>1?transferItems.filter((_,i)=>i!==index):transferItems)} className="rounded border px-2 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-40">Hapus</button>
      </div>)}<button type="button" onClick={()=>setTransferItems([...transferItems,{product_id:"",qty:"1"}])} className="rounded border px-3 py-2 text-sm">Tambah Barang</button>
      <label className="block space-y-1">
        <span className="text-xs font-semibold">Catatan Transfer (opsional)</span>
        <textarea className={field} value={notes} onChange={e=>props.onNotesChange(e.target.value)}/>
      </label>
      <button
        disabled={readOnly||busy||from===to||transferItems.length===0||transferItems.some(item=>!item.product_id||!Number.isFinite(Number(item.qty))||Number(item.qty)<1)}
        className="min-h-11 rounded-xl bg-[#102b5c] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#183c78] disabled:cursor-not-allowed disabled:opacity-50"
      >{busy?"Memproses...":"Proses Transfer"}</button>
    </form>
    <aside className="rounded-2xl border border-slate-200 bg-slate-50 p-5">
      <h3 className="font-bold text-[#102b5c]">Panduan Transfer Stok</h3>
      <p className="mt-2 text-sm leading-6 text-slate-600">Pilih lokasi asal dan tujuan, lalu tambahkan produk serta jumlah yang dipindahkan. Pastikan stok tersedia dan lokasi tujuan benar sebelum memproses transfer.</p>
      <p className="mt-3 text-xs text-slate-500">Transfer akan tercatat pada Kartu Mutasi di kedua lokasi.</p>
    </aside>
  </div>;
}
