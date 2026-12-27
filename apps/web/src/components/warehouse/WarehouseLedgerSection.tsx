import { EmptyState, fieldClass as field } from "../ui";
import { labelMovement } from "../../lib/labels";
import { exportCsv } from "../../lib/csv";
import type { Product } from "../PosView";
import type { WarehouseLocation, WarehouseLedger } from "./types";

interface WarehouseLedgerSectionProps {
  ledgers: WarehouseLedger[];
  locs: WarehouseLocation[];
  products: Product[];
  filterLoc: string;
  filterProduct: string;
  onFilterLocChange: (value: string) => void;
  onFilterProductChange: (value: string) => void;
  onResetFilters: () => void;
}

export default function WarehouseLedgerSection({ledgers,locs,products,filterLoc,filterProduct,onFilterLocChange,onFilterProductChange,onResetFilters}:WarehouseLedgerSectionProps) {
  return <section
      className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"
    >
    <div
      className="flex flex-wrap items-center justify-between gap-2"
    >
      <h2
        className="font-bold"
      >Kartu Mutasi Stok</h2>
      <button
        type="button"
        onClick={()=>exportCsv("jalurstok-kartu-mutasi",["Waktu","Jenis Mutasi","SKU","Produk","Lokasi","Perubahan","Saldo","Catatan","Pengguna"],ledgers.map(l=>[new Date(l.created_at).toLocaleString("id-ID"),labelMovement(l.reference_type),l.product?.sku??"",l.product?.name??"",l.location?.name??"",l.qty_change,l.balance_after,l.notes??"",l.actor?.name??""]))}
        className="min-h-11 rounded-xl border border-[#102b5c] px-3 text-xs font-semibold text-[#102b5c]"
      >Ekspor CSV</button>
    </div>
    <div
      className="grid gap-2 sm:grid-cols-2"
    >
      <label
        className="block space-y-1"
      >
        <span
          className="text-xs font-semibold"
        >Filter Lokasi</span>
        <select
          className={field}
          value={filterLoc}
          onChange={e=>onFilterLocChange(e.target.value)}
        >
          <option
            value=""
          >Semua lokasi</option>{locs.map(l=>
            <option
              key={l.id}
              value={l.id}
            >{l.name}</option>)}</select>
      </label>
    <label
      className="block space-y-1"
    >
      <span
        className="text-xs font-semibold"
      >Filter Produk</span>
      <select
        className={field}
        value={filterProduct}
        onChange={e=>onFilterProductChange(e.target.value)}
      >
        <option
          value=""
        >Semua produk</option>{products.map(p=>
          <option
            key={p.id}
            value={p.id}
          >{p.name}</option>)}</select>
    </label>
    </div>
    {(filterLoc||filterProduct)&&<div className="flex justify-end"><button type="button" onClick={onResetFilters} className="min-h-11 rounded-xl border border-[#102b5c] px-3 text-sm font-semibold text-[#102b5c]">Reset filter</button></div>}
    {ledgers.length===0&&(filterLoc||filterProduct)&&<EmptyState title="Tidak ada mutasi untuk filter ini" description="Coba ubah lokasi atau produk yang dipilih." action={<button type="button" onClick={onResetFilters} className="min-h-11 rounded-xl border border-[#102b5c] px-4 text-sm font-semibold text-[#102b5c]">Reset filter</button>}/>}
    <div
      className="hidden overflow-x-auto sm:block"
    >
      <table
        className="w-full text-left text-xs"
      >
        <thead>
          <tr
            className="border-b text-slate-500"
          >
            <th
              className="p-2"
            >Waktu</th>
            <th
              className="p-2"
            >Jenis Mutasi</th>
            <th
              className="p-2"
            >Produk</th>
            <th
              className="p-2"
            >Lokasi</th>
            <th
              className="p-2"
            >Perubahan</th>
            <th
              className="p-2"
            >Saldo</th>
            <th
              className="p-2"
            >Catatan</th>
            <th
              className="p-2"
            >Pengguna</th>
          </tr>
      </thead>
    <tbody>{ledgers.map(l=>
        <tr
          key={l.id}
          className="border-b"
        >
          <td
            className="p-2"
          >{new Date(l.created_at).toLocaleString("id-ID")}</td>
          <td
            className="p-2"
          >
            <span
              className="rounded-full bg-slate-100 px-2 py-1"
            >{labelMovement(l.reference_type)}</span>
          </td>
        <td
          className="p-2"
        >{l.product?.name} ({l.product?.sku})</td>
        <td
          className="p-2"
        >{l.location?.name}</td>
        <td
          className="p-2"
        >{l.qty_change>0?"+":""}{l.qty_change}</td>
        <td
          className="p-2"
        >{l.balance_after}</td>
        <td
          className="p-2"
        >{l.notes??"-"}</td>
        <td
          className="p-2"
        >{l.actor?.name??"-"}</td>
      </tr>)}</tbody>
    </table>
    </div>
    <div
      className="space-y-2 sm:hidden"
    >{ledgers.map(l=>
        <article
          key={l.id}
          className="rounded-xl border p-3 text-sm"
        >
          <div
            className="flex items-start justify-between gap-2"
          >
            <div>
              <b>{l.product?.name??"Produk"}</b>
              <p
                className="text-xs text-slate-500"
              >{l.product?.sku??"-"} · {l.location?.name??"Lokasi"}</p>
            </div>
          <span
            className={"rounded-full px-2 py-1 text-xs "+(l.qty_change>0?"bg-emerald-100 text-emerald-800":"bg-rose-100 text-rose-800")}
          >{labelMovement(l.reference_type)}</span>
        </div>
      <div
        className="mt-2 grid grid-cols-2 gap-2 text-xs"
      >
        <p>Perubahan: <b>{l.qty_change>0?"+":""}{l.qty_change}</b>
        </p>
      <p>Saldo: <b>{l.balance_after}</b>
      </p>
      <p>Waktu: {new Date(l.created_at).toLocaleString("id-ID")}</p>
      <p>Pengguna: {l.actor?.name??"-"}</p>
      </div>{l.notes&&<p
        className="mt-2 rounded-lg bg-slate-50 p-2 text-xs text-slate-600"
      >Catatan: {l.notes}</p>}</article>)}</div>
    </section>;
}
