export interface ReceiptPdfData {
  businessName: string;
  businessLogoUrl?: string | null;
  invoice: string;
  createdAt: string;
  businessPhone?: string | null;
  businessAddress?: string | null;
  verificationToken?: string | null;
  customerName?: string | null;
  items: Array<{ name: string; qty: number; price: number }>;
  total: number;
  payment: string;
  status?: "LUNAS" | "DIBATALKAN";
  cashReceived?: number | null;
  change?: number | null;
  isTrial?: boolean;
}

const money = (value: number) => "Rp" + Number(value || 0).toLocaleString("id-ID");
const dateWib = (value: string) => new Intl.DateTimeFormat("id-ID", {
  dateStyle: "long", timeStyle: "short", timeZone: "Asia/Jakarta"
}).format(new Date(value)) + " WIB";

async function loadLogo(url: string): Promise<HTMLImageElement | null> {
  if (!url) return null;
  try {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.src = url;
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Logo tidak dapat dimuat"));
    });
    return image;
  } catch {
    return null;
  }
}

async function imageDataUrl(image: HTMLImageElement): Promise<string | null> {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth || image.width;
    canvas.height = image.naturalHeight || image.height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(image, 0, 0);
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

export async function generateReceiptPdf(data: ReceiptPdfData): Promise<File> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const left = 15;
  const right = pageWidth - 15;
  const usable = right - left;
  const businessLogo = data.businessLogoUrl ? await loadLogo(data.businessLogoUrl) : null;
  const businessLogoData = businessLogo ? await imageDataUrl(businessLogo) : null;
  const trialLogo = data.isTrial ? await loadLogo("/icon-192.png") : null;
  const trialLogoData = trialLogo ? await imageDataUrl(trialLogo) : null;
  let verificationQr: string | null = null;
  if (data.verificationToken) {
    try {
      const QRCode = await import("qrcode");
      verificationQr = await QRCode.toDataURL(`https://jalurstok.my.id/cek-nota/${data.verificationToken}`, { margin: 1, width: 180, errorCorrectionLevel: "M" });
    } catch { verificationQr = null; }
  }
  let y = 16;

  const header = () => {
    doc.setFillColor("#102b5c");
    doc.roundedRect(left, 12, usable, 2.5, 1, 1, "F");
    if (businessLogoData && businessLogo) {
      const ratio = Math.min(22 / businessLogo.width, 18 / businessLogo.height);
      doc.addImage(businessLogoData, "PNG", left, 20, businessLogo.width * ratio, businessLogo.height * ratio);
    } else {
      doc.setFillColor("#102b5c");
      doc.roundedRect(left, 20, 17, 17, 3, 3, "F");
      doc.setTextColor("#ffffff");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(14);
      doc.text((data.businessName.trim().slice(0, 1) || "J").toUpperCase(), left + 8.5, 31, { align: "center" });
    }
    const textX = left + 27;
    doc.setTextColor("#0f172a");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(16);
    doc.text(doc.splitTextToSize(data.businessName, usable - 30).slice(0, 2), textX, 27);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor("#64748b");
    doc.text("NOTA PENJUALAN", textX, 36);
    doc.setFontSize(7.5);
    if (data.businessAddress) doc.text(doc.splitTextToSize(data.businessAddress, usable - 30).slice(0, 1), textX, 41);
    if (data.businessPhone) doc.text("Telp/WA: " + data.businessPhone, textX, 45);
    y = 54;
  };
  const ensureSpace = (height: number) => {
    if (y + height <= pageHeight - 18) return;
    doc.addPage();
    header();
  };
  const labelValue = (label: string, value: string) => {
    ensureSpace(8);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor("#64748b");
    doc.text(label, left, y);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor("#0f172a");
    doc.text(doc.splitTextToSize(value, usable - 48).slice(0, 2), left + 48, y);
    y += 8;
  };

  header();
  doc.setFillColor(data.status === "DIBATALKAN" ? "#fee2e2" : "#dcfce7");
  doc.roundedRect(left, y, usable, 12, 2, 2, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(data.status === "DIBATALKAN" ? "#991b1b" : "#166534");
  doc.text(data.status || "LUNAS", left + 4, y + 8);
  doc.setTextColor("#334155");
  doc.text(data.invoice, right - 4, y + 8, { align: "right" });
  y += 20;

  labelValue("Tanggal & Jam", dateWib(data.createdAt));
  if (data.customerName) labelValue("Nama Pembeli", data.customerName);
  y += 3;

  const tableHeader = () => {
    doc.setFillColor("#102b5c");
    doc.roundedRect(left, y, usable, 9, 1.5, 1.5, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor("#ffffff");
    doc.text("PRODUK", left + 3, y + 6);
    doc.text("QTY", left + 112, y + 6, { align: "right" });
    doc.text("HARGA SATUAN", left + 145, y + 6, { align: "right" });
    doc.text("SUBTOTAL", right - 3, y + 6, { align: "right" });
    y += 13;
  };
  tableHeader();
  for (const item of data.items) {
    const productLines = doc.splitTextToSize(item.name, 86);
    const rowHeight = Math.max(9, productLines.length * 4.2 + 3);
    ensureSpace(rowHeight + 2);
    if (y === 54) tableHeader();
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor("#0f172a");
    doc.text(productLines, left + 3, y + 3);
    doc.text(String(item.qty), left + 112, y + 3, { align: "right" });
    doc.text(money(item.price), left + 145, y + 3, { align: "right" });
    doc.setFont("helvetica", "bold");
    doc.text(money(item.qty * item.price), right - 3, y + 3, { align: "right" });
    y += rowHeight;
    doc.setDrawColor("#e2e8f0");
    doc.line(left, y, right, y);
    y += 2;
  }

  ensureSpace(85);
  y += 4;
  doc.setFillColor("#eff6ff");
  doc.roundedRect(left, y, usable, 20, 2, 2, "F");
  doc.setFont("helvetica", "bold");
  doc.setTextColor("#102b5c");
  doc.setFontSize(10);
  doc.text("TOTAL AKHIR", left + 4, y + 8);
  doc.setFontSize(16);
  doc.text(money(data.total), right - 4, y + 15, { align: "right" });
  y += 27;
  labelValue("Metode Pembayaran", data.payment === "CASH" ? "Tunai" : "Non-Tunai (Transfer Bank / QRIS)");
  if (data.payment === "CASH" && data.cashReceived != null) labelValue("Uang Diterima", money(data.cashReceived));
  if (data.payment === "CASH" && data.change != null) labelValue("Kembalian", money(data.change));

  ensureSpace((data.isTrial ? 32 : 22) + (verificationQr ? 30 : 0));
  y += 4;
  doc.setDrawColor("#cbd5e1");
  doc.line(left, y, right, y);
  y += 8;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor("#475569");
  doc.text("Terima kasih atas kepercayaan Anda.", pageWidth / 2, y, { align: "center" });
  y += 6;
  doc.setFontSize(7.5);
  doc.text("Nota ini diterbitkan secara resmi oleh " + data.businessName + ".", pageWidth / 2, y, { align: "center", maxWidth: usable });
  if (data.isTrial) {
    y += 8;
    if (trialLogoData) doc.addImage(trialLogoData, "PNG", pageWidth / 2 - 2, y - 3.5, 4, 4);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor("#64748b");
    doc.text("Dibuat dengan JalurStok · jalurstok.my.id", pageWidth / 2, y + 5, { align: "center" });
    y += 8;
  }
  if (verificationQr) {
    y += 5;
    doc.addImage(verificationQr, "PNG", right - 20, y, 20, 20);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor("#64748b");
    doc.text("Pindai untuk cek keaslian nota", right, y + 24, { align: "right" });
  }

  const safeInvoice = data.invoice.replace(/[^a-zA-Z0-9_-]/g, "-");
  return new File([doc.output("blob")], `Nota-${safeInvoice}.pdf`, { type: "application/pdf" });
}

export function downloadReceiptPdf(file: File): void {
  const url = URL.createObjectURL(file);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = file.name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function shareReceiptPdf(file: File, onFallback: () => void, shareText = "Berikut nota resmi dari usaha Anda."): Promise<void> {
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  if (typeof nav.share === "function" && typeof nav.canShare === "function" && nav.canShare({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: file.name, text: shareText });
      return;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
    }
  }
  downloadReceiptPdf(file);
  onFallback();
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character] || character);
}

