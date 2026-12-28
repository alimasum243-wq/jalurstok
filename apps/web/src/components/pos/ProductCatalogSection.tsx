import type {KeyboardEvent,RefObject} from "react";
import {Camera} from "lucide-react";
import type {Product} from "./types";
import {money} from "./types";
interface Props{privileged:boolean;selectableLocations:Array<{id:string;name:string;is_locked:boolean}>;locations:Array<{id:string;name:string;is_locked:boolean}>;locationId:string;onLocationChange:(v:string)=>void;query:string;onQueryChange:(v:string)=>void;onSearchKeyDown:(e:KeyboardEvent<HTMLInputElement>)=>void;searchInputRef:RefObject<HTMLInputElement|null>;onOpenScanner:()=>void;scanDirectAdd:boolean;onScanDirectAddChange:(v:boolean)=>void;products:Product[];cart:Array<{id:string;qty:number}>;recentlyAdded:string|null;checkoutKeyReady:boolean;onAdd:(p:Product)=>void;}
export default function ProductCatalogSection({privileged,selectableLocations,locations,locationId,onLocationChange,query,onQueryChange,onSearchKeyDown,searchInputRef,onOpenScanner,scanDirectAdd,onScanDirectAddChange,products,cart,recentlyAdded,checkoutKeyReady,onAdd}:Props){return <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      {privileged && selectableLocations.length > 1 ? <label className="block space-y-1"><span className="text-sm font-semibold text-slate-700">Lokasi transaksi</span><select aria-label="Lokasi transaksi" value={locationId} onChange={(e)=>onLocationChange(e.target.value)} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 py-3 text-base focus:border-[#102b5c] focus:outline-none focus:ring-2 focus:ring-[#102b5c]/15">{selectableLocations.map((l)=><option key={l.id} value={l.id}>{l.name}</option>)}</select></label> : privileged ? null :
        <div className="rounded-xl bg-[#102b5c]/5 px-3 py-2 text-sm text-[#0B1F44]">Lokasi penugasan: <strong>{locations.find((l)=>l.id===locationId)?.name || "Belum ditugaskan"}</strong></div>}
      <label className="block space-y-1"><span className="flex items-center justify-between gap-2"><span className="text-sm font-semibold text-slate-700">Cari nama, SKU, atau barcode</span><span className="hidden lg:inline text-xs font-medium text-slate-400">F2 cari · F4 bayar · Esc tutup</span></span><span className="flex gap-2"><input ref={searchInputRef} value={query} onChange={(e)=>onQueryChange(e.target.value)} onKeyDown={onSearchKeyDown} placeholder="Pindai barcode atau ketik nama produk..." className="min-h-12 min-w-0 flex-1 rounded-xl border px-3 py-3 text-base outline-none focus:border-[#102b5c] focus:ring-2 focus:ring-blue-100"/><button type="button" onClick={onOpenScanner} aria-label="Pindai barcode dengan kamera" className="grid min-h-12 min-w-12 place-items-center rounded-xl border border-[#102b5c] text-[#102b5c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#102b5c]/30"><Camera size={20}/></button></span></label><label className="flex min-h-11 items-center gap-2 text-sm font-medium text-slate-700"><input type="checkbox" checked={scanDirectAdd} onChange={e=>onScanDirectAddChange(e.target.checked)} className="h-4 w-4"/>Scan Langsung Tambah (+1 ke keranjang)</label>
      <div className="max-h-[55vh] min-h-56 p-1 pr-2.5 [scrollbar-gutter:stable] grid grid-cols-2 gap-2.5 sm:grid-cols-2 xl:grid-cols-3 overflow-y-auto sm:max-h-[34rem] lg:max-h-[calc(100vh-16rem)]">
        {products.map((p) => {
          const cartQty = cart.find((item) => item.id === p.id)?.qty ?? 0;
          return <article key={p.id} className={`relative min-w-0 rounded-2xl border border-slate-200/80 bg-white p-3 transition-shadow hover:shadow-sm ${recentlyAdded === p.id ? "ring-2 ring-emerald-300 bg-emerald-50/40" : ""}`}>
            <button type="button" onClick={() => onAdd(p) disabled={!checkoutKeyReady || (navigator.onLine && p.stock_qty === 0)} className="flex min-h-[150px] w-full flex-col items-stretch justify-between gap-3 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-700 disabled:opacity-50">
              <div className="min-w-0 space-y-1.5">
                <div className="flex min-w-0 items-start gap-1.5">
                  <span className="line-clamp-2 min-h-11 break-words text-sm font-semibold leading-5 text-slate-900">{p.name}</span>
                </div>
                <p className="truncate text-xs text-slate-500">{p.sku} · {p.base_unit}</p>
                {(p.oem_code || p.compatible_models) && <p className="line-clamp-1 text-xs text-slate-500">{p.oem_code ? "OEM " + p.oem_code : ""}{p.oem_code && p.compatible_models ? " · " : ""}{p.compatible_models || ""}</p>}
              </div>
              <div className="space-y-2">
                <p className="text-base font-extrabold leading-5 tabular-nums tracking-tight text-slate-950">{money(p.retail_price)}</p>
                <div className="flex min-h-6 items-center justify-between gap-1">
                  <span className={`inline-flex max-w-full truncate rounded-full px-2 py-1 text-xs font-semibold ${p.stock_qty === 0 ? "bg-rose-100 text-rose-700" : p.stock_qty !== null && p.stock_qty <= 5 ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-700"}`}>{p.stock_qty === null ? "Stok -" : p.stock_qty === 0 ? "Habis" : p.stock_qty <= 5 ? "Menipis · " + p.stock_qty : "Stok · " + p.stock_qty}</span>
                  {cartQty > 0 && <span className="grid h-6 min-w-6 shrink-0 place-items-center rounded-full bg-[#0D9488] px-1.5 text-xs font-bold text-white">{cartQty}</span>}
                </div>
              </div>
            </button>
          </article>;
        })}
        {!products.length && <p className="col-span-full py-8 text-center text-sm text-slate-500">Produk tidak ditemukan.</p>}
      </div>
    </section>};}