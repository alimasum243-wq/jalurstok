export interface ReceiptPdfData {
  businessName: string; businessLogoUrl?: string | null; invoice: string; createdAt: string;
  businessPhone?: string | null; businessAddress?: string | null; verificationToken?: string | null;
  customerName?: string | null; items: Array<{ name: string; qty: number; price: number }>;
  total: number; payment: string; status?: "LUNAS" | "DIBATALKAN";
  cashReceived?: number | null; change?: number | null; isTrial?: boolean;
}
const money = (value: number) => "Rp" + Number(value || 0).toLocaleString("id-ID");
const dateWib = (value: string) => new Intl.DateTimeFormat("id-ID", {dateStyle:"long",timeStyle:"short",timeZone:"Asia/Jakarta"}).format(new Date(value)) + " WIB";

async function loadImage(url: string): Promise<HTMLImageElement | null> {
  if (!url) return null;
  try {
    const image = new Image(); image.crossOrigin = "anonymous"; image.src = url;
    await new Promise<void>((resolve,reject)=>{image.onload=()=>resolve();image.onerror=()=>reject(new Error("Image load failed"));});
    return image;
  } catch { return null; }
}
async function imageDataUrl(image: HTMLImageElement): Promise<string | null> {
  try {
    const canvas=document.createElement("canvas"); canvas.width=image.naturalWidth||image.width; canvas.height=image.naturalHeight||image.height;
    const context=canvas.getContext("2d"); if(!context)return null; context.drawImage(image,0,0); return canvas.toDataURL("image/png");
  } catch { return null; }
}
async function invoiceBarcode(invoice: string): Promise<string | null> {
  try {
    const barcodeModule=await import("jsbarcode") as unknown as {default?:(element:HTMLCanvasElement,value:string,options:{format:string;displayValue:boolean;font:string;fontSize:number;height:number;width:number;margin:number;textMargin:number})=>void};
    const JsBarcode=barcodeModule.default;
    if(!JsBarcode)throw new Error("JsBarcode tidak tersedia");
    const canvas=document.createElement("canvas");
    JsBarcode(canvas,invoice.slice(0,80),{format:"CODE128",displayValue:true,font:"Arial",fontSize:11,height:38,width:1.25,margin:2,textMargin:3});
    return canvas.toDataURL("image/png");
  } catch { return null; }
}
type PdfDoc = InstanceType<typeof import("jspdf").jsPDF>;
function renderThermalPdf(data: ReceiptPdfData, doc: PdfDoc, logo: string|null, trialLogo: string|null, barcode: string|null): number {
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
  if(logo){const img=new Image();img.src=logo;const ratio=Math.min(22/img.width,14/img.height),w=img.width*ratio,h=img.height*ratio;doc.addImage(logo,"PNG",CENTER-w/2,y,w,h);y+=h+3;}
  centered(data.businessName,12,true,"#102b5c",2);centered("NOTA PENJUALAN",8,true,"#475569",2);
  if(data.businessAddress)centered(data.businessAddress,7,false,"#475569",1);
  if(data.businessPhone)centered("Telp/WA: "+data.businessPhone,7,false,"#475569",2);
  if(data.isTrial)centered("SALINAN UJI COBA · TRIAL",7,true,"#94a3b8",2);
  divider(4);centered(data.status||"LUNAS",9,true,data.status==="DIBATALKAN"?"#b91c1c":"#166534",2);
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
  pair("Pembayaran",data.payment==="CASH"?"Tunai":"Non-Tunai");
  if(data.payment==="CASH"&&data.cashReceived!=null)pair("Uang diterima",money(data.cashReceived));
  if(data.payment==="CASH"&&data.change!=null)pair("Kembalian",money(data.change));
  divider(5);centered("Terima kasih atas kepercayaan Anda.",8,true,"#334155",2);
  centered("Nota resmi dari "+data.businessName+".",7,false,"#64748b",2);
  if(data.isTrial){
    if(trialLogo)doc.addImage(trialLogo,"PNG",CENTER-2, y-1,4,4);
    y+=4;
    centered("Dibuat dengan JalurStok · jalurstok.my.id",6.5,true,"#64748b",3);
  }
  if(barcode){doc.addImage(barcode,"PNG",CENTER-31,y,62,15);y+=17;}
  else centered("BARCODE NOMOR NOTA: "+data.invoice,7,true,"#111827",2);
  centered("BARCODE NOMOR NOTA · BUKAN KODE PEMBAYARAN",6,true,"#475569",2);
  if(data.verificationToken){centered("Cek keaslian nota:",7,true,"#102b5c",1);centered("jalurstok.my.id/cek-nota/"+data.verificationToken,6.5,false,"#334155",4);}
  return y+5;
}
export async function generateReceiptPdf(data:ReceiptPdfData):Promise<File>{
  const {jsPDF}=await import("jspdf");const image=data.businessLogoUrl?await loadImage(data.businessLogoUrl):null;
  const logo=image?await imageDataUrl(image):null;
  const trialImage=data.isTrial?await loadImage("/icon-192.png"):null;
  const trialLogo=trialImage?await imageDataUrl(trialImage):null;
  const barcode=await invoiceBarcode(data.invoice);
  const measure=new jsPDF({orientation:"portrait",unit:"mm",format:[80,1000],compress:true});
  const height=Math.max(90,Math.ceil(renderThermalPdf(data,measure,logo,trialLogo,barcode)*10)/10);
  const doc=new jsPDF({orientation:"portrait",unit:"mm",format:[80,height],compress:true});
  renderThermalPdf(data,doc,logo,trialLogo,barcode);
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
async function waitForImages(doc:Document):Promise<void>{
  await Promise.all(Array.from(doc.images,img=>img.complete?Promise.resolve():new Promise<void>(resolve=>{img.onload=()=>resolve();img.onerror=()=>resolve();})));
}
export async function printReceipt(data:ReceiptPdfData,popupWindow?:Window):Promise<void>{
  const popup=popupWindow??window.open("","_blank","width=420,height=720");
  if(!popup)throw new Error("Jendela cetak diblokir browser. Izinkan pop-up untuk mencetak nota.");
  const barcode=await invoiceBarcode(data.invoice);
  const rows=data.items.map(item=>'<div class="item"><div class="name">'+escapeHtml(item.name)+'</div><div class="line"><span>'+item.qty+' × '+money(item.price)+'</span><strong>'+money(item.qty*item.price)+'</strong></div></div>').join("");
  const logo=data.businessLogoUrl?'<img class="logo" src="'+escapeHtml(data.businessLogoUrl)+'" alt="">':"";
  const identity=[data.businessAddress,data.businessPhone?"Telp/WA: "+data.businessPhone:""].filter((v):v is string=>Boolean(v)).map(v=>'<div class="muted">'+escapeHtml(v)+'</div>').join("");
  const status=data.status||"LUNAS",trial=data.isTrial?'<div class="trial"><img src="/icon-192.png" alt="JalurStok"><span>Dibuat dengan JalurStok · jalurstok.my.id</span></div>':"";
  const barcodeHtml=barcode?'<img class="barcode" src="'+barcode+'" alt="Barcode nomor nota '+escapeHtml(data.invoice)+'">':'<div class="barcode-fallback">BARCODE NOMOR NOTA: '+escapeHtml(data.invoice)+'</div>';
  const verification=data.verificationToken?'<div class="verification"><strong>Cek keaslian nota</strong><span>jalurstok.my.id/cek-nota/'+escapeHtml(data.verificationToken)+'</span></div>':"";
  popup.document.open();
  popup.document.write('<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Nota '+escapeHtml(data.invoice)+'</title><style>'+
  '@page{size:80mm auto;margin:0}*{box-sizing:border-box}body{width:80mm;margin:0;padding:5mm;color:#111827;font:12px/1.45 Arial,sans-serif}'+
  'header{text-align:center;border-bottom:1px dashed #64748b;padding-bottom:10px;margin-bottom:10px}.logo{max-width:48mm;max-height:22mm;object-fit:contain;margin:0 auto 8px;display:block}'+
  'h1,.muted,.meta,.name,.total,.verification span{overflow-wrap:anywhere}h1{font-size:16px;margin:0 0 4px}.muted{color:#475569;font-size:10px}.meta{border-bottom:1px dashed #64748b;padding-bottom:8px;margin-bottom:8px}'+
  '.item{padding:7px 0;border-bottom:1px dotted #cbd5e1}.name{font-weight:600;margin-bottom:3px}.line{display:flex;justify-content:space-between;gap:8px;font-size:11px}'+
  '.total{display:flex;justify-content:space-between;gap:8px;font-weight:700;font-size:15px;border-top:1px dashed #111827;padding-top:9px;margin-top:10px}footer{text-align:center;border-top:1px dashed #64748b;margin-top:14px;padding-top:10px;font-size:10px}'+
  '.trial{display:flex;align-items:center;justify-content:center;gap:6px;margin-top:8px;color:#64748b;font-size:9px}.trial img{width:18px;height:18px;object-fit:contain}.paid,.cancelled{display:inline-block;font-weight:700;padding:3px 10px;border-radius:99px;margin:6px}.paid{background:#dcfce7;color:#166534}.cancelled{background:#fee2e2;color:#991b1b}'+
  '.barcode-wrap{text-align:center;margin:12px 0 4px;max-width:100%;overflow:hidden}.barcode{display:block;width:100%;max-width:66mm;height:auto}.barcode-fallback{font-size:9px;font-weight:bold;overflow-wrap:anywhere}.barcode-label{font-size:8px;font-weight:bold;color:#475569}.verification{display:grid;gap:3px;text-align:center;font-size:9px;overflow-wrap:anywhere;margin-top:7px}.verification span{font-size:8px}@media screen{body{margin:12px auto;box-shadow:0 2px 16px #0002}}'+
  '</style></head><body><header>'+logo+'<h1>'+escapeHtml(data.businessName)+'</h1>'+identity+'<div>NOTA PENJUALAN</div><span class="'+(status==="DIBATALKAN"?"cancelled":"paid")+'">'+status+'</span></header>'+
  '<div class="meta"><div>No. Nota: '+escapeHtml(data.invoice)+'</div><div>Tanggal: '+escapeHtml(dateWib(data.createdAt))+'</div>'+(data.customerName?'<div>Pelanggan: '+escapeHtml(data.customerName)+'</div>':"")+(data.isTrial?'<div class="muted"><strong>SALINAN UJI COBA · TRIAL</strong></div>':"")+'</div>'+
  rows+'<div class="total"><span>TOTAL AKHIR</span><span>'+money(data.total)+'</span></div><p>Metode: '+(data.payment==="CASH"?"Tunai":"Non-Tunai")+'</p>'+
  (data.payment==="CASH"&&data.cashReceived!=null?'<p>Uang diterima: '+money(data.cashReceived)+'<br>Kembalian: '+money(data.change??0)+'</p>':"")+
  '<footer>Terima kasih atas kepercayaan Anda.<br>Nota ini diterbitkan secara resmi oleh '+escapeHtml(data.businessName)+'.'+trial+'</footer>'+
  '<div class="barcode-wrap">'+barcodeHtml+'<div class="barcode-label">BARCODE NOMOR NOTA · BUKAN KODE PEMBAYARAN</div>'+verification+'</div></body></html>');
  popup.document.close();await waitForImages(popup.document);await new Promise<void>(resolve=>popup.setTimeout(resolve,50));popup.focus();popup.print();
}
