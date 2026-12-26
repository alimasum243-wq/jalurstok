import type { PaymentAccount } from "../types/payment";

export interface ReceiptPdfData {
  businessName: string; businessLogoUrl?: string | null; invoice: string; createdAt: string;
  businessPhone?: string | null; businessAddress?: string | null; verificationToken?: string | null;
  customerName?: string | null; dueDate?: string | null; items: Array<{ name: string; qty: number; price: number }>;
  total: number; payment: string; status?: "LUNAS" | "BELUM LUNAS" | "DIBATALKAN";
  paidAmount?: number | null; remainingAmount?: number | null;
  cashReceived?: number | null; change?: number | null; isTrial?: boolean;
}
const money = (value: number) => "Rp" + Number(value || 0).toLocaleString("id-ID");
const dateWib = (value: string) => {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Tanggal tidak tersedia";
  return new Intl.DateTimeFormat("id-ID", {dateStyle:"long",timeStyle:"short",timeZone:"Asia/Jakarta"}).format(date) + " WIB";
};
import { createVerifiedBadgePng, VERIFIED_BADGE_SVG, VERIFIED_BADGE_THERMAL_SVG } from "./verified-badge";
import { labelPayment } from "./labels";
import { terbilangRupiah } from "./terbilang.mjs";

async function loadImage(url: string): Promise<HTMLImageElement | null> {
  if (!url) return null;
  try {
    const image = new Image(); image.crossOrigin = "anonymous"; image.src = url;
    await new Promise<void>((resolve,reject)=>{image.onload=()=>resolve();image.onerror=()=>reject(new Error("Image load failed"));});
    return image;
  } catch { return null; }
}
async function imageDataUrl(image: HTMLImageElement): Promise<{ dataUrl: string; width: number; height: number } | null> {
  try {
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (width <= 0 || height <= 0 || !Number.isFinite(width) || !Number.isFinite(height)) return null;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(image, 0, 0);
    return { dataUrl: canvas.toDataURL("image/png"), width, height };
  } catch { return null; }
}
type PdfDoc = InstanceType<typeof import("jspdf").jsPDF>;
function renderThermalPdf(data: ReceiptPdfData, doc: PdfDoc, logo: { dataUrl: string; width: number; height: number } | null, badge: string|null): number {
  const W=80,M=5,C=W-M*2,CENTER=W/2; let y=6;
  const centered=(value:string,size:number,bold=false,color="#111827",gap=3)=>{
    doc.setFont("helvetica",bold?"bold":"normal");doc.setFontSize(size);doc.setTextColor(color);
    const lines=doc.splitTextToSize(value,C);doc.text(lines,CENTER,y,{align:"center"});y+=lines.length*size*.42+gap;
  };
  const pair=(label:string,value:string,size=7.5)=>{
    doc.setFont("helvetica","normal");doc.setFontSize(size);doc.setTextColor("#475569");doc.text(label,M,y);
    doc.setFont("helvetica","bold");doc.setTextColor("#111827");
    const lines=doc.splitTextToSize(value,C*.58);doc.text(lines,W-M,y,{align:"right"});
    y+=Math.max(size*.48,lines.length*size*.42)+2;
  };
  const divider=(gap=4)=>{doc.setDrawColor("#cbd5e1");doc.setLineWidth(.25);doc.line(M,y,W-M,y);y+=gap;};
  if (logo) {
    const ratio = logo.width > 0 && logo.height > 0 ? Math.min(22 / logo.width, 14 / logo.height) : 0;
    const w = logo.width * ratio;
    const h = logo.height * ratio;
    if (logo.width > 0 && logo.height > 0 && Number.isFinite(w) && Number.isFinite(h)) {
      try {
        doc.addImage(logo.dataUrl, "PNG", CENTER - w / 2, y, w, h);
        y += h + 3;
      } catch { /* An optional logo must not prevent the receipt PDF from being generated. */ }
    }
  }
  centered(data.businessName,12,true,"#102b5c",2);centered("NOTA PENJUALAN",8,true,"#475569",2);
  if(data.businessAddress)centered(data.businessAddress,7,false,"#475569",1);
  if(data.businessPhone)centered("Telp/WA: "+data.businessPhone,7,false,"#475569",2);
  const thermalStatus=data.status||(data.payment==="CREDIT"?"BELUM LUNAS":"LUNAS");
  divider(4);centered(data.payment==="CREDIT"&&thermalStatus==="BELUM LUNAS"?"KREDIT / BELUM LUNAS":thermalStatus,9,true,thermalStatus==="DIBATALKAN"?"#b91c1c":thermalStatus==="BELUM LUNAS"?"#92400e":"#166534",2);
  pair("No. Nota",data.invoice,8);pair("Tanggal",dateWib(data.createdAt));if(data.customerName)pair("Pembeli",data.customerName);
  divider(4);
  for(const item of data.items){
    doc.setFont("helvetica","bold");doc.setFontSize(8);doc.setTextColor("#111827");
    const nameLines=doc.splitTextToSize(item.name,C);doc.text(nameLines,M,y);y+=nameLines.length*3.6+1.5;
    doc.setFont("helvetica","normal");doc.setFontSize(7.5);doc.setTextColor("#475569");doc.text(item.qty+" × "+money(item.price),M,y);
    doc.setFont("helvetica","bold");doc.setTextColor("#111827");doc.text(money(item.qty*item.price),W-M,y,{align:"right"});y+=4.5;divider(3);
  }
  y+=1;doc.setFillColor("#eff6ff");doc.roundedRect(M,y,C,15,1.5,1.5,"F");
  doc.setFont("helvetica","bold");doc.setFontSize(9);doc.setTextColor("#102b5c");doc.text("TOTAL AKHIR",M+3,y+5.5);
  doc.setFontSize(12);doc.text(money(data.total),W-M-3,y+11,{align:"right"});y+=19;
  pair("Pembayaran",labelPayment(data.payment));
  if(data.payment==="CREDIT"){if(data.dueDate)pair("Jatuh tempo",new Date(data.dueDate+"T00:00:00").toLocaleDateString("id-ID"));const paid=Math.max(0,Number(data.paidAmount??0)||0),remaining=data.remainingAmount!=null?Math.max(0,Number(data.remainingAmount)||0):Math.max(0,Number(data.total||0)-paid);pair("Sudah dibayar",money(paid));pair("Sisa piutang",money(remaining));}
  if(data.payment==="CASH"&&data.cashReceived!=null)pair("Uang diterima",money(data.cashReceived));
  if(data.payment==="CASH"&&data.change!=null)pair("Kembalian",money(data.change));
  divider(5);centered("Terima kasih atas kepercayaan Anda.",8,true,"#334155",2);
  if(data.isTrial && badge){const bw=42,bh=bw*120/360;doc.addImage(badge,"PNG",CENTER-bw/2,y,bw,bh);y+=bh+4;}
  centered("Dicatat rapi dengan JalurStok · jalurstok.my.id",5.2,false,"#94a3b8",1);
  return y+5;
}
export async function generateReceiptPdf(data:ReceiptPdfData):Promise<File>{
  const {jsPDF}=await import("jspdf");const image=data.businessLogoUrl?await loadImage(data.businessLogoUrl):null;
  const logo=image?await imageDataUrl(image):null;
  const badge = data.isTrial ? await createVerifiedBadgePng(3).catch(() => null) : null;
  const measure=new jsPDF({orientation:"portrait",unit:"mm",format:[80,1000],compress:true});
  const height=Math.max(90,Math.ceil(renderThermalPdf(data,measure,logo,badge)*10)/10);
  const doc=new jsPDF({orientation:"portrait",unit:"mm",format:[80,height],compress:true});
  renderThermalPdf(data,doc,logo,badge);
  const safe=data.invoice.replace(/[^a-zA-Z0-9_-]/g,"-");
  return new File([doc.output("blob")],"Nota-"+safe+".pdf",{type:"application/pdf"});
}
export function downloadReceiptPdf(file:File):void{
  const url=URL.createObjectURL(file),a=document.createElement("a");a.href=url;a.download=file.name;document.body.appendChild(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),30000);
}
export async function shareReceiptPdf(file:File,onFallback:()=>void,shareText="Berikut nota resmi dari usaha Anda."):Promise<void>{
  const nav=navigator as Navigator&{canShare?:(data:ShareData)=>boolean};
  if(typeof nav.share==="function"&&typeof nav.canShare==="function"&&nav.canShare({files:[file]})){
    try{await nav.share({files:[file],title:file.name,text:shareText});return;}catch(error){if(error instanceof DOMException&&error.name==="AbortError")return;}
  }
  downloadReceiptPdf(file);onFallback();
}
function escapeHtml(value:string):string{return value.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]||c));}
function safeLogoUrl(value:string|null|undefined):string|null{if(!value)return null;try{const parsed=new URL(value,window.location.origin);return parsed.protocol==="https:"||parsed.protocol==="http:"?parsed.href:null;}catch{return null;}}
function verificationOrigin():string{return typeof window!=="undefined"&&window.location?.origin?window.location.origin:"https://jalurstok.my.id";}
async function waitForImages(doc:Document):Promise<void>{
  await Promise.all(Array.from(doc.images,img=>img.complete?Promise.resolve():new Promise<void>(resolve=>{img.onload=()=>resolve();img.onerror=()=>resolve();})));
}
export async function printReceipt(data:ReceiptPdfData,popupWindow?:Window):Promise<void>{
  const popup=popupWindow??window.open("","_blank","width=420,height=720");
  if(!popup)throw new Error("Jendela cetak diblokir browser. Izinkan pop-up untuk mencetak nota.");
  const rows=data.items.map(item=>'<div class="item"><div class="name">'+escapeHtml(item.name)+'</div><div class="line"><span>'+item.qty+' × '+money(item.price)+'</span><strong>'+money(item.qty*item.price)+'</strong></div></div>').join("");
  const safeLogo=safeLogoUrl(data.businessLogoUrl);
  const logo=safeLogo?'<img class="logo" src="'+escapeHtml(safeLogo)+'" alt="">':"";
  const identity=[data.businessAddress,data.businessPhone?"Telp/WA: "+data.businessPhone:""].filter((v):v is string=>Boolean(v)).map(v=>'<div class="muted">'+escapeHtml(v)+'</div>').join("");
  const status=data.status||(data.payment==="CREDIT"?"BELUM LUNAS":"LUNAS"),trial=data.isTrial?VERIFIED_BADGE_THERMAL_SVG:"";
  popup.document.open();
  popup.document.write('<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Nota '+escapeHtml(data.invoice)+'</title><style>'+
  '@page{size:80mm auto;margin:0}*{box-sizing:border-box}body{width:80mm;margin:0;padding:5mm;color:#111827;font:12px/1.45 Arial,sans-serif}'+
  'header{text-align:center;border-bottom:1px dashed #64748b;padding-bottom:10px;margin-bottom:10px}.logo{max-width:48mm;max-height:22mm;object-fit:contain;margin:0 auto 8px;display:block}'+
  'h1,.muted,.meta,.name,.total,.verification span{overflow-wrap:anywhere}h1{font-size:16px;margin:0 0 4px}.muted{color:#475569;font-size:10px}.meta{border-bottom:1px dashed #64748b;padding-bottom:8px;margin-bottom:8px}'+
  '.item{padding:7px 0;border-bottom:1px dotted #cbd5e1}.name{font-weight:600;margin-bottom:3px}.line{display:flex;justify-content:space-between;gap:8px;font-size:11px}'+
  '.total{display:flex;justify-content:space-between;gap:8px;font-weight:700;font-size:15px;border-top:1px dashed #111827;padding-top:9px;margin-top:10px}footer{text-align:center;border-top:1px dashed #64748b;margin-top:14px;padding-top:10px;font-size:10px}'+
  '.paid,.unpaid,.cancelled{display:inline-block;font-weight:700;padding:3px 10px;border-radius:99px;margin:6px}.paid{background:#dcfce7;color:#166534}.unpaid{background:#fef3c7;color:#92400e}.cancelled{background:#fee2e2;color:#991b1b}'+
  '.trial-badge{display:block;margin:8px auto 0}.trial-badge svg{display:block;width:42mm;height:auto;margin:0 auto}@media screen{body{margin:12px auto;box-shadow:0 2px 16px #0002}}@media print{html,body{width:80mm;margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}}'+
  '</style></head><body><header>'+logo+'<h1>'+escapeHtml(data.businessName)+'</h1>'+identity+'<div>NOTA PENJUALAN</div><span class="'+(status==="DIBATALKAN"?"cancelled":status==="BELUM LUNAS"?"unpaid":"paid")+'">'+escapeHtml(data.payment==="CREDIT"&&status==="BELUM LUNAS"?"KREDIT / BELUM LUNAS":status)+'</span></header>'+
  '<div class="meta"><div>No. Nota: '+escapeHtml(data.invoice)+'</div><div>Tanggal: '+escapeHtml(dateWib(data.createdAt))+'</div>'+(data.customerName?'<div>Pelanggan: '+escapeHtml(data.customerName)+'</div>':"")+'</div>'+
  rows+'<div class="total"><span>TOTAL AKHIR</span><span>'+money(data.total)+'</span></div><p>Metode: '+(labelPayment(data.payment))+'</p>'+
  (data.payment==="CASH"&&data.cashReceived!=null?'<p>Uang diterima: '+money(data.cashReceived)+'<br>Kembalian: '+money(data.change??0)+'</p>':"")+
  (data.payment==="CREDIT"?(function(){const paid=Math.max(0,Number(data.paidAmount??0)||0),remaining=data.remainingAmount!=null?Math.max(0,Number(data.remainingAmount)||0):Math.max(0,Number(data.total||0)-paid),due=data.dueDate?'Jatuh tempo: '+escapeHtml(new Date(data.dueDate+"T00:00:00").toLocaleDateString("id-ID"))+'<br>':"";return '<p>'+due+'Sudah dibayar: '+money(paid)+'<br>Sisa piutang: '+money(remaining)+'</p>';})():"")+
  '<footer>Terima kasih atas kepercayaan Anda.<div class="brand-footer">Dicatat rapi dengan JalurStok · jalurstok.my.id</div>'+(trial?'<div class="trial-badge">'+trial+'</div>':"")+'</footer></body></html>');
  popup.document.close();await waitForImages(popup.document);await new Promise<void>(resolve=>popup.setTimeout(resolve,150));popup.focus();popup.print();
}


