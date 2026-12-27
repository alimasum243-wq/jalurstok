import ActionFeedback from "./ActionFeedback";
import { useToast } from "./ui";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { apiFetch } from "../lib/api";
import type { Product } from "./PosView";
import BarcodeScanner from "./BarcodeScanner";
import CostCorrectionModal from "./warehouse/CostCorrectionModal";
import InboundStockForm from "./warehouse/InboundStockForm";
import StockTransferForm from "./warehouse/StockTransferForm";
import ProductImportModal from "./ProductImportModal";
import PurchaseView from "./PurchaseView";
import WarehouseNavigation from "./warehouse/WarehouseNavigation";
import ProductTraceabilityModal from "./warehouse/ProductTraceabilityModal";
import WarehouseActionBar from "./WarehouseActionBar";
import WarehouseLedgerSection from "./warehouse/WarehouseLedgerSection";
import { useWarehouseCatalog } from "./warehouse/useWarehouseCatalog";
import ProductFormModal from "./warehouse/ProductFormModal";
import ProductListSection from "./warehouse/ProductListSection";
import type { WarehouseLocation as Loc, WarehouseLedger as Ledger } from "./warehouse/types";
export default function WarehouseView({readOnly,salesFeaturesEnabled=true,initialTab="products",businessName="",businessLogoUrl=null,businessPhone=null,businessAddress=null,subscriptionStatus="",subscriptionPlan="STARTER",role="CASHIER"}:{readOnly:boolean;role?:string;salesFeaturesEnabled?:boolean;initialTab?:"products"|"inbound";businessName?:string;businessLogoUrl?:string|null;businessPhone?:string|null;businessAddress?:string|null;subscriptionStatus?:string;subscriptionPlan?:string}){
  const {toast}=useToast();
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
  const notifySuccess=(message:string)=>{setSuccess(message);toast({title:"Berhasil",message,variant:"success"});};
  const [productBusy,setProductBusy]=useState(false);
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
    notifySuccess("Produk ditemukan: "+product.name);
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
      notifySuccess(editing?"Produk berhasil diperbarui":"Produk berhasil ditambahkan");
      await load();
    }
    catch{setError("Koneksi gagal. Periksa status produk dan stok sebelum mengulangi pencatatan.");
    }
    finally{setProductBusy(false);
    }}
  async function deactivate(id:string){const r=await apiFetch("/api/products/"+id,{method:"PATCH",body:JSON.stringify({is_active:false})});
    if(!r.ok)setError("Gagal menonaktifkan produk.");
    else notifySuccess("Produk berhasil dinonaktifkan.");
    setDeactivateId(null);
    await load();
  }
  async function activate(id:string){const result=await apiFetch("/api/products/"+id,{method:"PATCH",body:JSON.stringify({is_active:true})});if(!result.ok)setError("Gagal mengaktifkan produk.");else notifySuccess("Produk diaktifkan kembali.");await load();}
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
      notifySuccess("Stok berhasil ditambahkan.");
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
      notifySuccess("Transfer stok berhasil diproses.");
      await load();
    }
    catch{setError("Koneksi gagal. Transfer belum diproses; input tetap dipertahankan.");
    }
    finally{setTransferBusy(false);
    }}
  const {catalogBusy,downloadCatalog,shareCatalog}=useWarehouseCatalog({businessName,businessLogoUrl,businessPhone,businessAddress,subscriptionStatus,onError:setError,onSuccess:setSuccess});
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
  <WarehouseNavigation salesFeaturesEnabled={salesFeaturesEnabled} value={tab} onChange={setTab} items={tabs}/>
  {/* SegmentedTabs navigation is isolated in the warehouse subcomponent. */}    {(error||success)&&<div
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
          >Cetak Katalog PDF · Bagikan Katalog ke WA · Import Excel</span><ProductFormModal
            productFormOpen={productFormOpen}
            setProductFormOpen={setProductFormOpen}
            editing={editing}
            setEditing={setEditing}
            saveProduct={saveProduct}
            form={form}
            setForm={setForm}
            setScannerPurpose={setScannerPurpose}
            setScannerOpen={setScannerOpen}
            advancedOptionsOpen={advancedOptionsOpen}
            setAdvancedOptionsOpen={setAdvancedOptionsOpen}
            initialStock={initialStock}
            setInitialStock={setInitialStock}
            initialStockLocation={initialStockLocation}
            setInitialStockLocation={setInitialStockLocation}
            from={from}
            locs={locs}
            error={error}
            setError={setError}
            emptyForm={emptyForm}
            role={role}
            readOnly={readOnly}
            productBusy={productBusy}
          /><ProductListSection
          from={from}
          setFrom={setFrom}
          locs={locs}
          productQuery={productQuery}
          setProductQuery={setProductQuery}
          productStatusFilter={productStatusFilter}
          setProductStatusFilter={setProductStatusFilter}
          productFiltersActive={productFiltersActive}
          resetProductFilters={resetProductFilters}
          filteredProducts={filteredProducts}
          products={products}
          role={role}
          readOnly={readOnly}
          setTraceProduct={setTraceProduct}
          setTraceLocation={setTraceLocation}
          setTraceFrom={setTraceFrom}
          setTraceTo={setTraceTo}
          setCostProduct={setCostProduct}
          setInProd={setInProd}
          setInLoc={setInLoc}
          setTab={setTab}
          edit={edit}
          deactivateId={deactivateId}
          setDeactivateId={setDeactivateId}
          onActivate={activate}
          onDeactivate={deactivate}
        />
    </div>}{tab==="inbound"&&<InboundStockForm readOnly={readOnly} busy={inboundBusy} products={products} locs={locs} location={inLoc} onLocationChange={value=>{setInLoc(value);setFrom(value);}} productId={inProd} onProductChange={setInProd} onScan={()=>{setScannerPurpose("inbound");setScannerOpen(true);}} qty={inQty} onQtyChange={setInQty} unitCost={inUnitCost} onUnitCostChange={setInUnitCost} usePurchaseUnit={inUsePurchaseUnit} onUsePurchaseUnitChange={setInUsePurchaseUnit} supplier={inSupplier} onSupplierChange={setInSupplier} invoice={inInvoice} onInvoiceChange={setInInvoice} notes={inNotes} onNotesChange={setInNotes} onSubmit={inbound}/>}
  {tab==="transfer"&&<StockTransferForm readOnly={readOnly} busy={transferBusy} products={products} locs={locs} from={from} onFromChange={setFrom} to={to} onToChange={setTo} items={transferItems} onItemsChange={setTransferItems} onScanItem={index=>{setScannerPurpose("transfer");setScannerTransferIndex(index);setScannerOpen(true);}} notes={notes} onNotesChange={setNotes} onSubmit={transfer}/>}{tab==="ledger"&&<WarehouseLedgerSection ledgers={ledgers} locs={locs} products={products} filterLoc={filterLoc} filterProduct={filterProduct} onFilterLocChange={setFilterLoc} onFilterProductChange={setFilterProduct} onResetFilters={resetLedgerFilters}/>}
  <ProductTraceabilityModal traceProduct={traceProduct} onClose={()=>setTraceProduct(null)} locs={locs} traceLedgers={traceLedgers} traceLocation={traceLocation} setTraceLocation={setTraceLocation} traceFrom={traceFrom} setTraceFrom={setTraceFrom} traceTo={traceTo} setTraceTo={setTraceTo} traceLoading={traceLoading} traceError={traceError}/>
  <CostCorrectionModal key={costProduct?.id??"none"} product={costProduct} role={role} onClose={()=>setCostProduct(null)} onSuccess={notifySuccess}/>
  <PurchaseView
    isTrial={subscriptionStatus==="TRIALING"}
    businessName={businessName}
    businessLogoUrl={businessLogoUrl}
    planId={subscriptionPlan}
    open={purchaseOpen}
    onClose={()=>setPurchaseOpen(false)}
    onSaved={()=>{notifySuccess("Pembelian tersimpan dan saldo stok diperbarui.");
        void load();
      }}/
  >
    <BarcodeScanner
      open={scannerOpen}
      onClose={()=>setScannerOpen(false)}
      onDetected={handleWarehouseScan}/
    >{importOpen&&<ProductImportModal
      onClose={()=>setImportOpen(false)}
      onImported={()=>{notifySuccess("Impor selesai");
              void load();
            }}/
    >}</div>;
    }
