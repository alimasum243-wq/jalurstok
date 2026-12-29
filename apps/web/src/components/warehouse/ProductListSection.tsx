import type { Dispatch, SetStateAction } from "react";
import { EmptyState, fieldClass as field } from "../ui";
import type { Product } from "../PosView";
import { formatWarehouseMoney as money, getWarehouseStockBadge as stockBadge } from "./formatters";
import type { WarehouseLocation as Loc } from "./types";

type Props = {
  from: string;
  setFrom: Dispatch<SetStateAction<string>>;
  locs: Loc[];
  productQuery: string;
  setProductQuery: Dispatch<SetStateAction<string>>;
  productStatusFilter: "all" | "active" | "inactive";
  setProductStatusFilter: Dispatch<SetStateAction<"all" | "active" | "inactive">>;
  productFiltersActive: boolean;
  resetProductFilters: () => void;
  filteredProducts: Product[];
  products: Product[];
  role: string;
  readOnly: boolean;
  setTraceProduct: Dispatch<SetStateAction<Product | null>>;
  setTraceLocation: Dispatch<SetStateAction<string>>;
  setTraceFrom: Dispatch<SetStateAction<string>>;
  setTraceTo: Dispatch<SetStateAction<string>>;
  setCostProduct: Dispatch<SetStateAction<Product | null>>;
  setInProd: Dispatch<SetStateAction<string>>;
  setInLoc: Dispatch<SetStateAction<string>>;
  setTab: Dispatch<SetStateAction<"products" | "inbound" | "transfer" | "ledger">>;
  edit: (product: Product) => void;
  deactivateId: string | null;
  setDeactivateId: Dispatch<SetStateAction<string | null>>;
  onActivate: (productId: string) => void;
  onDeactivate: (productId: string) => void;
};

