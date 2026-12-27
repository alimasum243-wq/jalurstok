import { Camera } from "lucide-react";
import type { Dispatch, FormEvent, SetStateAction } from "react";
import { fieldClass as field, Modal } from "../ui";
import type { WarehouseLocation as Loc } from "./types";

export type ProductFormValues = {
  sku: string;
  barcode: string;
  name: string;
  brand: string;
  oem_code: string;
  compatible_models: string;
  base_unit: string;
  purchase_unit: string;
  conversion_rate: string;
  cost_price: string;
  retail_price: string;
  wholesale_price: string;
  wholesale_min_qty: string;
  min_stock: string;
  reorder_qty: string;
  is_active: string;
};

type Props = {
  productFormOpen: boolean;
  setProductFormOpen: Dispatch<SetStateAction<boolean>>;
  editing: string | null;
  setEditing: Dispatch<SetStateAction<string | null>>;
  saveProduct: (event: FormEvent) => void;
  form: ProductFormValues;
  setForm: Dispatch<SetStateAction<ProductFormValues>>;
  setScannerPurpose: Dispatch<SetStateAction<"barcode" | "inbound" | "transfer">>;
  setScannerOpen: Dispatch<SetStateAction<boolean>>;
  advancedOptionsOpen: boolean;
  setAdvancedOptionsOpen: Dispatch<SetStateAction<boolean>>;
  initialStock: string;
  setInitialStock: Dispatch<SetStateAction<string>>;
  initialStockLocation: string;
  setInitialStockLocation: Dispatch<SetStateAction<string>>;
  from: string;
  locs: Loc[];
  error: string;
  setError: Dispatch<SetStateAction<string>>;
  emptyForm: () => ProductFormValues;
  role: string;
  readOnly: boolean;
  productBusy: boolean;
};

