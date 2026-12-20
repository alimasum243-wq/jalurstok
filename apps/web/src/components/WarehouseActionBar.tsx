import { useState } from "react";
import { ChevronDown, FileDown, MessageCircle, PackagePlus, Upload, ShoppingCart } from "lucide-react";
import { Button } from "./ui";

type Props = {
  readOnly: boolean;
  catalogBusy: boolean;
  hasProducts: boolean;
  onAddProduct: () => void;
  onPurchase: () => void;
  onImport: () => void;
  onDownloadCatalog: () => void;
  onShareCatalog: () => void;
};

export default function WarehouseActionBar(props: Props) {
  const [open, setOpen] = useState(false);
  return <div className="flex items-center gap-2">
    <Button onClick={props.onAddProduct} disabled={props.readOnly} className="min-w-0 flex-1 whitespace-nowrap px-3"><PackagePlus size={16}/>+ Tambah Produk</Button>
    <div className="hidden items-center gap-2 sm:flex">
      <Button variant="accent" onClick={props.onPurchase} disabled={props.readOnly}><ShoppingCart size={16}/>Pembelian</Button>
      <Button variant="secondary" onClick={props.onImport} disabled={props.readOnly}><Upload size={16}/>Import Excel</Button>
    </div>
    <div className="relative shrink-0">
      <Button variant="secondary" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}><ChevronDown size={16}/>Lainnya</Button>
      {open && <div role="menu" className="absolute right-0 top-full z-30 mt-2 w-56 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
        <div className="space-y-1 sm:hidden">
          <button role="menuitem" type="button" disabled={props.readOnly} onClick={() => { props.onPurchase(); setOpen(false); }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm hover:bg-slate-50 disabled:opacity-50"><ShoppingCart size={16}/>Catat Pembelian</button>
          <button role="menuitem" type="button" disabled={props.readOnly} onClick={() => { props.onImport(); setOpen(false); }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm hover:bg-slate-50 disabled:opacity-50"><Upload size={16}/>Import Excel</button>
        </div>
        <button role="menuitem" type="button" disabled={props.catalogBusy} onClick={() => { props.onDownloadCatalog(); setOpen(false); }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm hover:bg-slate-50 disabled:opacity-50"><FileDown size={16}/>Cetak Katalog PDF</button>
        <button role="menuitem" type="button" disabled={!props.hasProducts} onClick={() => { props.onShareCatalog(); setOpen(false); }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm hover:bg-slate-50 disabled:opacity-50"><MessageCircle size={16}/>Bagikan Katalog ke WA</button>
      </div>}
    </div>
  </div>;
}
