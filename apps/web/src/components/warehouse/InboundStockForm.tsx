import type { FormEvent } from "react";
import { fieldClass as field } from "../ui";
import ProductQuickSearch from "../ProductQuickSearch";
import type { Product } from "../PosView";
import type { WarehouseLocation as Loc } from "./types";

export interface InboundStockFormProps {
  readOnly: boolean;
  busy: boolean;
  products: Product[];
  locs: Loc[];
  location: string;
  onLocationChange: (locationId: string) => void;
  productId: string;
  onProductChange: (productId: string) => void;
  onScan: () => void;
  qty: string;
  onQtyChange: (value: string) => void;
  unitCost: string;
  onUnitCostChange: (value: string) => void;
  usePurchaseUnit: boolean;
  onUsePurchaseUnitChange: (value: boolean) => void;
  supplier: string;
  onSupplierChange: (value: string) => void;
  invoice: string;
  onInvoiceChange: (value: string) => void;
  notes: string;
  onNotesChange: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
}

export default function InboundStockForm(props: InboundStockFormProps) {
  const { readOnly, busy, products, locs, location, productId, qty, unitCost, usePurchaseUnit, supplier, invoice, notes } = props;
  const selected = products.find(p => p.id === productId);
  return <form onSubmit={props.onSubmit} className="max-w-xl space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
    <h2 className="font-bold">Stok Masuk</h2>
    <label className="block space-y-1">
      <span className="text-xs font-semibold">Lokasi</span>
      <select className={field} value={location} onChange={e=>props.onLocationChange(e.target.value)}>{locs.map(l=>
        <option key={l.id} value={l.id}>{l.name}</option>)}</select>
    </label>
    <div className="space-y-1">
      <span className="text-xs font-semibold">Cari Produk</span>
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <ProductQuickSearch products={products.filter(product=>product.is_active!==false)} value={productId} onChange={props.onProductChange}/>
        </div>
        <button type="button" onClick={props.onScan} className="min-h-11 shrink-0 rounded-xl border border-[#102b5c] px-3 text-xs font-semibold text-[#102b5c]">Scan Kamera HP</button>
      </div>
    </div>
    <p className="rounded-lg bg-blue-50 p-3 text-xs font-semibold text-blue-900">Stok saat ini di {locs.find(l=>l.id===location)?.name||"lokasi"}: {selected?.stock_qty??0} {selected?.base_unit||""}</p>
    <label className="block space-y-1">
      <span className="text-xs font-semibold">Jumlah</span>
      <input className={field} type="number" min="1" required value={qty} onChange={e=>props.onQtyChange(e.target.value)}/>
    </label>
    <label className="block space-y-1">
      <span className="text-xs font-semibold">Harga Beli / HPP per satuan input (Rp) · Opsional</span>
      <input className={field} type="number" step="0.01" min="0.01" value={unitCost} onChange={e=>props.onUnitCostChange(e.target.value)} placeholder="Kosongkan jika tidak ingin mengubah HPP"/>
      <span className="text-xs leading-5 text-slate-500">Jika diisi, HPP rata-rata (AVCO) diperbarui otomatis. Harga mengikuti satuan input yang dipilih, termasuk konversi satuan beli.</span>
    </label>{selected?.purchase_unit&&Number(selected?.conversion_rate)>1&&<label className="flex items-center gap-2 rounded-lg bg-slate-50 p-3 text-sm">
      <input type="checkbox" checked={usePurchaseUnit} onChange={e=>props.onUsePurchaseUnitChange(e.target.checked)}/>Gunakan satuan pembelian ({selected?.purchase_unit})</label>}<p className="text-xs text-slate-500">Jumlah stok dasar: {Number(qty)*(usePurchaseUnit?Number(selected?.conversion_rate||1):1)} {selected?.base_unit||""}</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block space-y-1">
        <span className="text-xs font-semibold">Nama Supplier (opsional)</span>
        <input minLength={2} maxLength={100} className={field} value={supplier} onChange={e=>props.onSupplierChange(e.target.value)} placeholder="Nama pemasok"/>
      </label>
      <label className="block space-y-1">
        <span className="text-xs font-semibold">Nomor Faktur / Surat Jalan (opsional)</span>
        <input maxLength={60} className={field} value={invoice} onChange={e=>props.onInvoiceChange(e.target.value)} placeholder="Nomor dokumen"/>
      </label>
    </div>
    <label className="block space-y-1">
      <span className="text-xs font-semibold">Catatan (opsional)</span>
      <textarea maxLength={200} className={field} value={notes} onChange={e=>props.onNotesChange(e.target.value)}/>
    </label>
    <button disabled={readOnly||busy} className="min-h-11 rounded-xl bg-[#102b5c] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#183c78]">{busy?"Memproses...":"Catat Stok Masuk"}</button>
  </form>;
}
