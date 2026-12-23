import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";

export interface SearchableProduct { id:string; name:string; sku:string; barcode?:string|null; oem_code?:string|null; compatible_models?:string|null; base_unit?:string; stock_qty?:number|null; }
export default function ProductQuickSearch({products,value,onChange,label="Cari produk",placeholder="Ketik nama, SKU, atau barcode..."}:{
  products:SearchableProduct[]; value:string; onChange:(id:string)=>void; label?:string; placeholder?:string;
}){
  const [query,setQuery]=useState("");
  const [expanded,setExpanded]=useState(false);
  const selected=products.find(product=>product.id===value);
  const filtered=useMemo(()=>{
    const term=query.trim().toLocaleLowerCase("id-ID");
    return products.filter(product=>!term||[product.name,product.sku,product.barcode??"",product.oem_code??"",product.compatible_models??""].some(value=>value.toLocaleLowerCase("id-ID").includes(term))).slice(0,12);
  },[products,query]);
  if(selected&&!expanded)return <div className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-[#0D9488]/40 bg-teal-50 px-3 py-2"><div className="min-w-0"><p className="truncate text-sm font-semibold text-slate-900">{selected.name}</p><p className="truncate text-xs text-slate-500">{selected.sku}{selected.barcode?" · "+selected.barcode:""}{selected.base_unit?" · "+selected.base_unit:""}</p></div><button type="button" onClick={()=>setExpanded(true)} className="min-h-9 shrink-0 rounded-lg border border-teal-200 bg-white px-3 text-xs font-bold text-[#0D9488]">Ganti</button></div>;
  return <div className="space-y-2">
    <label className="relative block"><span className="sr-only">{label}</span><Search size={17} className="absolute left-3 top-3 text-slate-400"/><input autoComplete="off" value={query} onChange={event=>setQuery(event.target.value)} placeholder={placeholder} className="min-h-11 w-full rounded-xl border border-slate-300 py-2 pl-10 pr-10 text-sm focus:border-[#102b5c] focus:outline-none focus:ring-2 focus:ring-blue-100"/>{query&&<button type="button" aria-label="Hapus pencarian" onClick={()=>setQuery("")} className="absolute right-2 top-1.5 grid h-8 w-8 place-items-center rounded-lg text-slate-400"><X size={15}/></button>}</label>
    <div className="max-h-52 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1">{filtered.map(product=><button key={product.id} type="button" onClick={()=>{onChange(product.id);setExpanded(false);setQuery("");}} className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left hover:bg-slate-50"><span className="min-w-0"><span className="block truncate text-sm font-semibold text-slate-800">{product.name}</span><span className="block truncate text-xs text-slate-500">{product.sku}{product.barcode?" · "+product.barcode:""}</span></span>{product.stock_qty!=null&&<span className="shrink-0 text-xs tabular-nums text-slate-500">Stok {product.stock_qty}</span>}</button>)}{filtered.length===0&&<p className="p-3 text-center text-xs text-slate-500">Produk tidak ditemukan.</p>}</div>
  </div>;
}
