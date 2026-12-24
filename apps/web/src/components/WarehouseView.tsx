import ActionFeedback from "./ActionFeedback";
import { EmptyState, fieldClass as field } from "./ui";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { apiFetch } from "../lib/api";
import type { Product } from "./PosView";
import { labelMovement } from "../lib/labels";
import { exportCsv } from "../lib/csv";
import { Camera } from "lucide-react";
import BarcodeScanner from "./BarcodeScanner";
import ProductQuickSearch from "./ProductQuickSearch";
import ProductImportModal from "./ProductImportModal";
import PurchaseView from "./PurchaseView";
import { Modal, SegmentedTabs } from "./ui";
import WarehouseActionBar from "./WarehouseActionBar";
type Loc={id:string;
  name:string;
  type:string;
  is_locked:boolean};
type Ledger={id:string;
  created_at:string;
  reference_type:string;
  reference_id:string|null;
  qty_change:number;
  balance_after:number;
  notes:string|null;
  product?:{name:string;
    sku:string}|null;
  location?:{name:string}|null;
  actor?:{name:string}|null};
const money=(value:number|null|undefined)=>value==null?"—":"Rp"+Number(value).toLocaleString("id-ID");
const stockBadge=(quantity:number|null|undefined)=>quantity==null?{label:"Belum ada data",className:"bg-slate-100 text-slate-600"}:quantity<=0?{label:"Habis",className:"bg-rose-100 text-rose-700"}:quantity<=5?{label:"Menipis",className:"bg-amber-100 text-amber-800"}:{label:"Tersedia",className:"bg-emerald-100 text-emerald-800"};
export default function WarehouseView({readOnly,salesFeaturesEnabled=true,initialTab="products",businessName="",businessLogoUrl=null,businessPhone=null,businessAddress=null,subscriptionStatus="",role="CASHIER"}:{readOnly:boolean;role?:string;salesFeaturesEnabled?:boolean;initialTab?:"products"|"inbound";businessName?:string;businessLogoUrl?:string|null;businessPhone?:string|null;businessAddress?:string|null;subscriptionStatus?:string}){
  const inboundKey=useRef(crypto.randomUUID()),transferKey=useRef(crypto.randomUUID());
  const [products,setProducts]=useState<Product[]>([]);
  const [locs,setLocs]=useState<Loc[]>([]);
  const [ledgers,setLedgers]=useState<Ledger[]>([]);
  const [tab,setTab]=useState<"products"|"inbound"|"transfer"|"ledger">(()=>{
    try{const saved=window.sessionStorage.getItem("jalurstok:warehouse-tab");if(saved==="products"||saved==="inbound"||saved==="ledger"||(saved==="transfer"&&salesFeaturesEnabled))return saved;}
    catch{/* Storage may be unavailable. */}
    return initialTab;
  });
  useEffect(()=>{if(!salesFeaturesEnabled&&tab==="transfer")setTab("products");},[salesFeaturesEnabled,tab]);
  const [scannerOpen,setScannerOpen]=useState(false);
  const [scannerPurpose,setScannerPurpose]=useState<"barcode"|"inbound"|"transfer">("barcode");
  const [scannerTransferIndex,setScannerTransferIndex]=useState(0);
  const [purchaseOpen,setPurchaseOpen]=useState(false);
  const [advancedOptionsOpen,setAdvancedOptionsOpen]=useState(false);
  const [importOpen,setImportOpen]=useState(()=>{try{return window.sessionStorage.getItem("jalurstok:product-import-open")==="1";}
    catch{return false;}});
  const [productFormOpen,setProductFormOpen]=useState(false);
  const skipFromReloadRef=useRef(false);
  const searchMountedRef=useRef(false);
  const [initialStock,setInitialStock]=useState("0");
  const [initialStockLocation,setInitialStockLocation]=useState("");
  const [editing,setEditing]=useState<string|null>(null);
  const [deactivateId,setDeactivateId]=useState<string|null>(null);
  const [form,setForm]=useState({sku:"",barcode:"",name:"",brand:"",oem_code:"",compatible_models:"",base_unit:"PCS",purchase_unit:"",conversion_rate:"1",cost_price:"",retail_price:"",wholesale_price:"",wholesale_min_qty:"",min_stock:"0",reorder_qty:"",is_active:"true"});
  const [inProd,setInProd]=useState("");
  const [inLoc,setInLoc]=useState("");
  const [inQty,setInQty]=useState("1");
  const [inUnitCost,setInUnitCost]=useState("");
  const [inSupplier,setInSupplier]=useState("");
  const [inInvoice,setInInvoice]=useState("");
  const [from,setFrom]=useState("");
  const [to,setTo]=useState("");
  const [notes,setNotes]=useState("");
  const [transferItems,setTransferItems]=useState([{product_id:"",qty:"1"}]);
  const [traceProduct,setTraceProduct]=useState<Product|null>(null);
  const [costProduct,setCostProduct]=useState<Product|null>(null);
  const [costValue,setCostValue]=useState("");
  const [costReason,setCostReason]=useState("");
  const [costHistory,setCostHistory]=useState<{adjustments:Array<Record<string,unknown>>;
    movements:Array<Record<string,unknown>>}>({adjustments:[],movements:[]});
  const [costBusy,setCostBusy]=useState(false);
  const [costError,setCostError]=useState("");
  const [costKey,setCostKey]=useState(()=>crypto.randomUUID());
  const [traceLedgers,setTraceLedgers]=useState<Ledger[]>([]);
  const [traceLocation,setTraceLocation]=useState("");
  const [traceFrom,setTraceFrom]=useState("");
  const [traceTo,setTraceTo]=useState("");
  const [traceLoading,setTraceLoading]=useState(false);
  const [traceError,setTraceError]=useState("");
  const [filterLoc,setFilterLoc]=useState(()=>new URLSearchParams(window.location.search).get("wh_loc")??"");
  const [productQuery,setProductQuery]=useState(()=>new URLSearchParams(window.location.search).get("wh_q")??"");
  const [productStatusFilter,setProductStatusFilter]=useState<"all"|"active"|"inactive">(()=>{const value=new URLSearchParams(window.location.search).get("wh_status");return value==="active"||value==="inactive"?value:"all";});
  const [inUsePurchaseUnit,setInUsePurchaseUnit]=useState(false);
  const [inNotes,setInNotes]=useState("");
  const [filterProduct,setFilterProduct]=useState(()=>new URLSearchParams(window.location.search).get("wh_prod")??"");
  const [error,setError]=useState("");
  const [success,setSuccess]=useState("");
  const [productBusy,setProductBusy]=useState(false);
  const [catalogBusy,setCatalogBusy]=useState(false);
  const [inboundBusy,setInboundBusy]=useState(false);
  const [transferBusy,setTransferBusy]=useState(false);
  const load=async()=>{try{setError("");
      const l=await apiFetch<{data:Loc[];
        message?:string}>("/api/locations");
      if(!l.ok)throw new Error(l.data.message||"Gagal memuat daftar lokasi.");
      const nextLocations=(l.data.data??[]).filter(location=>salesFeaturesEnabled||location.type!=="SALES_AGENT");
      setLocs(nextLocations);
      const selectedFrom=nextLocations.some(location=>location.id===from)?from:nextLocations[0]?.id||"";
      if(selectedFrom!==from){skipFromReloadRef.current=true;
        setFrom(selectedFrom);
      }if(!nextLocations.some(location=>location.id===inLoc))setInLoc(nextLocations[0]?.id||"");
      if(!nextLocations.some(location=>location.id===to))setTo(nextLocations.find(location=>location.id!==selectedFrom)?.id||selectedFrom);
      const p=await apiFetch<{data:Product[];
        message?:string}>("/api/products?include_inactive=true"+(selectedFrom?"&location_id="+encodeURIComponent(selectedFrom):"")+(productQuery.trim()?"&q="+encodeURIComponent(productQuery.trim()):""));
      if(!p.ok)throw new Error(p.data.message||"Gagal memuat daftar produk.");
      setProducts(p.data.data??[]);
      const q=new URLSearchParams();
      if(filterLoc)q.set("location_id",filterLoc);
      if(filterProduct)q.set("product_id",filterProduct);
      const g=await apiFetch<{data:Ledger[];
        message?:string}>("/api/inventory/ledgers?"+q.toString());
      if(!g.ok)throw new Error(g.data.message||"Gagal memuat kartu mutasi.");
      setLedgers(g.data.data??[]);
    }
    catch(e){setError(e instanceof Error?e.message:"Gagal memuat data gudang.");
    }};
  useEffect(()=>{if(!traceProduct)return;let active=true;const loadTrace=async()=>{setTraceLoading(true);setTraceError("");try{const params=new URLSearchParams({product_id:traceProduct.id});if(traceLocation)params.set("location_id",traceLocation);if(traceFrom)params.set("from",traceFrom);if(traceTo)params.set("to",traceTo);const result=await apiFetch<{data:Ledger[];message?:string}>("/api/inventory/ledgers?"+params.toString());if(!result.ok)throw new Error(result.data.message||"Gagal memuat riwayat pergerakan produk.");if(active)setTraceLedgers(result.data.data??[]);}
      catch(error){if(active)setTraceError(error instanceof Error?error.message:"Gagal memuat riwayat pergerakan produk.");}
      finally{if(active)setTraceLoading(false);}};void loadTrace();return()=>{active=false;};},[traceProduct,traceLocation,traceFrom,traceTo]);
  useEffect(()=>{try{window.sessionStorage.setItem("jalurstok:warehouse-tab",tab);}
    catch{/* In-memory fallback. */}},[tab]);
  useEffect(()=>{try{if(importOpen)window.sessionStorage.setItem("jalurstok:product-import-open","1");else window.sessionStorage.removeItem("jalurstok:product-import-open");}
    catch{/* In-memory fallback. */}},[importOpen]);
  useEffect(()=>{if(skipFromReloadRef.current){skipFromReloadRef.current=false;return;}void load();},[filterLoc,filterProduct,from]);
  useEffect(()=>{try{const params=new URLSearchParams(window.location.search);const values:[string,string][]=[["wh_q",productQuery.trim()],["wh_status",productStatusFilter],["wh_loc",filterLoc],["wh_prod",filterProduct]];for(const [key,value] of values){if(!value||(key==="wh_status"&&value==="all"))params.delete(key);else params.set(key,value);}const query=params.toString();window.history.replaceState(window.history.state,"",window.location.pathname+(query?"?"+query:"")+window.location.hash);}catch{/* URL synchronization is best-effort. */}},[productQuery,productStatusFilter,filterLoc,filterProduct]);
  useEffect(()=>{if(from){setInLoc(from);setInitialStockLocation(from);}},[from]);
  useEffect(()=>{if(!searchMountedRef.current){searchMountedRef.current=true;if(!productQuery.trim())return;}
    const timer=window.setTimeout(()=>{void load();},250);return()=>window.clearTimeout(timer);},[productQuery]);
  const handleWarehouseScan=(value:string)=>{const code=value.trim().toLocaleLowerCase("id-ID");
    const matches=products.filter(product=>product.is_active!==false&&(product.sku.trim().toLocaleLowerCase("id-ID")===code||((product as Product&{barcode?:string|null}).barcode??"").trim().toLocaleLowerCase("id-ID")===code));
    if(matches.length!==1){setError(matches.length?"Barcode cocok dengan lebih dari satu produk. Periksa SKU/barcode.":"Barcode "+value+" belum terdaftar pada produk aktif.");
      return;
    }
    const product=matches[0];
    if(scannerPurpose==="barcode")setForm(current=>({...current,barcode:value}));
    else if(scannerPurpose==="inbound")setInProd(product.id);
    else setTransferItems(current=>current.map((item,index)=>index===scannerTransferIndex?{...item,product_id:product.id}:item));
    setSuccess("Produk ditemukan: "+product.name);
  };
  const emptyForm=()=>({sku:"",barcode:"",name:"",brand:"",oem_code:"",compatible_models:"",base_unit:"PCS",purchase_unit:"",conversion_rate:"1",cost_price:"",retail_price:"",wholesale_price:"",wholesale_min_qty:"",min_stock:"0",reorder_qty:"",is_active:"true"});
  function edit(p:Product){const conversionRate=Number((p as Product&{conversion_rate?:number}).conversion_rate??1);
    setEditing(p.id);
    setForm({sku:p.sku,barcode:(p as Product&{barcode?:string}).barcode??"",name:p.name,brand:(p as Product&{brand?:string|null}).brand??"",oem_code:p.oem_code??"",compatible_models:p.compatible_models??"",base_unit:p.base_unit,purchase_unit:(p as Product&{purchase_unit?:string}).purchase_unit??"",conversion_rate:String(conversionRate),cost_price:String((p as Product&{cost_price?:number}).cost_price??0),retail_price:String(p.retail_price),wholesale_price:String(p.wholesale_price??""),wholesale_min_qty:String(p.wholesale_min_qty??""),min_stock:String((p as Product&{min_stock?:number}).min_stock??0),reorder_qty:String((p as Product&{reorder_qty?:number|null}).reorder_qty??""),is_active:String(p.is_active!==false)});
    setAdvancedOptionsOpen(p.wholesale_price!=null||conversionRate>1||Number((p as Product&{min_stock?:number}).min_stock??0)>0||(p as Product&{reorder_qty?:number|null}).reorder_qty!=null);
    setTab("products");
    setProductFormOpen(true);
  }
  async function saveProduct(e:FormEvent){e.preventDefault();
    if(readOnly||productBusy)return;
    if(!editing&&Number(initialStock)>0&&!(initialStockLocation||from)){setError("Pilih lokasi untuk mencatat stok awal.");
      return;
    }if(!Number.isInteger(Number(initialStock))||Number(initialStock)<0||Number(initialStock)>1000000){setError("Stok awal harus berupa bilangan bulat antara 0 dan 1.000.000.");
      return;
    }setProductBusy(true);
    setError("");
    setSuccess("");
    try{const {cost_price,...editableForm}=form;
      const payload={...editableForm,conversion_rate:Number(form.conversion_rate),...(editing?{}:{cost_price:Number(cost_price)}),retail_price:Number(form.retail_price),wholesale_price:form.wholesale_price===""?null:Number(form.wholesale_price),wholesale_min_qty:form.wholesale_min_qty===""?null:Number(form.wholesale_min_qty),min_stock:Number(form.min_stock||0),reorder_qty:form.reorder_qty===""?null:Number(form.reorder_qty),is_active:form.is_active==="true"};
      const r=await apiFetch<{data:Product;
        message?:string}>(editing?"/api/products/"+editing:"/api/products",{method:editing?"PATCH":"POST",body:JSON.stringify(payload)});
      if(!r.ok){setError(r.data.message||"Gagal menyimpan produk.");
        return;
      }if(!editing&&Number(initialStock)>0){const inboundResult=await apiFetch<{message?:string}>("/api/inventory/inbound",{method:"POST",body:JSON.stringify({location_id:initialStockLocation||from,product_id:r.data.data.id,qty_input:Number(initialStock),use_purchase_unit:false,notes:"Stok awal saat produk dibuat"})});
        if(!inboundResult.ok){setEditing(null);
          setProductFormOpen(false);
          await load();
          setError("Produk berhasil dibuat, tetapi stok awal gagal dicatat: "+(inboundResult.data.message||"Periksa kembali melalui Stok Masuk."));
          return;
        }}setEditing(null);
      setForm(emptyForm());
      setInitialStock("0");
      setAdvancedOptionsOpen(false);
      setProductFormOpen(false);
      setSuccess(editing?"Produk berhasil diperbarui":"Produk berhasil ditambahkan");
      await load();
    }
    catch{setError("Koneksi gagal. Periksa status produk dan stok sebelum mengulangi pencatatan.");
    }
    finally{setProductBusy(false);
    }}
  async function deactivate(id:string){const r=await apiFetch("/api/products/"+id,{method:"PATCH",body:JSON.stringify({is_active:false})});
    if(!r.ok)setError("Gagal menonaktifkan produk.");
    else setSuccess("Produk berhasil dinonaktifkan.");
    setDeactivateId(null);
    await load();
  }
  async function inbound(e:FormEvent){e.preventDefault();
    if(readOnly||inboundBusy)return;
    setInboundBusy(true);
    setError("");
    setSuccess("");
    try{const r=await apiFetch<{message?:string}>("/api/inventory/inbound",{method:"POST",headers:{"Idempotency-Key":inboundKey.current},body:JSON.stringify({location_id:inLoc,product_id:inProd,qty_input:Number(inQty),use_purchase_unit:inUsePurchaseUnit,unit_cost:inUnitCost.trim()===""?undefined:Number(inUnitCost),supplier_name:inSupplier.trim()||undefined,supplier_invoice:inInvoice.trim()||undefined,notes:inNotes})});
      if(!r.ok){setError(r.data.message||"Stok masuk gagal diproses.");
        return;
      }setInQty("1");
      inboundKey.current=crypto.randomUUID();
      setInUnitCost("");
      setInUsePurchaseUnit(false);
      setInNotes("");
      setInSupplier("");
      setInInvoice("");
      setSuccess("Stok berhasil ditambahkan.");
      await load();
    }
    catch{setError("Koneksi gagal. Stok belum ditambahkan; input tetap tersimpan.");
    }
    finally{setInboundBusy(false);
    }}
  async function transfer(e:FormEvent){e.preventDefault();
    if(readOnly||transferBusy||from===to)return;
    setTransferBusy(true);
    setError("");
    setSuccess("");
    try{const items=transferItems.filter(i=>i.product_id&&Number(i.qty)>0).map(i=>({product_id:i.product_id,qty:Number(i.qty)}));
      const r=await apiFetch<{message?:string}>("/api/inventory/transfer",{method:"POST",headers:{"Idempotency-Key":transferKey.current},body:JSON.stringify({from_location_id:from,to_location_id:to,notes,items})});
      if(!r.ok){setError(r.data.message||"Transfer gagal. Periksa lokasi, stok, dan paket langganan.");
        return;
      }setTransferItems([{product_id:"",qty:"1"}]);
      transferKey.current=crypto.randomUUID();
      setNotes("");
      setSuccess("Transfer stok berhasil diproses.");
      await load();
    }
    catch{setError("Koneksi gagal. Transfer belum diproses; input tetap dipertahankan.");
    }
    finally{setTransferBusy(false);
    }}
  async function makeCatalogPdf(){
    const {generateCatalogPdf}=await import("../lib/catalog-pdf");
    const allProducts:Product[]=[];
    for(let page=1;page<=100;page++){
      const result=await apiFetch<{data:Product[];
        message?:string}>("/api/products?limit=1000&page="+page);
      if(!result.ok)throw new Error(result.data.message||"Gagal memuat seluruh produk aktif.");
      const rows=result.data.data??[];
      allProducts.push(...rows);
      if(rows.length<1000)break;
      if(page===100)throw new Error("Jumlah produk melebihi batas aman untuk satu katalog PDF.");
    }
    return generateCatalogPdf({
      businessName,businessLogoUrl,businessPhone,businessAddress,isTrial:subscriptionStatus==="TRIALING",
      products:allProducts.filter(product=>product.is_active!==false).map(product=>({
        sku:product.sku,name:product.name,brand:product.brand??null,unit:product.base_unit,
        retailPrice:Number(product.retail_price),wholesalePrice:product.wholesale_price==null?null:Number(product.wholesale_price),
        wholesaleMinQty:product.wholesale_min_qty==null?null:Number(product.wholesale_min_qty)
      }))
    });
  }
  async function downloadCatalog(){
    if(catalogBusy)return;
    setCatalogBusy(true);
    setError("");
    setSuccess("");
    try{const {downloadCatalogPdf}=await import("../lib/catalog-pdf");
      const file=await makeCatalogPdf();
      downloadCatalogPdf(file);
      setSuccess("Katalog harga PDF berhasil dibuat.");
    }
    catch{setError("Katalog PDF gagal dibuat. Coba kembali.");
    }
    finally{setCatalogBusy(false);
    }
  }
  async function shareCatalog(){
    if(catalogBusy)return;
    setCatalogBusy(true);
    setError("");
    setSuccess("");
    try{const {shareCatalogPdf}=await import("../lib/catalog-pdf");
      const file=await makeCatalogPdf();
      await shareCatalogPdf(file,businessName,()=>setSuccess("PDF katalog berhasil diunduh. Teks promosi JalurStok siap ditempel ke WhatsApp pembeli."));
    }
    catch{setError("Katalog PDF gagal dibuat. Coba kembali.");
    }
    finally{setCatalogBusy(false);
    }
  }
  const productFiltersActive=Boolean(productQuery.trim())||productStatusFilter!=="all";
  const filteredProducts=products.filter(p=>[p.name,p.sku,p.oem_code??"",p.compatible_models??""].some(v=>v.toLowerCase().includes(productQuery.trim().toLowerCase()))&&(productStatusFilter==="all"||(productStatusFilter==="active"?p.is_active!==false:p.is_active===false)));
  const resetProductFilters=()=>{setProductQuery("");setProductStatusFilter("all");};
  const resetLedgerFilters=()=>{setFilterLoc("");setFilterProduct("");};
  const tabs=[["products","Produk"],["inbound","Stok Masuk"],...(salesFeaturesEnabled?[["transfer","Transfer Stok"] as const]:[]),["ledger","Kartu Mutasi"]] as const;
  return <div
    className="space-y-4"
  >
    <header
      className="space-y-1"
    >
      <p
        className="text-xs font-semibold uppercase tracking-wide text-[#0D9488]"
      >Pengelolaan persediaan</p>
      <h1
        className="text-2xl font-bold text-slate-950"
      >Gudang & Produk</h1>
      <p
        className="text-sm text-slate-600"
      >{salesFeaturesEnabled?"Kelola katalog, penerimaan, perpindahan, dan riwayat stok.":"Kelola katalog, stok masuk, dan riwayat stok."}</p>
    </header>
  <SegmentedTabs
    ariaLabel="Navigasi persediaan"
    value={tab}
    onChange={setTab}
    className={salesFeaturesEnabled?"grid grid-cols-4 sm:flex sm:gap-2":"grid grid-cols-3 sm:flex sm:gap-2"}
    items={tabs.map(([value,label])=>({value,label,mobileLabel:value==="inbound"?"Masuk":value==="transfer"?"Transfer":value==="ledger"?"Mutasi":"Produk"}))}/
  >
    {(error||success)&&<div
      aria-live="polite"
      className="space-y-2"
    >{error&&<p
      role="alert"
      className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
    >{error}</p>}{success&&<p
      role="status"
      className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"
    >{success}</p>}</div>}
    {tab==="products"&&<div
      className="space-y-4"
    >
        <WarehouseActionBar
          readOnly={readOnly}
          catalogBusy={catalogBusy}
          hasProducts={products.some(product=>product.is_active!==false)}
          onAddProduct={()=>{setEditing(null);
              setForm(emptyForm());
              setAdvancedOptionsOpen(false);
              setProductFormOpen(true);
            }}
          onPurchase={()=>setPurchaseOpen(true)}
          onImport={()=>setImportOpen(true)}
          onDownloadCatalog={()=>void downloadCatalog()}
          onShareCatalog={()=>void shareCatalog()}/
        >
          <span
            className="sr-only"
          >Cetak Katalog PDF · Bagikan Katalog ke WA · Import Excel</span>{productFormOpen&&<Modal
            open={productFormOpen}
            onClose={()=>setProductFormOpen(false)}
            title={editing?"Edit Produk":"Tambah Produk"}
            className="max-w-2xl"
          >
              <form
                onSubmit={saveProduct}
                className="space-y-3"
              >
                {(["sku","barcode","name","brand","base_unit","cost_price","retail_price","is_active"] as const).map(k=>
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
      </Modal>}<div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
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
          >Modal {money(p.cost_price)} · Ecer {money(p.retail_price)} · Grosir {money(p.wholesale_price)}</p>
        </div>
      <div
        className="flex flex-wrap gap-2"
      >
        <button
          type="button"
          onClick={()=>{setTraceProduct(p);setTraceLocation("");setTraceFrom("");setTraceTo("");}}
          className="rounded border border-[#102b5c] px-2 py-1 text-xs font-semibold text-[#102b5c]"
        >Lacak</button>{role === "OWNER"&&<button
          type="button"
          disabled={readOnly}
          onClick={()=>{setCostProduct(p);setCostValue("");setCostReason("");setCostError("");setCostKey(crypto.randomUUID());}}
          className="rounded border border-[#102b5c] px-2 py-1 text-xs font-semibold text-[#102b5c]"
        >Koreksi HPP</button>}{p.is_active!==false&&<button
          type="button"
          disabled={readOnly}
          onClick={()=>{setInProd(p.id);setInLoc(from);setTab("inbound");}}
          className="rounded border border-emerald-300 px-2 py-1 text-xs font-semibold text-emerald-700"
        >+ Stok</button>}<button onClick={()=>edit(p)} className="rounded border px-2 py-1 text-xs">Edit</button>{p.is_active===false?<button
          disabled={readOnly}
          onClick={()=>void apiFetch("/api/products/"+p.id,{method:"PATCH",body:JSON.stringify({is_active:true})}).then(result=>{if(!result.ok)setError("Gagal mengaktifkan produk.");else setSuccess("Produk diaktifkan kembali.");return load();})}
          className="rounded border px-2 py-1 text-xs text-emerald-700"
        >Aktifkan</button>:<button
          disabled={readOnly}
          onClick={()=>setDeactivateId(deactivateId===p.id?null:p.id)}
          className="rounded border px-2 py-1 text-xs text-red-600"
        >Nonaktifkan</button>}</div>
      </div>{deactivateId===p.id&&<div
        className="mt-2 rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-800"
      >Nonaktifkan produk ini?<div
        className="mt-2 flex gap-2"
      >
          <button
            type="button"
            onClick={()=>void deactivate(p.id)}
            className="rounded bg-red-700 px-3 py-1.5 font-semibold text-white"
          >Ya, nonaktifkan</button>
          <button
            type="button"
            onClick={()=>setDeactivateId(null)}
            className="rounded border bg-white px-3 py-1.5"
          >Batal</button>
        </div>
        </div>}</div>)}</div>
    </div>
    </div>}{tab==="inbound"&&<form
      onSubmit={inbound}
      className="max-w-xl space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"
    >
    <h2
      className="font-bold"
    >Stok Masuk</h2>
    <label
      className="block space-y-1"
    >
      <span
        className="text-xs font-semibold"
      >Lokasi</span>
      <select
        className={field}
        value={inLoc}
        onChange={e=>{setInLoc(e.target.value);
            setFrom(e.target.value);
          }}
      >{locs.map(l=>
          <option
            key={l.id}
            value={l.id}
          >{l.name}</option>)}</select>
    </label>
    <div
      className="space-y-1"
    >
      <span
        className="text-xs font-semibold"
      >Cari Produk</span>
      <div
        className="flex gap-2"
      >
        <div
          className="min-w-0 flex-1"
        >
          <ProductQuickSearch
            products={products.filter(product=>product.is_active!==false)}
            value={inProd}
            onChange={setInProd}/
          >
          </div>
        <button
          type="button"
          onClick={()=>{setScannerPurpose("inbound");
              setScannerOpen(true);
            }}
          className="min-h-11 shrink-0 rounded-xl border border-[#102b5c] px-3 text-xs font-semibold text-[#102b5c]"
        >Scan Kamera HP</button>
      </div>
    </div>
    <p
      className="rounded-lg bg-blue-50 p-3 text-xs font-semibold text-blue-900"
    >Stok saat ini di {locs.find(location=>location.id===inLoc)?.name||"lokasi"}: {products.find(product=>product.id===inProd)?.stock_qty??0} {products.find(product=>product.id===inProd)?.base_unit||""}</p>
    <label
      className="block space-y-1"
    >
      <span
        className="text-xs font-semibold"
      >Jumlah</span>
      <input
        className={field}
        type="number"
        min="1"
        required
        value={inQty}
        onChange={e=>setInQty(e.target.value)}/
      >
      </label>
    <label
      className="block space-y-1"
    >
      <span
        className="text-xs font-semibold"
      >Harga Beli / HPP per satuan input (Rp) · Opsional</span>
      <input
        className={field}
        type="number"
        step="0.01"
        min="0.01"
        value={inUnitCost}
        onChange={e=>setInUnitCost(e.target.value)}
        placeholder="Kosongkan jika tidak ingin mengubah HPP"/
      >
        <span
          className="text-xs leading-5 text-slate-500"
        >Jika diisi, HPP rata-rata (AVCO) diperbarui otomatis. Harga mengikuti satuan input yang dipilih, termasuk konversi satuan beli.</span>
      </label>{products.find(p=>p.id===inProd)?.purchase_unit&&Number(products.find(p=>p.id===inProd)?.conversion_rate)>1&&<label
        className="flex items-center gap-2 rounded-lg bg-slate-50 p-3 text-sm"
      >
        <input
          type="checkbox"
          checked={inUsePurchaseUnit}
          onChange={e=>setInUsePurchaseUnit(e.target.checked)}/
        >Gunakan satuan pembelian ({products.find(p=>p.id===inProd)?.purchase_unit})</label>}<p className="text-xs text-slate-500">Jumlah stok dasar: {Number(inQty)*(inUsePurchaseUnit?Number(products.find(p=>p.id===inProd)?.conversion_rate||1):1)} {products.find(p=>p.id===inProd)?.base_unit||""}</p>
    <div
      className="grid gap-3 sm:grid-cols-2"
    >
      <label
        className="block space-y-1"
      >
        <span
          className="text-xs font-semibold"
        >Nama Supplier (opsional)</span>
        <input
          minLength={2}
          maxLength={100}
          className={field}
          value={inSupplier}
          onChange={e=>setInSupplier(e.target.value)}
          placeholder="Nama pemasok"/
        >
        </label>
      <label
        className="block space-y-1"
      >
        <span
          className="text-xs font-semibold"
        >Nomor Faktur / Surat Jalan (opsional)</span>
        <input
          maxLength={60}
          className={field}
          value={inInvoice}
          onChange={e=>setInInvoice(e.target.value)}
          placeholder="Nomor dokumen"/
        >
        </label>
    </div>
    <label
      className="block space-y-1"
    >
      <span
        className="text-xs font-semibold"
      >Catatan (opsional)</span>
      <textarea
        maxLength={200}
        className={field}
        value={inNotes}
        onChange={e=>setInNotes(e.target.value)}/
      >
      </label>
    <button
      disabled={readOnly||inboundBusy}
      className="min-h-11 rounded-xl bg-[#102b5c] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#183c78]"
    >{inboundBusy?"Memproses...":"Catat Stok Masuk"}</button>
    </form>}
  {tab==="transfer"&&<div
    className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,0.8fr)]"
  >
      <form
        onSubmit={transfer}
        className="max-w-2xl space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"
      >
        <h2
          className="font-bold"
        >Transfer Antar Lokasi</h2>
        <div
          className="grid gap-2 sm:grid-cols-2"
        >
          <label
            className="block space-y-1"
          >
            <span
              className="text-xs font-semibold"
            >Lokasi Asal</span>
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
        <label
          className="block space-y-1"
        >
          <span
            className="text-xs font-semibold"
          >Lokasi Tujuan</span>
          <select
            className={field}
            value={to}
            onChange={e=>setTo(e.target.value)}
          >{locs.map(l=>
              <option
                key={l.id}
                value={l.id}
              >{l.name}</option>)}</select>
        </label>
    </div>{transferItems.map((item,index)=>
      <div
        key={index}
        className="grid grid-cols-[minmax(0,1fr)_90px_auto] items-end gap-2"
      >
        <label
          className="min-w-0 space-y-1"
        >
          <span
            className="text-xs font-semibold"
          >Produk · Stok asal: {products.find(p=>p.id===item.product_id)?.stock_qty??"-"}</span>
          <div
            className="flex gap-2"
          >
            <div
              className="min-w-0 flex-1"
            >
              <ProductQuickSearch
                products={products.filter(product=>product.is_active!==false)}
                value={item.product_id}
                onChange={product_id=>setTransferItems(transferItems.map((v,i)=>i===index?{...v,product_id}:v))}/
              >
              </div>
            <button
              type="button"
              onClick={()=>{setScannerPurpose("transfer");setScannerTransferIndex(index);setScannerOpen(true);}}
              className="min-h-11 shrink-0 rounded-xl border border-[#102b5c] px-2 text-xs font-semibold text-[#102b5c]"
            >Scan</button>
          </div>
      </label>
      <label
        className="space-y-1"
      >
        <span
          className="text-xs font-semibold"
        >Jumlah</span>
        <input
          className={field}
          type="number"
          min="1"
          value={item.qty}
          onChange={e=>setTransferItems(transferItems.map((v,i)=>i===index?{...v,qty:e.target.value}:v))}/
        >
        </label>
      <button
        type="button"
        disabled={transferItems.length===1}
        onClick={()=>setTransferItems(transferItems.length>1?transferItems.filter((_,i)=>i!==index):transferItems)}
        className="rounded border px-2 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-40"
      >Hapus</button>
      </div>)}<button type="button" onClick={()=>setTransferItems([...transferItems,{product_id:"",qty:"1"}])} className="rounded border px-3 py-2 text-sm">Tambah Barang</button>
    <label
      className="block space-y-1"
    >
      <span
        className="text-xs font-semibold"
      >Catatan Transfer (opsional)</span>
      <textarea
        className={field}
        value={notes}
        onChange={e=>setNotes(e.target.value)}/
      >
      </label>
    <button
      disabled={readOnly||transferBusy||from===to||transferItems.length===0||transferItems.some(item=>!item.product_id||!Number.isFinite(Number(item.qty))||Number(item.qty)<1)}
      className="min-h-11 rounded-xl bg-[#102b5c] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#183c78] disabled:cursor-not-allowed disabled:opacity-50"
    >{transferBusy?"Memproses...":"Proses Transfer"}</button>
    </form>
    <aside
      className="rounded-2xl border border-slate-200 bg-slate-50 p-5"
    >
      <h3
        className="font-bold text-[#102b5c]"
      >Panduan Transfer Stok</h3>
      <p
        className="mt-2 text-sm leading-6 text-slate-600"
      >Pilih lokasi asal dan tujuan, lalu tambahkan produk serta jumlah yang dipindahkan. Pastikan stok tersedia dan lokasi tujuan benar sebelum memproses transfer.</p>
      <p
        className="mt-3 text-xs text-slate-500"
      >Transfer akan tercatat pada Kartu Mutasi di kedua lokasi.</p>
    </aside>
    </div>}{tab==="ledger"&&<section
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
        onClick={()=>exportCsv("jalurstok-kartu-mutasi",["Waktu","Jenis Mutasi","SKU","Produk","Lokasi","Perubahan","Saldo","Catatan","Pelaku"],ledgers.map(l=>[new Date(l.created_at).toLocaleString("id-ID"),labelMovement(l.reference_type),l.product?.sku??"",l.product?.name??"",l.location?.name??"",l.qty_change,l.balance_after,l.notes??"",l.actor?.name??""]))}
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
          onChange={e=>setFilterLoc(e.target.value)}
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
        onChange={e=>setFilterProduct(e.target.value)}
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
    {(filterLoc||filterProduct)&&<div className="flex justify-end"><button type="button" onClick={resetLedgerFilters} className="min-h-11 rounded-xl border border-[#102b5c] px-3 text-sm font-semibold text-[#102b5c]">Reset filter</button></div>}
    {ledgers.length===0&&(filterLoc||filterProduct)&&<EmptyState title="Tidak ada mutasi untuk filter ini" description="Coba ubah lokasi atau produk yang dipilih." action={<button type="button" onClick={resetLedgerFilters} className="min-h-11 rounded-xl border border-[#102b5c] px-4 text-sm font-semibold text-[#102b5c]">Reset filter</button>}/>}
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
            >Pelaku</th>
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
      <p>Pelaku: {l.actor?.name??"-"}</p>
      </div>{l.notes&&<p
        className="mt-2 rounded-lg bg-slate-50 p-2 text-xs text-slate-600"
      >Catatan: {l.notes}</p>}</article>)}</div>
    </section>}
  <Modal
    open={Boolean(traceProduct)}
    onClose={()=>setTraceProduct(null)}
    title={traceProduct?"Riwayat Pergerakan Produk — "+traceProduct.name:"Lacak Produk"}
    className="max-w-4xl"
  >
    <div
      className="space-y-3"
    >
      <p
        className="text-xs text-slate-500"
      >{traceProduct?.sku} · Timeline mutasi stok dari Kartu Mutasi. HPP dan harga modal tidak ditampilkan.</p>
      <div
        className="grid gap-2 sm:grid-cols-3"
      >
        <label
          className="space-y-1 text-xs font-semibold"
        >Lokasi<select className={field} value={traceLocation} onChange={e=>setTraceLocation(e.target.value)}>
          <option
            value=""
          >Semua lokasi</option>{locs.map(location=>
            <option
              key={location.id}
              value={location.id}
            >{location.name}</option>)}</select>
      </label>
    <label
      className="space-y-1 text-xs font-semibold"
    >Dari tanggal<input type="date" className={field} value={traceFrom} onChange={e=>setTraceFrom(e.target.value)}/>
    </label>
  <label
    className="space-y-1 text-xs font-semibold"
  >Sampai tanggal<input type="date" className={field} value={traceTo} onChange={e=>setTraceTo(e.target.value)}/>
  </label>
  </div>
  <div
    className="flex justify-end"
  >
    <button
      type="button"
      disabled={!traceLedgers.length}
      onClick={()=>exportCsv("jalurstok-traceability-"+(traceProduct?.sku??"produk"),["Waktu","Jenis Mutasi","SKU","Produk","Lokasi","Reference Type","Reference ID","Perubahan","Saldo Setelah","Catatan","Pelaku"],traceLedgers.map(row=>[new Date(row.created_at).toLocaleString("id-ID"),labelMovement(row.reference_type),row.product?.sku??"",row.product?.name??"",row.location?.name??"",row.reference_type,row.reference_id??"",row.qty_change,row.balance_after,row.notes??"",row.actor?.name??""]))}
      className="min-h-10 rounded-lg border border-[#102b5c] px-3 text-xs font-semibold text-[#102b5c]"
    >Ekspor CSV</button>
  </div>{traceError&&<p
    role="alert"
    className="rounded-lg bg-red-50 p-3 text-sm text-red-700"
  >{traceError}</p>}{traceLoading?<p
    className="py-6 text-center text-sm text-slate-500"
  >Memuat riwayat...</p>:traceLedgers.length===0?<EmptyState title="Belum ada pergerakan stok" description="Tidak ada pergerakan stok yang sesuai dengan filter ini." action={(traceLocation||traceFrom||traceTo)?<button type="button" onClick={()=>{setTraceLocation("");setTraceFrom("");setTraceTo("");}} className="min-h-11 rounded-xl border border-[#102b5c] px-4 text-sm font-semibold text-[#102b5c]">Reset filter</button>:undefined}/>:<ol
    className="max-h-[55vh] space-y-3 overflow-y-auto"
  >{traceLedgers.slice().reverse().map(row=>
      <li
        key={row.id}
        className="relative rounded-xl border border-slate-200 p-3"
      >
        <div
          className="flex flex-wrap items-start justify-between gap-2"
        >
          <div>
            <b
              className="text-sm"
            >{labelMovement(row.reference_type)}</b>
            <p
              className="text-xs text-slate-500"
            >{row.location?.name??"Lokasi"} · {new Date(row.created_at).toLocaleString("id-ID")}</p>
          </div>
        <span
          className={"rounded-full px-2 py-1 text-xs font-semibold "+(row.qty_change>=0?"bg-emerald-50 text-emerald-800":"bg-rose-50 text-rose-800")}
        >{row.qty_change>0?"+":""}{row.qty_change}</span>
      </div>
      <div
        className="mt-2 grid grid-cols-2 gap-2 text-xs text-slate-600"
      >
        <p>Saldo setelah: <b>{row.balance_after}</b>
        </p>
      <p>Pelaku: <b>{row.actor?.name??"—"}</b>
      </p>
      </div>{row.notes&&<p
        className="mt-2 text-xs text-slate-600"
      >{row.notes}</p>}</li>)}</ol>}</div>
  </Modal>
  <Modal
    open={role === "OWNER" && Boolean(costProduct)}
    onClose={()=>setCostProduct(null)}
    title="Koreksi HPP"
    className="max-w-2xl"
  >
    <div
      className="space-y-3"
    >{costProduct&&<>
        <p
          className="text-sm font-semibold"
        >{costProduct.name} · {costProduct.sku}</p>
        <form
          className="space-y-3"
          onSubmit={async event=>{event.preventDefault();
              if(costBusy||costReason.trim().length<5)return;
              setCostBusy(true);
              setCostError("");
              try{const result=await apiFetch<{message?:string}>("/api/inventory/cost-revaluation",{method:"POST",headers:{"Idempotency-Key":costKey},body:JSON.stringify({product_id:costProduct.id,new_cost:Number(costValue),reason:costReason.trim()})});
                if(!result.ok)throw new Error(result.data.message||"Koreksi HPP gagal.");
                setCostKey(crypto.randomUUID());
                setCostValue("");
                setCostReason("");
                setSuccess("Koreksi HPP berhasil disimpan.");
              }
              catch(error){setCostError(error instanceof Error?error.message:"Koreksi HPP gagal.");
              }
              finally{setCostBusy(false);
              }}}
        >
          <label
            className="block space-y-1 text-sm font-semibold"
          >HPP baru<input required min="0" step="0.01" type="number" className={field} value={costValue} onChange={e=>setCostValue(e.target.value)}/>
          </label>
        <label
          className="block space-y-1 text-sm font-semibold"
        >Alasan koreksi<textarea required minLength={5} maxLength={500} className={field} value={costReason} onChange={e=>setCostReason(e.target.value)} placeholder="Minimal 5 karakter"/>
        </label>
      <button
        type="submit"
        disabled={costBusy||Number(costValue)<0||costReason.trim().length<5}
        aria-busy={costBusy}
        className="min-h-11 rounded-xl bg-[#102b5c] px-4 text-sm font-semibold text-white disabled:opacity-50"
      >{costBusy?"Menyimpan...":"Simpan Koreksi HPP"}</button>
    </form>
    <div
      className="border-t pt-3"
    >
      <button
        type="button"
        onClick={async()=>{setCostError("");
            try{const response=await apiFetch<{data:{adjustments?:Array<Record<string,unknown>>;
                  movements?:Array<Record<string,unknown>>};
                message?:string}>("/api/inventory/cost-history?product_id="+encodeURIComponent(costProduct.id));
              if(!response.ok)throw new Error(response.data.message||"Riwayat HPP gagal dimuat.");
              setCostHistory({adjustments:response.data.data.adjustments??[],movements:response.data.data.movements??[]});
            }
            catch(error){setCostError(error instanceof Error?error.message:"Riwayat HPP gagal dimuat.");
            }}}
        className="min-h-10 rounded-lg border px-3 text-xs"
      >Muat riwayat HPP</button>
      <div
        className="mt-2 max-h-56 space-y-2 overflow-y-auto text-xs"
      >{costHistory.adjustments.map((row,index)=>
          <p
            key={"a"+index}
            className="rounded-lg bg-slate-50 p-2"
          >Koreksi · {String(row.reason??"")} · {money(Number(row.new_cost_price??row.new_cost??0))}</p>)}{costHistory.movements.map((row,index)=>
          <p
            key={"m"+index}
            className="rounded-lg bg-slate-50 p-2"
          >{String(row.reference_type??"Mutasi")} · HPP {money(Number(row.unit_cost_snapshot??0))} · Perubahan nilai {money(Number(row.value_change??0))}</p>)}</div>
    </div>{costError&&<p
      role="alert"
      className="text-sm text-rose-700"
    >{costError}</p>}</>}</div>
  </Modal>
  <PurchaseView
    open={purchaseOpen}
    onClose={()=>setPurchaseOpen(false)}
    onSaved={()=>{setSuccess("Pembelian tersimpan dan saldo stok diperbarui.");
        void load();
      }}/
  >
    <BarcodeScanner
      open={scannerOpen}
      onClose={()=>setScannerOpen(false)}
      onDetected={handleWarehouseScan}/
    >{importOpen&&<ProductImportModal
      onClose={()=>setImportOpen(false)}
      onImported={()=>{setSuccess("Impor selesai");
              void load();
            }}/
    >}</div>;
    }
