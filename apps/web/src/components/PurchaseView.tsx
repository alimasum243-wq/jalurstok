import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { apiFetch } from "../lib/api";
import { Button, Field, Input, Modal, Select, Textarea, useToast } from "./ui";
import { Camera } from "lucide-react";
import BarcodeScanner from "./BarcodeScanner";
import ProductQuickSearch from "./ProductQuickSearch";
import { downloadPurchasePdf, generatePurchaseOrderPdf, generateGoodsReceiptPdf, sharePurchaseOrderPdf } from "../lib/purchase-pdf";

type Product = { id:string; name:string; sku:string; base_unit:string; purchase_unit?:string|null; conversion_rate?:number; is_active?:boolean };
type Location = { id:string; name:string; is_locked:boolean };
type Supplier = { id:string; name:string; phone:string|null; is_active:boolean };
type PurchaseItem = { product_id:string; qty_input:string; use_purchase_unit:boolean; unit_cost:string };
type Purchase = { id:string; supplier_invoice:string|null; total_cost:number; shipping_cost?:number; shipping_cost_locked_at?:string|null; created_at:string; status:string; expected_date:string|null; received_at:string|null; supplier?:{name:string}|null; location?:{name:string}|null; items:Array<{id:string;product_id:string;qty_base:number;qty_received_base:number;unit_cost_base:number|null;product?:{name:string;sku:string}|null}> };
type Api<T> = { data?:T; message?:string };
const money=(value:number)=>"Rp"+value.toLocaleString("id-ID",{maximumFractionDigits:2});