export default function ProductFormModal({
  productFormOpen, setProductFormOpen, editing, setEditing, saveProduct, form, setForm,
  setScannerPurpose, setScannerOpen, advancedOptionsOpen, setAdvancedOptionsOpen,
  initialStock, setInitialStock, initialStockLocation, setInitialStockLocation,
  from, locs, error, setError, emptyForm, role, readOnly, productBusy
}: Props) {
  return productFormOpen&&<Modal
            open={productFormOpen}
            onClose={()=>setProductFormOpen(false)}
            title={editing?"Edit Produk":"Tambah Produk"}
            className="max-w-2xl"
          >
              <form
                onSubmit={saveProduct}
                className="space-y-3"
              >
                {(["sku","barcode","name","brand","base_unit",...(role === "OWNER" || !editing ? ["cost_price" as const] : []),"retail_price","is_active"] as const).map(k=>
                  <label
                    key={k}
                    className="block space-y-1"
                  >
                    <span
                      className="text-xs font-semibold text-slate-700"
                    >{{sku:"SKU",barcode:"Barcode",name:"Nama Produk",brand:"Merek",base_unit:"Satuan Dasar",cost_price:"Harga Modal",retail_price:"Harga Ecer",is_active:"Status Produk"}[k]}</span>{k==="is_active"?<select
                      className={field}
                      value={form[k]}
                      onChange={e=>setForm({...form,[k]:e.target.value})}
                    >
                        <option
                          value="true"
                        >Aktif</option>
                        <option
                          value="false"
                        >Nonaktif</option>
                      </select>:k==="barcode"?<div
                        className="flex gap-2"
                      >
                      <input
                        className={field+" min-w-0 flex-1"}
                        value={form[k]}
                        onChange={e=>setForm({...form,[k]:e.target.value})}/
                      >
                        <button
                          type="button"
                          onClick={()=>{setScannerPurpose("barcode");setScannerOpen(true);}}
                          aria-label="Pindai barcode dengan kamera"
                          className="grid min-h-11 min-w-11 place-items-center rounded-xl border border-[#102b5c] text-[#102b5c]"
                        >
                          <Camera
                            size={19}/
                          >
                            </button>
                        </div>:<input
                          className={field}
                          readOnly={k==="cost_price"&&Boolean(editing)}
                          required={["sku","name","base_unit","cost_price","retail_price"].includes(k)}
                          type={["cost_price","retail_price"].includes(k)?"number":"text"}
                          min={["cost_price","retail_price"].includes(k)?"0":undefined}
                          inputMode={["cost_price","retail_price"].includes(k)?"decimal":undefined}
                          placeholder={["cost_price","retail_price"].includes(k)?"0":undefined}
                          value={form[k]}
                          onChange={e=>setForm({...form,[k]:e.target.value})}/
                        >}</label>)}<div className="grid gap-3 sm:grid-cols-2">
                  <label
                    className="block space-y-1"
                  >
                    <span
                      className="text-xs font-semibold text-slate-700"
                    >Kode OEM / Persamaan</span>
                    <input
                      className={field}
                      maxLength={120}
                      value={form.oem_code}
                      onChange={e=>setForm({...form,oem_code:e.target.value})}
                      placeholder="Opsional"/
                    >
                    </label>
                  <label
                    className="block space-y-1"
                  >
                    <span
                      className="text-xs font-semibold text-slate-700"
                    >Cocok untuk Model/Tipe</span>
                    <input
                      className={field}
                      maxLength={500}
                      value={form.compatible_models}
                      onChange={e=>setForm({...form,compatible_models:e.target.value})}
                      placeholder="Contoh: Rinnai RI-522C, Miyako"/
                    >
                    </label>
                </div>{editing&&<p
                  className="text-xs leading-5 text-slate-500"
                >HPP berubah otomatis melalui Pembelian atau Stok Masuk.</p>}
              {!editing&&<section
                className="grid gap-3 rounded-xl border border-blue-200 bg-blue-50 p-3 sm:grid-cols-2"
              >
                  <label
                    className="block space-y-1"
                  >
                    <span
                      className="text-xs font-semibold text-slate-700"
                    >Stok Awal (opsional, default 0)</span>
                    <input
                      className={field}
                      type="number"
                      min="0"
                      step="1"
                      inputMode="numeric"
                      value={initialStock}
                      onChange={e=>setInitialStock(e.target.value)}/
                    >
                    </label>
                  <label
                    className="block space-y-1"
                  >
                    <span
                      className="text-xs font-semibold text-slate-700"
                    >Lokasi Stok Awal</span>
                    <select
                      className={field}
                      value={initialStockLocation||from}
                      onChange={e=>setInitialStockLocation(e.target.value)}
                    >{locs.filter(location=>!location.is_locked).map(location=>
                        <option
                          key={location.id}
                          value={location.id}
                        >{location.name}</option>)}</select>
                  </label>
                <p
                  className="text-xs leading-5 text-blue-900 sm:col-span-2"
                >Stok awal dicatat melalui proses Stok Masuk resmi dan masuk ke kartu mutasi.</p>
              </section>}
          {error&&<p
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
          >{error}</p>}
          <section
            className="rounded-xl border border-slate-200"
          >
            <button
              type="button"
              aria-expanded={advancedOptionsOpen}
              onClick={()=>setAdvancedOptionsOpen(value=>!value)}
              className="flex min-h-12 w-full items-center justify-between gap-2 px-3 text-left text-sm font-semibold text-[#102b5c]"
            >
              <span>Opsi Grosir & Satuan Beli (Opsional) · Restock</span>
              <span
                aria-hidden="true"
                className="text-lg"
              >{advancedOptionsOpen?"−":"+"}</span>
            </button>
          {advancedOptionsOpen&&<div
            className="grid gap-3 border-t border-slate-100 p-3"
          >
              {(["purchase_unit","conversion_rate","wholesale_price","wholesale_min_qty","min_stock","reorder_qty"] as const).map(k=>
                <label
                  key={k}
                  className="block space-y-1"
                >
                  <span
                    className="text-xs font-semibold text-slate-700"
                  >{{purchase_unit:"Satuan Pembelian",conversion_rate:"Isi per Satuan Beli",wholesale_price:"Harga Grosir (opsional)",wholesale_min_qty:"Minimal Qty Grosir",min_stock:"Stok Minimum",reorder_qty:"Jumlah Pesan Ulang"}[k]}</span>
                  <input
                    className={field}
                    type={["conversion_rate","wholesale_price","wholesale_min_qty","min_stock","reorder_qty"].includes(k)?"number":"text"}
                    min={["conversion_rate","wholesale_min_qty","reorder_qty"].includes(k)?"1":k==="wholesale_price"||k==="min_stock"?"0":undefined}
                    placeholder={k==="conversion_rate"?"1":k==="wholesale_price"||k==="wholesale_min_qty"?"Opsional":undefined}
                    value={form[k]}
                    onChange={e=>setForm({...form,[k]:e.target.value})}/
                  >
                  </label>)}
            </div>}
      </section>
      <div
        className="flex gap-2"
      >
        <button
          disabled={readOnly||productBusy}
          className="min-h-11 rounded-xl bg-[#102b5c] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#183c78]"
        >{productBusy?"Menyimpan...":"Simpan"}</button>{editing&&<button
          type="button"
          onClick={()=>{setEditing(null);
                setForm(emptyForm());
                setAdvancedOptionsOpen(false);
                setProductFormOpen(false);
                setError("");
              }}
          className="rounded-lg border px-4 py-2 text-sm"
        >Batal</button>}</div>
      </form>
      </Modal>;
}
