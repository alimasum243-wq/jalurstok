import { useEffect, useRef, useState } from "react";
import { ChevronDown, FileDown, PackagePlus, Upload, ShoppingCart } from "lucide-react";
import { Button } from "./ui";
function MessageCircleIcon({ size = 16 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg>;
}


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
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleMouseDown = (event: MouseEvent) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return <div className="flex items-center gap-2">
    <Button onClick={props.onAddProduct} disabled={props.readOnly} className="min-w-0 flex-1 whitespace-nowrap px-3"><PackagePlus size={16}/>Tambah Produk</Button>
    <div className="hidden items-center gap-2 sm:flex">
      <Button variant="accent" onClick={props.onPurchase} disabled={props.readOnly}><ShoppingCart size={16}/>Pembelian</Button>
      <Button variant="secondary" onClick={props.onImport} disabled={props.readOnly}><Upload size={16}/>Import Excel</Button>
    </div>
    <div ref={menuRef} className="relative shrink-0">
      <Button variant="secondary" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}>Lainnya<ChevronDown size={16}/></Button>
      {open && <div role="menu" className="absolute right-0 top-full z-30 mt-2 w-56 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
        <div className="space-y-1 sm:hidden">
          <button role="menuitem" type="button" disabled={props.readOnly} onClick={() => { props.onPurchase(); setOpen(false); }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm hover:bg-slate-50 disabled:opacity-50"><ShoppingCart size={16}/>Catat Pembelian</button>
          <button role="menuitem" type="button" disabled={props.readOnly} onClick={() => { props.onImport(); setOpen(false); }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm hover:bg-slate-50 disabled:opacity-50"><Upload size={16}/>Import Excel</button>
        </div>
        <button role="menuitem" type="button" disabled={props.catalogBusy || !props.hasProducts} onClick={() => { props.onShareCatalog(); setOpen(false); }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm hover:bg-slate-50 disabled:opacity-50"><MessageCircleIcon size={16}/>Bagikan Katalog ke WA</button>
        <button role="menuitem" type="button" disabled={props.catalogBusy || !props.hasProducts} onClick={() => { props.onDownloadCatalog(); setOpen(false); }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm hover:bg-slate-50 disabled:opacity-50"><FileDown size={16}/>Cetak Katalog PDF</button>
        
      </div>}
    </div>
  </div>;
}