export default function PurchaseView({open,onClose,onSaved,prefill,prefillItems,planId="STARTER",isTrial=false,businessName="",businessLogoUrl=null}:{open:boolean;onClose:()=>void;onSaved:()=>void;prefill?:{product_id:string;qty:number}|null;prefillItems?:Array<{product_id:string;qty:number}>|null;planId?:string;isTrial?:boolean;businessName?:string;businessLogoUrl?:string|null}){
 const {toast}=useToast();
 const [locations,setLocations]=useState<Location[]>([]);
 const [products,setProducts]=useState<Product[]>([]);
 const [suppliers,setSuppliers]=useState<Supplier[]>([]);
 const [history,setHistory]=useState<Purchase[]>([]);
 const [locationId,setLocationId]=useState("");
 const [supplierId,setSupplierId]=useState("");
 const [invoice,setInvoice]=useState("");
 const [notes,setNotes]=useState("");
 const [shippingCost,setShippingCost]=useState("0");
 const shippingEnabled=planId==="SALES_PRO"||planId==="WHOLESALE";
 const [items,setItems]=useState<PurchaseItem[]>([{product_id:"",qty_input:"1",use_purchase_unit:false,unit_cost:""}]);
 const [newSupplier,setNewSupplier]=useState("");
 const [supplierPhone,setSupplierPhone]=useState("");
 const [showSupplier,setShowSupplier]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const [success,setSuccess]=useState("");
 const notifySuccess=(message:string)=>{setSuccess(message);toast({title:"Berhasil",message,variant:"success"});};
 const [scannerOpen,setScannerOpen]=useState(false);
 const [mode,setMode]=useState<"direct"|"po">("direct");
 const [expectedDate,setExpectedDate]=useState("");
 const [receivingPurchaseId,setReceivingPurchaseId]=useState<string|null>(null);
 const [receiveAmounts,setReceiveAmounts]=useState<Record<string,string>>({});
 const [receiveShippingCost,setReceiveShippingCost]=useState("");
 const [pdfBusyId,setPdfBusyId]=useState<string|null>(null);
 async function exportPurchasePdf(row:Purchase,kind:"po"|"grn"|"share"){setPdfBusyId(row.id);try{const data={purchase:row,businessName,businessLogoUrl,isTrial};if(kind==="grn"){const file=await generateGoodsReceiptPdf(data);downloadPurchasePdf(file);}else if(kind==="share"){await sharePurchaseOrderPdf(data);}else{const file=await generatePurchaseOrderPdf(data);downloadPurchasePdf(file);}}catch(e){toast({title:"PDF gagal dibuat",message:e instanceof Error?e.message:"Terjadi kesalahan saat membuat PDF.",variant:"error"});}finally{setPdfBusyId(null);}}
 const purchaseKey=useRef(crypto.randomUUID());
 const receiveKeys=useRef(new Map<string,string>());

 function handlePurchaseScan(value:string){const code=value.trim().toLocaleLowerCase("id-ID");const matches=products.filter(product=>product.is_active!==false&&(product.sku.trim().toLocaleLowerCase("id-ID")===code||((product as Product&{barcode?:string|null}).barcode??"").trim().toLocaleLowerCase("id-ID")===code));if(matches.length!==1){setError(matches.length?"Barcode cocok dengan lebih dari satu produk. Periksa SKU/barcode.":"Barcode "+value+" belum terdaftar pada produk aktif.");return;}const product=matches[0];const emptyIndex=items.findIndex(item=>!item.product_id);const target=emptyIndex>=0?emptyIndex:items.length; if(emptyIndex<0)setItems(current=>[...current,{product_id:product.id,qty_input:"1",use_purchase_unit:false,unit_cost:""}]);else update(target,{product_id:product.id,use_purchase_unit:false});setError("");notifySuccess("Produk ditemukan: "+product.name);}
 async function load(){
  const [l,p,s,h]=await Promise.all([
   apiFetch<Api<Location[]>>("/api/locations"),
   apiFetch<Api<Product[]>>("/api/products"),
   apiFetch<Api<Supplier[]>>("/api/purchases/suppliers"),
   apiFetch<Api<Purchase[]>>("/api/purchases")
  ]);
  if(!l.ok||!p.ok||!s.ok||!h.ok)throw new Error(l.data.message||p.data.message||s.data.message||h.data.message||"Gagal memuat data pembelian.");
  const activeLocations=(l.data.data??[]).filter(x=>!x.is_locked);
  setLocations(activeLocations);setProducts((p.data.data??[]).filter(x=>x.is_active!==false));
  setSuppliers(s.data.data??[]);setHistory(h.data.data??[]);
  setLocationId(current=>current||activeLocations[0]?.id||"");
 }
 useEffect(()=>{if(open){setError("");void load().catch(e=>setError(e instanceof Error?e.message:"Gagal memuat pembelian."));}},[open]);
 useEffect(()=>{if(!open)return;if(prefillItems?.length){setMode("po");setItems(prefillItems.filter(item=>item.product_id&&Number.isFinite(item.qty)&&item.qty>0).map(item=>({product_id:item.product_id,qty_input:String(item.qty),use_purchase_unit:false,unit_cost:""})));}else if(prefill){setMode("po");setItems([{product_id:prefill.product_id,qty_input:String(prefill.qty),use_purchase_unit:false,unit_cost:""}]);}},[open,prefill?.product_id,prefill?.qty,prefillItems]);
 const landedPreview=useMemo(()=>{
  const lines=items.map(item=>{const product=products.find(p=>p.id===item.product_id);const factor=item.use_purchase_unit?Number(product?.conversion_rate??1):1;const qtyBase=Math.max(0,Number(item.qty_input)||0)*factor;const lineSubtotal=item.unit_cost.trim()?qtyBase*(Number(item.unit_cost)/factor):0;return {qtyBase,lineSubtotal,hasCost:item.unit_cost.trim()!==""};});
  const subtotal=lines.reduce((sum,line)=>sum+line.lineSubtotal,0);const freight=shippingEnabled?Math.max(0,Number(shippingCost)||0):0;const totalQty=lines.reduce((sum,line)=>sum+line.qtyBase,0);const knownQty=lines.filter(line=>line.hasCost).reduce((sum,line)=>sum+line.qtyBase,0);const freightForKnown=knownQty>0?(subtotal>0?freight:freight*knownQty/Math.max(totalQty,1)):0;
  return {subtotal,freight,total:subtotal+freight,perUnit:knownQty>0?(subtotal+freightForKnown)/knownQty:null};
 },[items,products,shippingCost,shippingEnabled]);
 const estimated=landedPreview.subtotal;
 function update(index:number,patch:Partial<PurchaseItem>){setItems(current=>current.map((item,i)=>i===index?{...item,...patch}:item));}
 async function addSupplier(){
  if(!newSupplier.trim())return;
  setBusy(true);setError("");
  try{const r=await apiFetch<Api<Supplier>>("/api/purchases/suppliers",{method:"POST",body:JSON.stringify({name:newSupplier,phone:supplierPhone||null})});if(!r.ok)throw new Error(r.data.message||"Gagal menambah pemasok.");await load();setSupplierId(r.data.data?.id??"");setNewSupplier("");setSupplierPhone("");setShowSupplier(false);notifySuccess("Pemasok berhasil ditambahkan.");}
  catch(e){setError(e instanceof Error?e.message:"Gagal menambah pemasok.");}finally{setBusy(false);}
 }
 async function submit(event:FormEvent){
  event.preventDefault();if(busy)return;
  if(!locationId||items.some(x=>!x.product_id||!Number.isInteger(Number(x.qty_input))||Number(x.qty_input)<1)){setError("Lengkapi lokasi, produk, dan jumlah barang.");return;}
  setBusy(true);setError("");setSuccess("");
  try{
   const payload={location_id:locationId,supplier_id:supplierId||null,supplier_invoice:invoice||null,notes:notes||null,shipping_cost:shippingEnabled?Math.max(0,Number(shippingCost)||0):0,items:items.map(x=>({product_id:x.product_id,qty_input:Number(x.qty_input),use_purchase_unit:x.use_purchase_unit,unit_cost:x.unit_cost.trim()?Number(x.unit_cost):null}))};
   const r=await apiFetch<Api<{purchase_id:string}>>(mode==="po"?"/api/purchases/orders":"/api/purchases",{method:"POST",headers:{"Idempotency-Key":purchaseKey.current},body:JSON.stringify(mode==="po"?{...payload,status:"ORDERED",expected_date:expectedDate||null}:payload)});
   if(!r.ok)throw new Error(r.data.message||"Pembelian gagal disimpan.");
   notifySuccess(mode==="po"?"Pesanan pembelian dibuat. Stok dan HPP belum berubah.":"Pembelian berhasil dicatat dan stok diperbarui.");
   setItems([{product_id:"",qty_input:"1",use_purchase_unit:false,unit_cost:""}]);setInvoice("");setNotes("");setExpectedDate("");setShippingCost("0");purchaseKey.current=crypto.randomUUID();
   await load();onSaved();
  }catch(e){setError(e instanceof Error?e.message:"Pembelian gagal diproses.");}finally{setBusy(false);}
 }
 async function receivePurchase(row:Purchase){
  setBusy(true);setError("");setSuccess("");
  try{
   const receiveItems=row.items.map(item=>({product_id:item.product_id,qty_receive_base:Number(receiveAmounts[item.id]??(item.qty_base-item.qty_received_base))})).filter(item=>item.qty_receive_base>0);
   if(!receiveItems.length)throw new Error("Masukkan jumlah barang yang diterima.");
   const receiveBody:Record<string,unknown>={items:receiveItems,notes:"Penerimaan barang dari PO"};
   if(shippingEnabled&&!row.shipping_cost_locked_at&&receiveShippingCost.trim()!==""){const parsedShip=Number(receiveShippingCost);if(!Number.isFinite(parsedShip)||parsedShip<0)throw new Error("Ongkos kirim aktual tidak valid.");receiveBody.shipping_cost=parsedShip;}
   const receiveKey=receiveKeys.current.get(row.id)??crypto.randomUUID();receiveKeys.current.set(row.id,receiveKey);const r=await apiFetch<Api<unknown>>("/api/purchases/"+row.id+"/receive",{method:"POST",headers:{"Idempotency-Key":receiveKey},body:JSON.stringify(receiveBody)});
   if(!r.ok)throw new Error(r.data.message||"Penerimaan barang gagal.");
   notifySuccess("Penerimaan barang berhasil dicatat.");receiveKeys.current.delete(row.id);setReceivingPurchaseId(null);setReceiveAmounts({});setReceiveShippingCost("");await load();onSaved();
  }catch(e){setError(e instanceof Error?e.message:"Penerimaan barang gagal.");}finally{setBusy(false);}
 }
 async function cancelPurchase(id:string){
  setBusy(true);setError("");setSuccess("");
  try{const r=await apiFetch<Api<unknown>>("/api/purchases/"+id+"/cancel",{method:"PATCH"});if(!r.ok)throw new Error(r.data.message||"Pesanan gagal dibatalkan.");notifySuccess("Pesanan berhasil dibatalkan.");await load();onSaved();}
  catch(e){setError(e instanceof Error?e.message:"Pesanan gagal dibatalkan.");}finally{setBusy(false);}
 }
 return <><BarcodeScanner open={scannerOpen} onClose={()=>setScannerOpen(false)} onDetected={handlePurchaseScan}/><Modal open={open} onClose={onClose} title="Pembelian Stok" className="max-w-3xl">
  <div className="space-y-5">
   <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1">
    <button type="button" onClick={()=>setMode("direct")} className={"min-h-10 rounded-lg text-sm font-semibold "+(mode==="direct"?"bg-white text-[#102b5c] shadow":"text-slate-600")}>Terima Langsung</button>
    <button type="button" onClick={()=>setMode("po")} className={"min-h-10 rounded-lg text-sm font-semibold "+(mode==="po"?"bg-white text-[#102b5c] shadow":"text-slate-600")}>Buat Pesanan (PO)</button>
   </div>
   <form onSubmit={submit} className="space-y-4">
    <div className="grid gap-3 sm:grid-cols-2">
     <Field label="Lokasi penerima"><Select required value={locationId} onChange={e=>setLocationId(e.target.value)}><option value="">Pilih lokasi</option>{locations.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>
     <Field label="Pemasok (opsional)"><Select value={supplierId} onChange={e=>setSupplierId(e.target.value)}><option value="">Tanpa pemasok</option>{suppliers.filter(x=>x.is_active).map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2">
     <span className="text-sm font-semibold text-slate-700">Daftar barang</span>
     <Button type="button" variant="secondary" onClick={()=>setShowSupplier(v=>!v)}>+ Pemasok baru</Button>
    </div>
    {showSupplier&&<div className="grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-[1fr_1fr_auto]">
     <Input aria-label="Nama pemasok baru" placeholder="Nama pemasok" value={newSupplier} onChange={e=>setNewSupplier(e.target.value)}/>
     <Input aria-label="Nomor telepon pemasok" placeholder="No. HP (opsional)" value={supplierPhone} onChange={e=>setSupplierPhone(e.target.value)}/>
     <Button type="button" disabled={busy||newSupplier.trim().length<2} onClick={()=>void addSupplier()}>Simpan</Button>
    </div>}
    {mode==="po"&&<Field label="Perkiraan tanggal tiba (opsional)"><Input type="date" value={expectedDate} onChange={e=>setExpectedDate(e.target.value)}/></Field>}
    {shippingEnabled&&<Field label="Ongkos Kirim Pembelian" hint="Dialokasikan proporsional ke biaya barang saat stok diterima."><Input type="number" min="0" step="0.01" inputMode="decimal" value={shippingCost} onChange={e=>setShippingCost(e.target.value)}/></Field>}
    <Field label="Nomor faktur (opsional)"><Input maxLength={80} value={invoice} onChange={e=>setInvoice(e.target.value)} placeholder="Nomor faktur pemasok"/></Field>
    <div className="space-y-3">
     {items.map((item,index)=>{
      const product=products.find(x=>x.id===item.product_id);
      return <section key={index} className="space-y-2 rounded-xl border border-slate-200 p-3">
       <div className="flex items-center justify-between gap-2"><b className="text-sm">Barang {index+1}</b><Button type="button" variant="ghost" className="min-h-9 px-2 text-rose-700" disabled={items.length===1} onClick={()=>setItems(current=>current.filter((_,i)=>i!==index))}>Hapus</Button></div>
       <Field label="Produk"><div className="flex gap-2"><div className="min-w-0 flex-1"><ProductQuickSearch products={products as never[]} value={item.product_id} onChange={id=>update(index,{product_id:id,use_purchase_unit:false})}/></div><Button type="button" variant="secondary" className="shrink-0" onClick={()=>setScannerOpen(true)}><Camera size={17}/> Scan Kamera HP</Button></div></Field>
       <div className="grid grid-cols-2 gap-2">
        <Field label={item.use_purchase_unit&&product?.purchase_unit?"Jumlah ("+product.purchase_unit+")":"Jumlah"}><Input type="number" min="1" step="1" inputMode="numeric" value={item.qty_input} onChange={e=>update(index,{qty_input:e.target.value})}/></Field>
        <Field label="Harga beli per satuan (opsional)"><Input type="number" min="0.01" step="0.01" inputMode="decimal" placeholder="Kosongkan jika belum tahu" value={item.unit_cost} onChange={e=>update(index,{unit_cost:e.target.value})}/></Field>
       </div>
       {product?.purchase_unit&&Number(product.conversion_rate??1)>1&&<label className="flex min-h-10 items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={item.use_purchase_unit} onChange={e=>update(index,{use_purchase_unit:e.target.checked})}/>Gunakan satuan beli ({product.purchase_unit}, isi {product.conversion_rate} {product.base_unit})</label>}
       <p className="text-xs text-slate-500">Jumlah dasar: {Number(item.qty_input||0)*(item.use_purchase_unit?Number(product?.conversion_rate??1):1)} {product?.base_unit??""}</p>
      </section>;
     })}
    </div>
    <Button type="button" variant="secondary" className="w-full" onClick={()=>setItems(current=>[...current,{product_id:"",qty_input:"1",use_purchase_unit:false,unit_cost:""}])}>+ Tambah barang</Button>
    <Field label="Catatan (opsional)"><Textarea maxLength={2000} value={notes} onChange={e=>setNotes(e.target.value)} rows={2}/></Field>
    <div className="space-y-2 rounded-xl bg-blue-50 p-3 text-blue-950"><div className="flex justify-between gap-3 text-sm"><span>Subtotal barang (harga terisi)</span><b className="tabular-nums">{money(landedPreview.subtotal)}</b></div>{shippingEnabled&&<div className="flex justify-between gap-3 text-sm"><span>Ongkos kirim</span><b className="tabular-nums">{money(landedPreview.freight)}</b></div>}<div className="flex justify-between gap-3 border-t border-blue-200 pt-2 text-sm font-bold"><span>Estimasi total landed cost</span><b className="tabular-nums">{money(landedPreview.total)}</b></div><p className="text-xs text-blue-900/80">Estimasi HPP rata-rata per unit: <b className="tabular-nums">{landedPreview.perUnit===null?"Isi harga beli untuk melihat estimasi":money(landedPreview.perUnit)}</b>. Nilai akhir mengikuti alokasi server dan penerimaan aktual.</p></div>
    {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {success&&<p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{success}</p>}
    <Button type="submit" className="w-full" disabled={busy||!locationId||items.some(x=>!x.product_id)}>{busy?"Memproses...":mode==="po"?"Buat PO — Stok Belum Bertambah":"Terima Langsung & Tambah Stok"}</Button>
   </form>
   <section className="border-t border-slate-200 pt-4">
    <h3 className="mb-3 font-bold text-slate-900">Riwayat pembelian terakhir</h3>
    {history.length===0?<p className="text-sm text-slate-500">Belum ada pembelian.</p>:<div className="space-y-2">{history.map(row=><article key={row.id} className="rounded-xl border border-slate-200 p-3">
     <div className="flex flex-wrap items-start justify-between gap-2"><div><b className="text-sm">{row.supplier?.name??"Tanpa pemasok"}</b><p className="text-xs text-slate-500">{row.location?.name??"Lokasi"} · {new Date(row.created_at).toLocaleString("id-ID")}</p>{row.supplier_invoice&&<p className="text-xs text-slate-500">Faktur: {row.supplier_invoice}</p>}{Number(row.shipping_cost??0)>0&&<p className="text-xs text-slate-500">Ongkos kirim: <span className="tabular-nums">{money(Number(row.shipping_cost))}</span>{row.shipping_cost_locked_at?" · terkunci":""}</p>}</div><b className="text-sm tabular-nums">{money(Number(row.total_cost))}</b></div>
     <div className="mt-2 flex flex-wrap items-center gap-2 text-xs"><span className={"rounded-full px-2 py-1 font-semibold "+(row.status==="RECEIVED"?"bg-emerald-100 text-emerald-800":row.status==="PARTIAL"?"bg-amber-100 text-amber-800":row.status==="CANCELLED"?"bg-slate-100 text-slate-600":"bg-blue-100 text-blue-800")}>{row.status==="ORDERED"?"Dipesan":row.status==="PARTIAL"?"Diterima Sebagian":row.status==="RECEIVED"?"Selesai":row.status==="CANCELLED"?"Dibatalkan":"Draft"}</span>{row.expected_date&&<span className="text-slate-500">Perkiraan tiba {row.expected_date}</span>}</div>
     <ul className="mt-2 space-y-2 text-xs text-slate-600">{row.items.map((it,i)=><li key={it.id??i}><div>{it.product?.name??"Produk"} · {it.qty_received_base}/{it.qty_base} unit dasar diterima · {it.unit_cost_base==null?"harga tidak dicatat":money(Number(it.unit_cost_base))+"/unit"}</div>{receivingPurchaseId===row.id&&row.status!=="RECEIVED"&&row.status!=="CANCELLED"&&<label className="mt-2 flex flex-wrap items-center gap-2 whitespace-nowrap">Terima sekarang <Input className="w-24 shrink-0" type="number" min="0" max={it.qty_base-it.qty_received_base} value={receiveAmounts[it.id]??String(it.qty_base-it.qty_received_base)} onChange={e=>setReceiveAmounts(current=>({...current,[it.id]:e.target.value}))}/></label>}</li>)}</ul>
     {receivingPurchaseId===row.id&&shippingEnabled&&!row.shipping_cost_locked_at&&<label className="mt-2 flex flex-wrap items-center gap-2 whitespace-nowrap text-xs text-slate-600">Ongkos kirim aktual (Rp)<Input type="number" min="0" step="0.01" inputMode="decimal" value={receiveShippingCost} onChange={e=>setReceiveShippingCost(e.target.value)}/></label>}
     <div className="mt-3 flex flex-wrap gap-2">
      <Button type="button" variant="secondary" disabled={pdfBusyId===row.id} onClick={()=>void exportPurchasePdf(row,"po")}>{pdfBusyId===row.id?"Menyiapkan...":"Unduh PO PDF"}</Button>
      <Button type="button" variant="secondary" disabled={pdfBusyId===row.id} onClick={()=>void exportPurchasePdf(row,"share")}>Bagikan PO WA</Button>
      {(row.status==="PARTIAL"||row.status==="RECEIVED")&&<Button type="button" variant="secondary" disabled={pdfBusyId===row.id} onClick={()=>void exportPurchasePdf(row,"grn")}>Bukti Terima PDF</Button>}
      {(row.status==="ORDERED"||row.status==="PARTIAL")&&<Button type="button" onClick={()=>{if(receivingPurchaseId===row.id){void receivePurchase(row);}else{setReceivingPurchaseId(row.id);setReceiveAmounts(Object.fromEntries(row.items.map(it=>[it.id,String(it.qty_base-it.qty_received_base)])));setReceiveShippingCost(String(row.shipping_cost??0));}}}>{receivingPurchaseId===row.id?"Konfirmasi Penerimaan":"Terima Barang"}</Button>}
      {receivingPurchaseId===row.id&&<Button type="button" variant="secondary" onClick={()=>{setReceivingPurchaseId(null);setReceiveAmounts({});setReceiveShippingCost("");}}>Batal Terima</Button>}
      {receivingPurchaseId!==row.id&&(row.status==="DRAFT"||row.status==="ORDERED")&&row.items.every(it=>it.qty_received_base===0)&&<Button type="button" variant="danger" onClick={()=>void cancelPurchase(row.id)}>Batalkan</Button>}
     </div>
    </article>)}</div>}
   </section>
  </div>
 </Modal></>;
}