export function printReceipt(data: ReceiptPdfData, popupWindow?: Window): void {
  const popup = popupWindow ?? window.open("", "_blank", "width=420,height=720");
  if (!popup) {
    throw new Error("Jendela cetak diblokir browser. Izinkan pop-up untuk mencetak nota.");
  }
  const rows = data.items.map(item => `
    <div class="item">
      <div class="name">${escapeHtml(item.name)}</div>
      <div class="line"><span>${item.qty} × ${money(item.price)}</span><strong>${money(item.qty * item.price)}</strong></div>
    </div>`).join("");
  const logo = data.businessLogoUrl ? `<img class="logo" src="${escapeHtml(data.businessLogoUrl)}" alt="">` : "";
  const businessIdentity = [data.businessAddress, data.businessPhone ? "Telp/WA: " + data.businessPhone : ""].filter((value): value is string => Boolean(value)).map(value => `<div class="muted">${escapeHtml(value)}</div>`).join("");
  const receiptStatus = data.status || "LUNAS";
  const trialFooter = data.isTrial ? '<div class="trial"><img src="/icon-192.png" alt="JalurStok" onerror="this.style.display=\'none\'"><span>Dibuat dengan JalurStok · jalurstok.my.id</span></div>' : "";
  const statusClass = receiptStatus === "DIBATALKAN" ? "cancelled" : "paid";
  const paymentLabel = data.payment === "CASH" ? "Tunai" : "Non-Tunai (Transfer Bank / QRIS)";
  popup.document.write(`<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Nota ${escapeHtml(data.invoice)}</title><style>
    @page{size:80mm auto;margin:0}*{box-sizing:border-box}body{width:80mm;margin:0;padding:5mm;color:#111827;font:12px/1.45 Arial,sans-serif}
    header{text-align:center;border-bottom:1px dashed #64748b;padding-bottom:10px;margin-bottom:10px}.logo{max-width:48mm;max-height:22mm;object-fit:contain;margin:0 auto 8px}
    h1{font-size:16px;margin:0 0 4px}.muted{color:#475569;font-size:10px}.meta{border-bottom:1px dashed #64748b;padding-bottom:8px;margin-bottom:8px}
    .item{padding:7px 0;border-bottom:1px dotted #cbd5e1}.name{font-weight:600;margin-bottom:3px}.line{display:flex;justify-content:space-between;gap:8px;font-size:11px}
    .total{display:flex;justify-content:space-between;font-weight:700;font-size:15px;border-top:1px dashed #111827;padding-top:9px;margin-top:10px}
    footer{text-align:center;border-top:1px dashed #64748b;margin-top:14px;padding-top:10px;font-size:10px}.trial{display:flex;align-items:center;justify-content:center;gap:6px;margin-top:8px;color:#64748b;font-size:9px}.trial img{width:18px;height:18px;object-fit:contain}
    .paid{display:inline-block;background:#dcfce7;color:#166534;font-weight:700;padding:3px 10px;border-radius:99px;margin:6px}.cancelled{display:inline-block;background:#fee2e2;color:#991b1b;font-weight:700;padding:3px 10px;border-radius:99px;margin:6px}
    @media screen{body{margin:12px auto;box-shadow:0 2px 16px #0002}}
  </style></head><body><header>${logo}<h1>${escapeHtml(data.businessName)}</h1>${businessIdentity}<div>NOTA PENJUALAN</div><span class="${statusClass}">${receiptStatus}</span></header>
  <div class="meta"><div>No. Nota: ${escapeHtml(data.invoice)}</div><div>Tanggal: ${escapeHtml(dateWib(data.createdAt))}</div>${data.customerName?`<div>Pelanggan: ${escapeHtml(data.customerName)}</div>`:""}</div>
  ${rows}<div class="total"><span>TOTAL AKHIR</span><span>${money(data.total)}</span></div><p>Metode: ${escapeHtml(paymentLabel)}</p>${data.payment==="CASH"&&data.cashReceived!=null?`<p>Uang diterima: ${money(data.cashReceived)}<br>Kembalian: ${money(data.change??0)}</p>`:""}
  <footer>Terima kasih atas kepercayaan Anda.<br>Nota ini diterbitkan secara resmi oleh ${escapeHtml(data.businessName)}.${trialFooter}</footer><script>window.addEventListener("load",()=>window.print());</script></body></html>`);
  popup.document.close();
}