export interface CreditInvoicePdfData {
  businessName:string; businessLogoUrl?:string|null; businessPhone?:string|null; businessAddress?:string|null;
  invoice:string; createdAt:string; customerName:string; dueDate?:string|null;
  items:Array<{name:string;qty:number;price:number;unit?:string|null}>;
  total:number; paidAmount:number;
  paymentAccounts?:Array<Omit<PaymentAccount, "id"> & { id?: string }>;
  paymentNote?:string|null; verificationToken?:string|null;
}
function creditDate(value:string|null|undefined):string {
 if(!value)return "—";
 const date=new Date(value);
 if(!Number.isFinite(date.getTime()))return "Tanggal tidak tersedia";
 return new Intl.DateTimeFormat("id-ID",{dateStyle:"long",timeZone:"Asia/Jakarta"}).format(date)+(value.includes("T")?" WIB":"");
}
function renderCreditInvoicePdf(data:CreditInvoicePdfData,doc:PdfDoc,logo:{dataUrl:string;width:number;height:number}|null):void {
 const W=210,M=14,R=W-M,C=W-M*2,BOTTOM=276,navy="#102B5C",teal="#0D9488",ink="#172033",muted="#64748B";
 const moneyA4=(n:number)=>"Rp "+Math.max(0,Number(n)||0).toLocaleString("id-ID");
 const rule=(y:number)=>{doc.setDrawColor("#D8E0EA");doc.setLineWidth(.25);doc.line(M,y,R,y);};
 let y=15;
 if(logo){const s=Math.min(28/logo.width,22/logo.height),w=logo.width*s,h=logo.height*s;if(w>0&&h>0&&Number.isFinite(w)&&Number.isFinite(h)){try{doc.addImage(logo.dataUrl,"PNG",M,y,w,h);}catch{/* Optional logo. */}}}
 const identityX=M+(logo?34:0);
 doc.setFont("helvetica","bold");doc.setFontSize(13);doc.setTextColor(navy);doc.text(doc.splitTextToSize(data.businessName||"Nama Usaha",112),identityX,y+5);
 const contact=[data.businessPhone,data.businessAddress].filter(Boolean).join(" • ");
 if(contact){doc.setFont("helvetica","normal");doc.setFontSize(8.5);doc.setTextColor(muted);doc.text(doc.splitTextToSize(contact,116),identityX,y+11);}
 doc.setFont("helvetica","bold");doc.setFontSize(8);doc.setTextColor(navy);const stokWidth=doc.getTextWidth("Stok");doc.text("Jalur",R-stokWidth,y+5,{align:"right"});doc.setTextColor(teal);doc.text("Stok",R,y+5,{align:"right"});
 doc.setFont("helvetica","normal");doc.setFontSize(7);doc.setTextColor(muted);doc.text("Stok Terlacak, Usaha Tenang.",R,y+10,{align:"right"});
 y=45;rule(y);doc.setFont("helvetica","bold");doc.setFontSize(17);doc.setTextColor(navy);doc.text("DETAIL PENJUALAN",W/2,y+11,{align:"center"});y+=23;
 doc.setFont("helvetica","bold");doc.setFontSize(9);doc.setTextColor(muted);doc.text("Pihak",M,y);
 doc.setFont("helvetica","normal");doc.setFontSize(11);doc.setTextColor(ink);doc.text(doc.splitTextToSize(data.customerName||"Pelanggan",82),M,y+7);
 const metaX=112,metaW=84,meta=[["No. Faktur",data.invoice],["Tanggal Faktur",creditDate(data.createdAt)],["Metode Pembayaran","Kredit"],...(data.dueDate?[["Jatuh Tempo",creditDate(data.dueDate)]]:[])];
 let my=y;for(const [label,value] of meta){doc.setFont("helvetica","normal");doc.setFontSize(8);doc.setTextColor(muted);doc.text(label,metaX,my);doc.setFont("helvetica","bold");doc.setFontSize(8.5);doc.setTextColor(ink);const lines=doc.splitTextToSize(String(value),metaW);doc.text(lines,R,my,{align:"right"});my+=Math.max(6,lines.length*4.2);}
 y=Math.max(y+24,my+3);
 const col={no:M+2,name:M+14,qty:M+111,price:M+145,amount:R-3};
 const tableHead=()=>{doc.setFillColor(teal);doc.roundedRect(M,y,C,9,1.2,1.2,"F");doc.setFont("helvetica","bold");doc.setFontSize(8);doc.setTextColor("#FFFFFF");doc.text("No",col.no,y+5.8);doc.text("Nama",col.name,y+5.8);doc.text("Qty",col.qty,y+5.8,{align:"right"});doc.text("Harga",col.price,y+5.8,{align:"right"});doc.text("Jumlah",col.amount,y+5.8,{align:"right"});y+=9;};
 tableHead();const items=data.items.length?data.items:[{name:data.invoice,qty:1,price:data.total,unit:null}];
 items.forEach((item,i)=>{doc.setFont("helvetica","normal");doc.setFontSize(8.5);const nameLines=doc.splitTextToSize(item.name||"Item",88),h=Math.max(9,nameLines.length*4.2+3);if(y+h>BOTTOM){doc.addPage();y=18;tableHead();}doc.setTextColor(muted);doc.text(String(i+1),col.no,y+5.8);doc.setTextColor(ink);doc.text(nameLines,col.name,y+5.8);doc.text(item.qty.toLocaleString("id-ID")+(item.unit?" "+item.unit:""),col.qty,y+5.8,{align:"right"});doc.text(moneyA4(item.price),col.price,y+5.8,{align:"right"});doc.setFont("helvetica","bold");doc.text(moneyA4(item.qty*item.price),col.amount,y+5.8,{align:"right"});y+=h;rule(y);});
 y+=8;const accounts=(data.paymentAccounts??[]).filter(a=>a.active&&a.type==="BANK"),leftX=M,leftW=108,rightX=130,rightW=66;
 if(y+50>BOTTOM){doc.addPage();y=18;}const top=y;
 doc.setFont("helvetica","bold");doc.setFontSize(8.5);doc.setTextColor(teal);doc.text("Terbilang",leftX,top+4);
 doc.setFont("helvetica","normal");doc.setFontSize(8);doc.setTextColor(ink);const words=doc.splitTextToSize(terbilangRupiah(data.total),leftW);doc.text(words,leftX,top+10);
 let by=top+17+words.length*4;doc.setFont("helvetica","bold");doc.setFontSize(8.5);doc.setTextColor(teal);doc.text("Bank Detail",leftX,by);by+=5;
 doc.setFont("helvetica","normal");doc.setFontSize(7.5);doc.setTextColor(ink);
 const bankLines=accounts.length?accounts.flatMap(a=>[a.provider+" · "+a.account_name,"No. Akun: "+a.account_number]):["Belum ada rekening bank aktif."];
 if(data.paymentNote?.trim())bankLines.push("Catatan: "+data.paymentNote.trim());
 for(const value of bankLines){const wrapped=doc.splitTextToSize(value,leftW);if(by+wrapped.length*3.8>BOTTOM){doc.addPage();by=18;doc.setFont("helvetica","bold");doc.setFontSize(8.5);doc.setTextColor(teal);doc.text("Bank Detail (lanjutan)",leftX,by);by+=6;doc.setFont("helvetica","normal");doc.setFontSize(7.5);doc.setTextColor(ink);}doc.text(wrapped,leftX,by);by+=wrapped.length*3.8+1.2;}
 const total=Math.max(0,Number(data.total)||0),paid=Math.max(0,Number(data.paidAmount)||0),remaining=Math.max(0,total-paid);
 const summary:Array<[string,string,boolean]>=[["Subtotal",moneyA4(total),false],["Jumlah Total",moneyA4(total),true],["Jumlah Diterima",moneyA4(paid),false]];let sy=top+5;
 for(const [label,value,strong] of summary){doc.setFont("helvetica",strong?"bold":"normal");doc.setFontSize(8.5);doc.setTextColor(ink);doc.text(label,rightX,sy);doc.text(value,rightX+rightW,sy,{align:"right"});sy+=8;}
 doc.setDrawColor(teal);doc.setLineWidth(.5);doc.line(rightX,sy-3,rightX+rightW,sy-3);doc.setFont("helvetica","bold");doc.setFontSize(10.5);doc.setTextColor(navy);doc.text("Sisa Tagihan",rightX,sy+5);doc.setFontSize(moneyA4(remaining).length>=14?12:14);doc.setTextColor(teal);doc.text(moneyA4(remaining),rightX+rightW,sy+5,{align:"right"});
 const pages=doc.getNumberOfPages();for(let p=1;p<=pages;p++){doc.setPage(p);doc.setFont("helvetica","normal");doc.setFontSize(7);doc.setTextColor(muted);doc.text("Dicatat rapi dengan JalurStok · jalurstok.my.id",M,289);doc.text("Halaman "+p+" / "+pages,R,289,{align:"right"});}
 if(data.verificationToken){const url=verificationOrigin()+"/cek-"+"nota/"+encodeURIComponent(data.verificationToken);doc.setPage(pages);doc.setFont("helvetica","normal");doc.setFontSize(7);doc.setTextColor(teal);doc.textWithLink("Verifikasi nota: "+url,M,284,{url});}
}
export async function generateCreditInvoicePdf(data:CreditInvoicePdfData):Promise<File>{
 const {jsPDF}=await import("jspdf");const image=data.businessLogoUrl?await loadImage(data.businessLogoUrl):null;const logo=image?await imageDataUrl(image):null;
 const doc=new jsPDF({orientation:"portrait",unit:"mm",format:"a4",compress:true});renderCreditInvoicePdf(data,doc,logo);
 const safe=data.invoice.replace(/[^a-zA-Z0-9_-]/g,"-");return new File([doc.output("blob")],"Faktur-Kredit-"+safe+".pdf",{type:"application/pdf"});
}
