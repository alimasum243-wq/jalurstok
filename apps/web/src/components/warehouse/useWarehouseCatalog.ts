import { useCallback, useState } from "react";
import type { Product } from "../PosView";
import { apiFetch } from "../../lib/api";
type CatalogOptions={businessName:string;businessLogoUrl:string|null;businessPhone:string|null;businessAddress:string|null;subscriptionStatus:string;onError:(message:string)=>void;onSuccess:(message:string)=>void};
export function useWarehouseCatalog({businessName,businessLogoUrl,businessPhone,businessAddress,subscriptionStatus,onError,onSuccess}:CatalogOptions){
 const [catalogBusy,setCatalogBusy]=useState(false);
 const makeCatalogPdf=useCallback(async()=>{
  const {generateCatalogPdf}=await import("../../lib/catalog-pdf");const allProducts:Product[]=[];
  for(let page=1;page<=100;page++){const result=await apiFetch<{data:Product[];message?:string}>("/api/products?limit=1000&page="+page);if(!result.ok)throw new Error(result.data.message||"Gagal memuat seluruh produk aktif.");const rows=result.data.data??[];allProducts.push(...rows);if(rows.length<1000)break;if(page===100)throw new Error("Jumlah produk melebihi batas aman untuk satu katalog PDF.");}
  return generateCatalogPdf({businessName,businessLogoUrl,businessPhone,businessAddress,isTrial:subscriptionStatus==="TRIALING",products:allProducts.filter(product=>product.is_active!==false).map(product=>({sku:product.sku,name:product.name,brand:product.brand??null,unit:product.base_unit,retailPrice:Number(product.retail_price),wholesalePrice:product.wholesale_price==null?null:Number(product.wholesale_price),wholesaleMinQty:product.wholesale_min_qty==null?null:Number(product.wholesale_min_qty)}))});
 },[businessName,businessLogoUrl,businessPhone,businessAddress,subscriptionStatus]);
 const downloadCatalog=useCallback(async()=>{if(catalogBusy)return;setCatalogBusy(true);onError("");try{const {downloadCatalogPdf}=await import("../../lib/catalog-pdf");downloadCatalogPdf(await makeCatalogPdf());onSuccess("Katalog harga PDF berhasil dibuat.");}catch{onError("Katalog PDF gagal dibuat. Coba kembali.");}finally{setCatalogBusy(false);}},[catalogBusy,makeCatalogPdf,onError,onSuccess]);
 const shareCatalog=useCallback(async()=>{if(catalogBusy)return;setCatalogBusy(true);onError("");try{const {shareCatalogPdf}=await import("../../lib/catalog-pdf");await shareCatalogPdf(await makeCatalogPdf(),businessName,()=>onSuccess("PDF katalog berhasil diunduh. Teks promosi JalurStok siap ditempel ke WhatsApp pembeli."));}catch{onError("Katalog PDF gagal dibuat. Coba kembali.");}finally{setCatalogBusy(false);}},[catalogBusy,makeCatalogPdf,businessName,onError,onSuccess]);
 return {catalogBusy,downloadCatalog,shareCatalog};
}
