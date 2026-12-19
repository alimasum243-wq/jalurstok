import {useMemo,useState,type FormEvent} from "react";
import {Camera,Plus,Trash2} from "lucide-react";
import {apiFetch} from "../lib/api";
import type {Product} from "./PosView";
import BarcodeScanner from "./BarcodeScanner";
type Location={id:string;name:string};
type Balance={product_id:string;location_id:string;quantity:number};
type Api<T>={data?:T;message?:string};
type CountItem={product_id:string;counted_qty:string};
const field="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm";
const money=(value:number)=>"Rp"+Number(value||0).toLocaleString("id-ID",{maximumFractionDigits:2});
export default function BulkOpnameView({locations,products,balances,locationId,onLocationChange,readOnly,onSaved}:{locations:Location[];products:Product[];balances:Balance[];locationId:string;onLocationChange:(id:string)=>void;readOnly:boolean;onSaved:()=>void}){
 const [items,setItems]=useState<CountItem[]>([]),[notes,setNotes]=useState(""),[scannerOpen,setScannerOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[summary,setSummary]=useState<{item_count:number;discrepancy_count:number;total_value_diff:number;items:Array<{product_id:string;system_qty:number;counted_qty:number;difference_qty:number;value_difference:number}>}|null>(null);
 const productMap=useMemo(()=>new Map(products.map(p=>[p.id,p])),[products]);
 const stockMap=useMemo(()=>new Map(balances.filter(x=>x.location_id===locationId).map(x=>[x.product_id,Number(x.quantity)])),[balances,locationId]);
 function addProduct(product:Product){setItems(current=>{if(current.some(x=>x.product_id===product.id))return current;if(current.length>=200){setError("Opname massal maksimal 200 produk per transaksi.");return current;}setError("");return [...current,{product_id:product.id,counted_qty:String(stockMap.get(product.id)??0)}];});}
 function scan(value:string){const code=value.trim().toLocaleLowerCase("id-ID");const found=products.filter(p=>p.is_active!==false&&(p.sku.trim().toLocaleLowerCase("id-ID")===code||((p as Product&{barcode?:string|null}).barcode??"").trim().toLocaleLowerCase("id-ID")===code));if(found.length!==1){setError(found.length?"Barcode cocok dengan lebih dari satu produk.":"Barcode belum terdaftar.");return;}addProduct(found[0]);}
 async function submit(e:FormEvent){e.preventDefault();if(readOnly||busy||!locationId||!items.length)return;setBusy(true);setError("");setSummary(null);try{
  const payload=items.map(x=>({product_id:x.product_id,counted_qty:Number(x.counted_qty)}));
  if(payload.some(x=>!Number.isInteger(x.counted_qty)||x.counted_qty<0||x.counted_qty>2147483647))throw new Error("Jumlah fisik harus bilangan bulat 0 atau lebih.");
  const r=await apiFetch<Api<typeof summary>>("/api/inventory/opname/bulk",{method:"POST",body:JSON.stringify({location_id:locationId,items:payload,notes})});
  if(!r.ok||!r.data.data)throw new Error(r.data.message||"Opname massal gagal.");
  setSummary(r.data.data);setItems([]);setNotes("");onSaved();
 }catch(e){setError(e instanceof Error?e.message:"Gagal menyimpan opname massal.");}finally{setBusy(false);}}
 return <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
  <BarcodeScanner open={scannerOpen} onClose={()=>setScannerOpen(false)} onDetected={scan}/>
  <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-bold text-slate-900">Opname Massal</h2><p className="text-xs text-slate-500">Hitung beberapa produk lalu simpan dalam satu transaksi.</p></div><button type="button" onClick={()=>setScannerOpen(true)} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#102b5c] px-3 text-sm font-semibold text-[#102b5c]"><Camera size={17}/> Scan Kamera HP</button></div>
  <label className="block space-y-1 text-sm font-semibold">Lokasi<select className={field} value={locationId} onChange={e=>{onLocationChange(e.target.value);setItems([]);}}>{locations.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
  <div className="flex flex-wrap items-center gap-2"><select aria-label="Tambah produk" className={field+" min-w-0 flex-1"} value="" onChange={e=>{const p=productMap.get(e.target.value);if(p)addProduct(p);}}><option value="">Pilih produk untuk dihitung…</option>{products.filter(p=>p.is_active!==false&&!items.some(x=>x.product_id===p.id)).map(p=><option key={p.id} value={p.id}>{p.name} · {p.sku}</option>)}</select><span className="text-xs text-slate-500">{items.length}/200 produk</span></div>
  <form onSubmit={submit} className="space-y-3"><div className="space-y-2">{items.map(item=>{const product=productMap.get(item.product_id);const system=stockMap.get(item.product_id)??0;const diff=(Number(item.counted_qty)||0)-system;return <article key={item.product_id} className="grid grid-cols-[minmax(0,1fr)_100px_36px] items-center gap-2 rounded-xl border border-slate-200 p-3"><div className="min-w-0"><p className="truncate text-sm font-semibold text-slate-900">{product?.name??"Produk"}</p><p className="text-xs text-slate-500">{product?.sku} · Sistem {system} {product?.base_unit}</p><p className={"text-xs font-semibold "+(diff===0?"text-emerald-700":diff>0?"text-blue-700":"text-rose-700")}>Selisih {diff>0?"+":""}{diff}</p></div><label className="text-xs text-slate-500">Fisik<input aria-label={"Jumlah fisik "+(product?.name??"produk")} className={field+" mt-1 px-2"} type="number" min="0" step="1" value={item.counted_qty} onChange={e=>setItems(current=>current.map(x=>x.product_id===item.product_id?{...x,counted_qty:e.target.value}:x))}/></label><button type="button" aria-label={"Hapus "+(product?.name??"produk")} onClick={()=>setItems(current=>current.filter(x=>x.product_id!==item.product_id))} className="grid min-h-9 place-items-center rounded-lg text-rose-700"><Trash2 size={17}/></button></article>;})}</div>
  <label className="block space-y-1 text-sm font-semibold">Catatan opname<textarea className={field+" min-h-20 py-2"} maxLength={2000} value={notes} onChange={e=>setNotes(e.target.value)}/></label>
  <button disabled={busy||readOnly||!items.length||items.length>200} className="min-h-12 w-full rounded-xl bg-[#102b5c] px-4 text-sm font-bold text-white disabled:opacity-50">{busy?"Menyimpan satu transaksi...":"Simpan Opname Massal ("+items.length+" produk)"}</button></form>
  {error&&<p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
  {summary&&<div role="status" className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4"><h3 className="font-bold text-emerald-950">Opname berhasil disimpan</h3><div className="grid grid-cols-3 gap-2 text-sm"><p>{summary.item_count} produk</p><p>{summary.discrepancy_count} selisih</p><p className="font-bold">{money(summary.total_value_diff)}</p></div><div className="space-y-1">{summary.items.filter(x=>x.difference_qty!==0).map(x=><p key={x.product_id} className="text-xs text-emerald-900">{productMap.get(x.product_id)?.name??"Produk"}: {x.difference_qty>0?"+":""}{x.difference_qty} · {money(x.value_difference)}</p>)}</div></div>}
 </section>;
}
