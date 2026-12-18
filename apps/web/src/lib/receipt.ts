export interface ReceiptPdfData {
  businessName: string;
  businessLogoUrl?: string | null;
  invoice: string;
  createdAt: string;
  locationName?: string | null;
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

function makePdf(jpeg: Uint8Array, width: number, height: number): Blob {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let length = 0;
  const push = (part: Uint8Array | string) => {
    const bytes = typeof part === "string" ? encoder.encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  push("%PDF-1.4\n%JalurStok\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>`,
    "<< /Length 31 >>\nstream\nq\n595 0 0 842 0 0 cm\n/Im0 Do\nQ\nendstream",
    `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`
  ];
  objects.forEach((object, index) => {
    offsets.push(length);
    push(`${index + 1} 0 obj\n${object}`);
    if (index === 4) {
      push(jpeg);
      push("\nendstream\nendobj\n");
    } else {
      push("\nendobj\n");
    }
  });
  const xrefOffset = length;
  push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
  for (const offset of offsets.slice(1)) push(String(offset).padStart(10, "0") + " 00000 n \n");
  push(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);
  const parts = chunks.map(chunk => chunk.slice().buffer as ArrayBuffer);
  return new Blob(parts, { type: "application/pdf" });
}

export async function generateReceiptPdf(data: ReceiptPdfData): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = 1240;
  const estimatedRowsHeight = data.items.reduce((height, item) => {
    const lineCount = (item.name.match(/.{1,30}(?:\s|$)/g) || [item.name]).slice(0, 2).length;
    return height + Math.max(58, lineCount * 30 + 24);
  }, 0);
  canvas.height = Math.max(1754, 1650 + estimatedRowsHeight);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Browser tidak mendukung pembuatan PDF.");
  const ctx = context;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const navy = "#102b5c";
  const teal = "#0f766e";
  const left = 88;
  const right = 1152;
  let y = 104;
  ctx.fillStyle = navy;
  ctx.fillRect(0, 0, canvas.width, 18);
  const logo = await loadLogo(data.businessLogoUrl || "");
  if (logo) {
    const ratio = Math.min(150 / logo.width, 110 / logo.height);
    const w = logo.width * ratio;
    const h = logo.height * ratio;
    ctx.drawImage(logo, left, y - 22, w, h);
  } else {
    ctx.fillStyle = navy;
    ctx.beginPath();
    ctx.roundRect(left, y - 18, 86, 86, 18);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 42px Arial";
    ctx.textAlign = "center";
    ctx.fillText((data.businessName.trim().slice(0, 1) || "J").toUpperCase(), left + 43, y + 39);
    ctx.textAlign = "left";
  }
  ctx.fillStyle = "#0f172a";
  ctx.font = "bold 42px Arial";
  ctx.fillText(data.businessName.slice(0, 42), left + 178, y + 18);
  ctx.fillStyle = "#64748b";
  ctx.font = "24px Arial";
  ctx.fillText("NOTA PENJUALAN", left + 178, y + 58);
  y += 138;
  const receiptStatus = data.status || "LUNAS";
  ctx.fillStyle = receiptStatus === "DIBATALKAN" ? "#fee2e2" : "#dcfce7";
  ctx.beginPath();
  ctx.roundRect(left, y, right - left, 62, 16);
  ctx.fill();
  ctx.fillStyle = receiptStatus === "DIBATALKAN" ? "#991b1b" : "#166534";
  ctx.font = "bold 27px Arial";
  ctx.fillText(receiptStatus, left + 24, y + 41);
  ctx.fillStyle = "#475569";
  ctx.font = "23px Arial";
  ctx.textAlign = "right";
  ctx.fillText(data.invoice, right - 24, y + 40);
  ctx.textAlign = "left";
  y += 106;

  const drawMeta = (label: string, value: string) => {
    ctx.fillStyle = "#64748b";
    ctx.font = "21px Arial";
    ctx.fillText(label, left, y);
    ctx.fillStyle = "#0f172a";
    ctx.font = "bold 24px Arial";
    ctx.fillText(value.slice(0, 68), left + 280, y);
    y += 48;
  };
  drawMeta("Tanggal & Jam", dateWib(data.createdAt));
  drawMeta("Lokasi / Cabang", data.locationName || "Lokasi usaha");
  if (data.customerName) drawMeta("Pelanggan", data.customerName);
  y += 18;
  ctx.fillStyle = navy;
  ctx.fillRect(left, y, right - left, 52);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 21px Arial";
  ctx.fillText("PRODUK", left + 16, y + 34);
  ctx.textAlign = "right";
  ctx.fillText("QTY", 770, y + 34);
  ctx.fillText("HARGA", 965, y + 34);
  ctx.fillText("SUBTOTAL", right - 16, y + 34);
  ctx.textAlign = "left";
  y += 78;
  ctx.font = "22px Arial";
  for (const item of data.items) {
    const lines = item.name.match(/.{1,30}(?:\\s|$)/g) || [item.name];
    ctx.fillStyle = "#0f172a";
    lines.slice(0, 2).forEach((line, index) => ctx.fillText(line.trim(), left + 16, y + index * 28));
    ctx.textAlign = "right";
    ctx.fillText(String(item.qty), 770, y);
    ctx.fillText(money(item.price), 965, y);
    ctx.fillText(money(item.qty * item.price), right - 16, y);
    ctx.textAlign = "left";
    y += Math.max(58, lines.slice(0, 2).length * 30 + 24);
    ctx.strokeStyle = "#e2e8f0";
    ctx.beginPath();
    ctx.moveTo(left, y - 12);
    ctx.lineTo(right, y - 12);
    ctx.stroke();
  }
  y += 20;
  ctx.fillStyle = "#eff6ff";
  ctx.beginPath();
  ctx.roundRect(left, y, right - left, 116, 16);
  ctx.fill();
  ctx.fillStyle = navy;
  ctx.font = "bold 26px Arial";
  ctx.fillText("TOTAL AKHIR", left + 24, y + 45);
  ctx.font = "bold 42px Arial";
  ctx.textAlign = "right";
  ctx.fillText(money(data.total), right - 24, y + 86);
  ctx.textAlign = "left";
  y += 158;
  drawMeta("Metode Pembayaran", data.payment);
  if (data.payment === "CASH" && data.cashReceived != null) drawMeta("Uang Diterima", money(data.cashReceived));
  if (data.payment === "CASH" && data.change != null) drawMeta("Kembalian", money(data.change));
  y += 40;
  ctx.strokeStyle = "#cbd5e1";
  ctx.beginPath();
  ctx.moveTo(left, y);
  ctx.lineTo(right, y);
  ctx.stroke();
  y += 52;
  ctx.fillStyle = "#475569";
  ctx.font = "22px Arial";
  ctx.textAlign = "center";
  ctx.fillText("Terima kasih atas kepercayaan Anda.", canvas.width / 2, y);
  ctx.fillText("Nota ini diterbitkan secara resmi oleh " + data.businessName + ".", canvas.width / 2, y + 36);
  if (data.isTrial) {
    ctx.fillStyle = "#64748b";
    ctx.font = "bold 20px Arial";
    ctx.fillText("Dibuat dengan JalurStok · jalurstok.my.id", canvas.width / 2, y + 92);
  }
  ctx.textAlign = "left";
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("Gagal membuat dokumen PDF.")), "image/jpeg", 0.94));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const pdf = makePdf(bytes, canvas.width, canvas.height);
  const safeInvoice = data.invoice.replace(/[^a-zA-Z0-9_-]/g, "-");
  return new File([pdf], `Nota-${safeInvoice}.pdf`, { type: "application/pdf" });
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

