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
  cashReceived?: number | null;
  change?: number | null;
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
    "<< /Length 36 >>\nstream\nq\n595 0 0 842 0 0 cm\n/Im0 Do\nQ\nendstream",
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
  return new Blob(chunks, { type: "application/pdf" });
}

export async function generateReceiptPdf(data: ReceiptPdfData): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = 1240;
  canvas.height = 1754;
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
  ctx.fillStyle = "#dcfce7";
  ctx.beginPath();
  ctx.roundRect(left, y, right - left, 62, 16);
  ctx.fill();
  ctx.fillStyle = "#166534";
  ctx.font = "bold 27px Arial";
  ctx.fillText("LUNAS", left + 24, y + 41);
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
  if (data.payment === "CASH") {
    drawMeta("Uang Diterima", money(data.cashReceived || 0));
    drawMeta("Kembalian", money(data.change || 0));
  }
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
    await nav.share({ files: [file], title: file.name });
    return;
  }
  downloadReceiptPdf(file);
  onFallback();
}