export default function ProductListSection({
  from, setFrom, locs, productQuery, setProductQuery, productStatusFilter, setProductStatusFilter,
  productFiltersActive, resetProductFilters, filteredProducts, products, role, readOnly,
  setTraceProduct, setTraceLocation, setTraceFrom, setTraceTo, setCostProduct,
  setInProd, setInLoc, setTab, edit, deactivateId, setDeactivateId, onActivate, onDeactivate
}: Props) {
  return <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
    <h2
      className="mb-3 font-bold"
    >Daftar Produk</h2>
    <label
      className="mb-3 block space-y-1"
    >
      <span
        className="text-xs font-semibold"
      >Lokasi stok yang ditampilkan</span>
      <select
        className={field}
        value={from}
        onChange={e=>setFrom(e.target.value)}
      >{locs.map(l=>
          <option
            key={l.id}
            value={l.id}
          >{l.name}</option>)}</select>
    </label>
    <div className="mb-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_12rem_auto]">
      <label className="block min-w-0 space-y-1">
        <span className="text-xs font-semibold">Cari nama atau SKU</span>
        <input className={field} value={productQuery} onChange={e=>setProductQuery(e.target.value)} placeholder="Cari nama atau SKU"/>
      </label>
      <label className="block space-y-1">
        <span className="text-xs font-semibold">Status produk</span>
        <select className={field} value={productStatusFilter} onChange={e=>setProductStatusFilter(e.target.value as "all"|"active"|"inactive")}>
          <option value="all">Semua status</option>
          <option value="active">Aktif</option>
          <option value="inactive">Nonaktif</option>
        </select>
      </label>
      {productFiltersActive&&<button type="button" onClick={resetProductFilters} className="min-h-11 self-end rounded-xl border border-[#102b5c] px-3 text-sm font-semibold text-[#102b5c] hover:bg-slate-50">Reset filter</button>}
    </div>
    <div
      className="space-y-2"
    >{filteredProducts.length===0?(products.length>0||productFiltersActive?<EmptyState title="Produk tidak ditemukan" description="Tidak ada produk yang sesuai dengan pencarian atau status yang dipilih." action={productFiltersActive?<button type="button" onClick={resetProductFilters} className="min-h-11 rounded-xl border border-[#102b5c] px-4 text-sm font-semibold text-[#102b5c]">Reset filter</button>:undefined}/>:null):filteredProducts.map(p=>
        <div
          key={p.id}
          className="rounded-lg border-b pb-2 text-sm"
        >
          <div
            className="flex items-center justify-between gap-2"
          >
            <div>
              <b>{p.name}</b>{p.is_active===false&&<span
                className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600"
              >Nonaktif — tidak muncul di Kasir</span>}<p className="text-xs text-slate-500">{p.sku} · {p.base_unit} · Stok {p.stock_qty??"-"}</p>{(p.oem_code||p.compatible_models)&&<p
                className="mt-1 text-xs text-slate-500"
              >{p.oem_code&&<span>OEM: {p.oem_code}</span>}{p.oem_code&&p.compatible_models?" · ":""}{p.compatible_models&&<span>Cocok: {p.compatible_models}</span>}</p>}<span className={"mt-1 inline-flex rounded-full px-2.5 py-1 text-xs font-semibold "+stockBadge(p.stock_qty).className}>{stockBadge(p.stock_qty).label}</span>
          <p
            className="mt-1 text-xs tabular-nums text-slate-600"
          >{role === "OWNER" && <>Modal {money(p.cost_price)} · </>}Ecer {money(p.retail_price)} · Grosir {money(p.wholesale_price)}</p>
        </div>
      <div className="flex flex-wrap items-center gap-2">
        {p.is_active!==false&&<button type="button" disabled={readOnly} onClick={()=>{setInProd(p.id);setInLoc(from);setTab("inbound");}} className="min-h-9 rounded-lg border border-emerald-300 px-3 text-xs font-semibold text-emerald-700">+ Stok</button>}
        <button type="button" onClick={()=>edit(p)} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold">Edit</button>
        <details className="relative"><summary aria-label={`Aksi lainnya untuk ${p.name}`} className="flex min-h-9 min-w-9 cursor-pointer list-none items-center justify-center rounded-lg border border-slate-300 text-lg font-bold text-slate-700">⋯</summary><div role="menu" className="absolute right-0 top-full z-20 mt-1 w-48 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
          <button type="button" onClick={()=>{setTraceProduct(p);setTraceLocation("");setTraceFrom("");setTraceTo("");}} className="min-h-10 w-full rounded-lg px-3 text-left text-xs font-semibold text-[#102b5c] hover:bg-slate-50">Lacak</button>
          {role==="OWNER"&&<button type="button" disabled={readOnly} onClick={()=>setCostProduct(p)} className="min-h-10 w-full rounded-lg px-3 text-left text-xs font-semibold text-[#102b5c] hover:bg-slate-50">Koreksi HPP</button>}
          {p.is_active===false?<button type="button" disabled={readOnly} onClick={()=>onActivate(p.id)} className="min-h-10 w-full rounded-lg px-3 text-left text-xs font-semibold text-emerald-700 hover:bg-slate-50">Aktifkan</button>:<button type="button" disabled={readOnly} onClick={()=>setDeactivateId(deactivateId===p.id?null:p.id)} className="min-h-10 w-full rounded-lg px-3 text-left text-xs font-semibold text-rose-700 hover:bg-rose-50">Nonaktifkan</button>}
        </div></details>
      </div>
      </div>{deactivateId===p.id&&<div
        className="mt-2 rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-800"
      >Nonaktifkan produk ini?<div
        className="mt-2 flex gap-2"
      >
          <button
            type="button"
            onClick={()=>onDeactivate(p.id)}
            className="rounded bg-red-700 px-3 py-1.5 font-semibold text-white"
          >Ya, nonaktifkan</button>
          <button
            type="button"
            onClick={()=>setDeactivateId(null)}
            className="rounded border bg-white px-3 py-1.5"
          >Batal</button>
        </div>
        </div>}</div>)}</div>
    </div>;
}
