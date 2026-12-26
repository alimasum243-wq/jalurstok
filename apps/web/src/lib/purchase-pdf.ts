import { createVerifiedBadgePng } from "./verified-badge";
export interface PurchasePdfItem { id:string; product_id:string; qty_base:number; qty_received_base:number; unit_cost_base:number|null; product?:{name:string;sku:string}|null; }
export interface PurchasePdfRecord { id:string; supplier_invoice:string|null; total_cost:number; shipping_cost?:number; shipping_cost_locked_at?:string|null; created_at:string; status:string; expected_date:string|null; received_at:string|null; supplier?:{name:string}|null; location?:{name:string}|null; items:PurchasePdfItem[]; }
export interface PurchasePdfData { purchase:PurchasePdfRecord; businessName?:string; businessLogoUrl?:string|null; isTrial?:boolean; }
type PdfDoc=InstanceType<typeof import("jspdf").jsPDF>;
const money=(v:number)=>"Rp"+Number(v||0).toLocaleString("id-ID",{maximumFractionDigits:2});
const date=(v:string|null|undefined)=>{if(!v)return "—";const d=new Date(v.length===10?v+"T00:00:00":v);return Number.isFinite(d.getTime())?new Intl.DateTimeFormat("id-ID",{dateStyle:"long",timeZone:"Asia/Jakarta"}).format(d):"—";};
const statusLabel=(s:string)=>({ORDERED:"Dipesan",PARTIAL:"Diterima Sebagian",RECEIVED:"Selesai",CANCELLED:"Dibatalkan",DRAFT:"Draft"}[s]??s);
async function loadLogo(url?:string|null):Promise<string|null>{if(!url)return null;try{const image=new Image();image.crossOrigin="anonymous";image.src=url;await new Promise<void>((resolve,reject)=>{image.onload=()=>resolve();image.onerror=()=>reject(new Error("logo"));});const canvas=document.createElement("canvas");canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;const ctx=canvas.getContext("2d");if(!ctx)return null;ctx.drawImage(image,0,0);return canvas.toDataURL("image/png");}catch{return null;}}
function addText(doc:PdfDoc,value:string,x:number,y:number,max:number,size=9,bold=false):number{doc.setFont("helvetica",bold?"bold":"normal");doc.setFontSize(size);doc.setTextColor("#1e293b");const lines=doc.splitTextToSize(value,max);doc.text(lines,x,y);return y+lines.length*(size*.42)+1.5;}
async function buildPdf(data:PurchasePdfData,kind:"po"|"grn"):Promise<File>{
 const {jsPDF}=await import("jspdf");const doc=new jsPDF({orientation:"portrait",unit:"mm",format:"a4",compress:true});
 const p=data.purchase,w=doc.internal.pageSize.getWidth(),left=14,right=w-14,content=right-left,logo=await loadLogo(data.businessLogoUrl);let y=16;
 if(logo){try{doc.addImage(logo,"PNG",left,y,30,12,"business-logo","FAST");}catch{/* Optional logo. */}}
 doc.setFont("helvetica","bold");doc.setFontSize(17);doc.setTextColor("#102b5c");doc.text(data.businessName?.trim()||"Dokumen Pembelian",logo?left+36:left,y+8);y+=22;
 doc.setDrawColor("#cbd5e1");doc.setLineWidth(.4);doc.line(left,y,right,y);y+=10;
 doc.setFont("helvetica","bold");doc.setFontSize(15);doc.setTextColor("#102b5c");doc.text(kind==="po"?"SURAT PESANAN PEMBELIAN":"BUKTI TERIMA BARANG (GRN)",left,y);y+=9;
 const ref="PO-"+p.id.slice(0,8).toUpperCase();y=addText(doc,"Referensi: "+ref,left,y,content,10,true);y=addText(doc,"Tanggal: "+date(p.created_at)+"    Status: "+statusLabel(p.status),left,y,content);y=addText(doc,"Lokasi tujuan: "+(p.location?.name??"—"),left,y,content);y=addText(doc,"Pemasok: "+(p.supplier?.name??"Tanpa pemasok"),left,y,content);
 if(p.supplier_invoice)y=addText(doc,"Faktur pemasok: "+p.supplier_invoice,left,y,content);if(p.expected_date)y=addText(doc,"Perkiraan tiba: "+date(p.expected_date),left,y,content);if(kind==="grn"&&p.received_at)y=addText(doc,"Penerimaan terakhir: "+date(p.received_at),left,y,content);
 y+=3;const cols=kind==="po"?[left,left+91,left+122,left+151]:[left,left+86,left+124,left+151];const headers=kind==="po"?["Produk / SKU","Qty dasar","Harga beli","Subtotal"]:["Produk / SKU","Dipesan","Diterima","Harga / unit"];
 doc.setFillColor("#eff6ff");doc.rect(left,y-5,content,9,"F");doc.setFont("helvetica","bold");doc.setFontSize(8);doc.setTextColor("#102b5c");headers.forEach((h,i)=>doc.text(h,cols[i]+(i===0?2:0),y,{align:i===0?"left":"right"}));y+=9;
 const ensure=(height:number)=>{if(y+height>270){doc.addPage();y=18;}};
 for(const item of p.items??[]){const lines=doc.splitTextToSize((item.product?.name??"Produk")+"\nSKU: "+(item.product?.sku??"—"),kind==="po"?82:77);const rowH=Math.max(10,lines.length*4+4);ensure(rowH);doc.setDrawColor("#e2e8f0");doc.line(left,y+3,right,y+3);doc.setFont("helvetica","normal");doc.setFontSize(8);doc.setTextColor("#1e293b");doc.text(lines,left+2,y);
  if(kind==="po"){const qty=Number(item.qty_base)||0,cost=item.unit_cost_base==null?null:Number(item.unit_cost_base);doc.text(qty.toLocaleString("id-ID"),cols[1],y,{align:"right"});doc.text(cost==null?"—":money(cost),cols[2],y,{align:"right"});doc.text(cost==null?"—":money(cost*qty),cols[3],y,{align:"right"});}
  else{doc.text((Number(item.qty_base)||0).toLocaleString("id-ID"),cols[1],y,{align:"right"});doc.text((Number(item.qty_received_base)||0).toLocaleString("id-ID"),cols[2],y,{align:"right"});doc.text(item.unit_cost_base==null?"—":money(Number(item.unit_cost_base)),cols[3],y,{align:"right"});}y+=rowH;
 }
 y+=5;ensure(38);const shipping=Math.max(0,Number(p.shipping_cost)||0);if(shipping>0)y=addText(doc,"Ongkos kirim: "+money(shipping)+(kind==="grn"&&p.shipping_cost_locked_at?" (TERKUNCI)":""),right,y,content,9,true);
 if(kind==="grn"){const ordered=p.items.reduce((s,x)=>s+(Number(x.qty_base)||0),0),received=p.items.reduce((s,x)=>s+(Number(x.qty_received_base)||0),0);y=addText(doc,"Total qty dipesan: "+ordered.toLocaleString("id-ID")+"    Total qty diterima: "+received.toLocaleString("id-ID"),left,y,content,9,true);y=addText(doc,"Total landed cost: "+money(Number(p.total_cost)||0),right,y,content,12,true);}
 else y=addText(doc,"Estimasi total: "+money(Number(p.total_cost)||0),right,y,content,12,true);
 if(data.isTrial){try{const badge=await createVerifiedBadgePng(3);doc.addImage(badge,"PNG",w/2-27,278,54,18);}catch{/* Optional Trial seal. */}}
 doc.setFont("helvetica","normal");doc.setFontSize(7);doc.setTextColor("#64748b");doc.text("JalurStok · jalurstok.my.id",w/2,292,{align:"center"});
 const suffix=kind==="po"?"PO":"GRN";return new File([doc.output("blob")],suffix+"-"+ref+".pdf",{type:"application/pdf"});
}
export function generatePurchaseOrderPdf(data:PurchasePdfData):Promise<File>{return buildPdf(data,"po");}
export function generateGoodsReceiptPdf(data:PurchasePdfData):Promise<File>{return buildPdf(data,"grn");}
export function downloadPurchasePdf(file:File):void{const url=URL.createObjectURL(file),a=document.createElement("a");a.href=url;a.download=file.name;a.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000);}
export async function sharePurchaseOrderPdf(data:PurchasePdfData):Promise<void>{const file=await generatePurchaseOrderPdf(data),message="Surat PO "+file.name+" dari "+(data.businessName||"JalurStok")+". Silakan lampirkan PDF ini.";if(typeof navigator!=="undefined"&&navigator.share&&navigator.canShare?.({files:[file]})){await navigator.share({files:[file],title:"Surat Pesanan Pembelian",text:message});return;}downloadPurchasePdf(file);window.open("https://wa.me/?text="+encodeURIComponent(message+" File PDF telah diunduh; lampirkan file tersebut di WhatsApp."),"_blank","noopener,noreferrer");}