export async function shareReceiptPdf(file: File, onFallback: () => void): Promise<void> {
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  if (typeof nav.share === "function" && typeof nav.canShare === "function" && nav.canShare({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: file.name });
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
  const receiptStatus = data.status || "LUNAS";
  const trialFooter = data.isTrial ? '<div class="trial"><img src="/icon-192.png" alt="JalurStok" onerror="this.style.display=\'none\'"><span>Dibuat dengan JalurStok · jalurstok.my.id</span></div>' : "";
  const statusClass = receiptStatus === "DIBATALKAN" ? "cancelled" : "paid";
  popup.document.write(`<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Nota ${escapeHtml(data.invoice)}</title><style>
    @page{size:80mm auto;margin:0}*{box-sizing:border-box}body{width:80mm;margin:0;padding:5mm;color:#111827;font:12px/1.45 Arial,sans-serif}
    header{text-align:center;border-bottom:1px dashed #64748b;padding-bottom:10px;margin-bottom:10px}.logo{max-width:48mm;max-height:22mm;object-fit:contain;margin:0 auto 8px}
    h1{font-size:16px;margin:0 0 4px}.muted{color:#475569;font-size:10px}.meta{border-bottom:1px dashed #64748b;padding-bottom:8px;margin-bottom:8px}
    .item{padding:7px 0;border-bottom:1px dotted #cbd5e1}.name{font-weight:600;margin-bottom:3px}.line{display:flex;justify-content:space-between;gap:8px;font-size:11px}
    .total{display:flex;justify-content:space-between;font-weight:700;font-size:15px;border-top:1px dashed #111827;padding-top:9px;margin-top:10px}
    footer{text-align:center;border-top:1px dashed #64748b;margin-top:14px;padding-top:10px;font-size:10px}.trial{display:flex;align-items:center;justify-content:center;gap:6px;margin-top:8px;color:#64748b;font-size:9px}.trial img{width:18px;height:18px;object-fit:contain}
    .paid{display:inline-block;background:#dcfce7;color:#166534;font-weight:700;padding:3px 10px;border-radius:99px;margin:6px}.cancelled{display:inline-block;background:#fee2e2;color:#991b1b;font-weight:700;padding:3px 10px;border-radius:99px;margin:6px}
    @media screen{body{margin:12px auto;box-shadow:0 2px 16px #0002}}
  </style></head><body><header>${logo}<h1>${escapeHtml(data.businessName)}</h1><div>NOTA PENJUALAN</div><span class="${statusClass}">${receiptStatus}</span></header>
  <div class="meta"><div>No. Nota: ${escapeHtml(data.invoice)}</div><div>Tanggal: ${escapeHtml(dateWib(data.createdAt))}</div><div>Cabang: ${escapeHtml(data.locationName||"Lokasi usaha")}</div>${data.customerName?`<div>Pelanggan: ${escapeHtml(data.customerName)}</div>`:""}</div>
  ${rows}<div class="total"><span>TOTAL AKHIR</span><span>${money(data.total)}</span></div><p>Metode: ${escapeHtml(data.payment)}</p>${data.payment==="CASH"&&data.cashReceived!=null?`<p>Uang diterima: ${money(data.cashReceived)}<br>Kembalian: ${money(data.change??0)}</p>`:""}
  <footer>Terima kasih atas kepercayaan Anda.<br>Nota ini diterbitkan secara resmi oleh ${escapeHtml(data.businessName)}.${trialFooter}</footer><script>window.addEventListener("load",()=>window.print());</script></body></html>`);
  popup.document.close();
}
