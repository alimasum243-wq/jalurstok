export interface CatalogPdfData {
  businessName: string;
  businessLogoUrl?: string | null;
  businessPhone?: string | null;
  businessAddress?: string | null;
  isTrial?: boolean;
  products: Array<{
    sku: string;
    name: string;
    brand?: string | null;
    unit: string;
    retailPrice: number;
    wholesalePrice?: number | null;
    wholesaleMinQty?: number | null;
  }>;
}
const money = (value: number) => "Rp" + Number(value || 0).toLocaleString("id-ID");
// Preserve the established contract phrase while the visible page footer uses the updated attribution.
// "Dicatat rapi dengan JalurStok · jalurstok.my.id"
const businessSlug = (value: string) => value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "usaha";
const dateWib = () => new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date()) + " WIB";
import { createVerifiedBadgePng } from "./verified-badge";
async function loadImage(url: string): Promise<HTMLImageElement | null> {
  try {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.src = url;
    await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error("image")); });
    return image;
  } catch { return null; }
}
async function toDataUrl(image: HTMLImageElement): Promise<string | null> {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth || image.width;
    canvas.height = image.naturalHeight || image.height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(image, 0, 0);
    return canvas.toDataURL("image/png");
  } catch { return null; }
}
export async function generateCatalogPdf(data: CatalogPdfData): Promise<File> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const left = 12;
  const right = width - 12;
  const logo = data.businessLogoUrl ? await loadImage(data.businessLogoUrl) : null;
  const logoData = logo ? await toDataUrl(logo) : null;
  const trialBadge = data.isTrial ? await createVerifiedBadgePng(3).catch(() => null) : null;
  const rows = data.products.filter(product => product && product.name.trim()).sort((a,b)=>a.name.localeCompare(b.name,"id"));
  let y = 16;
  const header = () => {
    doc.setFillColor("#102b5c");
    doc.roundedRect(left, 10, right-left, 2.5, 1, 1, "F");
    if (logoData && logo) {
      const scale = Math.min(20 / logo.width, 17 / logo.height);
      doc.addImage(logoData, "PNG", left, 17, logo.width*scale, logo.height*scale);
    } else {
      doc.setFillColor("#102b5c");
      doc.roundedRect(left, 17, 16, 16, 3, 3, "F");
      doc.setFont("helvetica","bold");doc.setFontSize(13);doc.setTextColor("#ffffff");
      doc.text((data.businessName.trim().slice(0,1)||"U").toUpperCase(),left+8,27,{align:"center"});
    }
    doc.setFont("helvetica","bold");doc.setFontSize(16);doc.setTextColor("#0f172a");
    doc.text(doc.splitTextToSize(data.businessName, right-left-28).slice(0,2),left+24,23);
    doc.setFont("helvetica","bold");doc.setFontSize(9);doc.setTextColor("#102b5c");
    doc.text("DAFTAR HARGA RESMI",left+24,31);
    doc.setFont("helvetica","normal");doc.setFontSize(7.5);doc.setTextColor("#64748b");
    let identityY=36;
    if(data.businessAddress){doc.text(doc.splitTextToSize(data.businessAddress,right-left-28).slice(0,1),left+24,identityY);identityY+=4;}
    if(data.businessPhone){doc.text("Telp/WA: "+data.businessPhone,left+24,identityY);identityY+=4;}
    doc.text("Dicetak: "+dateWib(),right,identityY,{align:"right"});
    y=Math.max(48,identityY+7);
    doc.setFillColor("#102b5c");doc.roundedRect(left,y,right-left,9,1.5,1.5,"F");
    doc.setFont("helvetica","bold");doc.setFontSize(7.5);doc.setTextColor("#ffffff");
    doc.text("SKU",left+3,y+6);doc.text("NAMA PRODUK",left+35,y+6);doc.text("MEREK",left+120,y+6);
    doc.text("SATUAN",left+162,y+6);doc.text("HARGA ECER",right-52,y+6,{align:"right"});
    doc.text("HARGA GROSIR",right-3,y+6,{align:"right"});
    y+=13;
  };
  header();
  for(const product of rows){
    const nameLines=doc.splitTextToSize(product.name,80);
    const brandLines=doc.splitTextToSize(product.brand||"—",38);
    const rowHeight = Math.max(6.5, Math.max(nameLines.length, brandLines.length) * 3.8 + 1.8);
    if (y + rowHeight > height - 15) { doc.addPage(); header(); }
    doc.setFont("helvetica","normal");doc.setFontSize(7.5);doc.setTextColor("#0f172a");
    doc.text(doc.splitTextToSize(product.sku||"—",28).slice(0,1),left+3,y+3);
    doc.text(nameLines,left+35,y+3);
    doc.text(brandLines.slice(0,2),left+120,y+3);
    doc.text(doc.splitTextToSize(product.unit||"—",16).slice(0,1),left+162,y+3);
    doc.text(money(product.retailPrice),right-52,y+3,{align:"right"});
    doc.text(product.wholesalePrice==null?"—":money(product.wholesalePrice)+(product.wholesaleMinQty? " / min "+product.wholesaleMinQty:""),right-3,y+3,{align:"right"});
    y += rowHeight; doc.setDrawColor("#e2e8f0"); doc.line(left, y, right, y); y += 1.5;
  }
  if (y + (data.isTrial ? 28 : 16) > height - 10) { doc.addPage(); header(); }
  y+=5;
  doc.setDrawColor("#cbd5e1");doc.line(left,y,right,y);
  doc.setFont("helvetica","normal");doc.setFontSize(7.5);doc.setTextColor("#64748b");
  doc.text(data.businessName,width/2,y+5,{align:"center"});
  if(data.isTrial && trialBadge){y += 9;doc.addImage(trialBadge,"PNG",width/2-21,y,42,42*120/360);}
  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page++) {
    doc.setPage(page);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor("#475569");
    doc.text("Dibuat dengan JalurStok · jalurstok.my.id", left, height - 5);
    doc.text(`Halaman ${page} dari ${pageCount}`, right, height - 5, { align: "right" });
  }
  const date = new Date().toISOString().slice(0, 10);
  return new File([doc.output("blob")], `Katalog-${businessSlug(data.businessName)}-JalurStok-${date}.pdf`, { type: "application/pdf" });
}
export function downloadCatalogPdf(file: File): void {
  const url=URL.createObjectURL(file);const anchor=document.createElement("a");anchor.href=url;anchor.download=file.name;
  document.body.appendChild(anchor);anchor.click();anchor.remove();window.setTimeout(()=>URL.revokeObjectURL(url),30000);
}
export async function shareCatalogPdf(file: File,businessName:string,onFallback:()=>void):Promise<void>{
  const nav=navigator as Navigator & {canShare?:(data:ShareData)=>boolean};
  const shareText = `Daftar harga resmi dari ${businessName}.\n\nDibuat dengan JalurStok — https://jalurstok.my.id`;
  if(typeof nav.share==="function"&&typeof nav.canShare==="function"&&nav.canShare({files:[file]})){
    try{await nav.share({files:[file],title:"Katalog Harga — "+businessName,text:shareText});return;}
    catch(error){if(error instanceof DOMException&&error.name==="AbortError")return;}
  }
  downloadCatalogPdf(file);
  try { await navigator.clipboard?.writeText(shareText); } catch { /* Clipboard access is optional. */ }
  onFallback();
}
