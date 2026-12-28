import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const readPosView=async()=>(await Promise.all(["apps/web/src/components/PosView.tsx","apps/web/src/components/pos/types.ts","apps/web/src/components/pos/QuickCustomerModal.tsx","apps/web/src/components/pos/ThermalReceiptPrint.tsx","apps/web/src/components/pos/QrisFullscreenModal.tsx","apps/web/src/components/pos/ProductCatalogSection.tsx"].map(path=>read(path)))).join("\n");
const read = path => readFile(join(root, path), "utf8");

test("thermal receipt PDF uses validated loaded logo dimensions and tolerates embedding failures", async () => {
  const source = await read("apps/web/src/lib/receipt.ts");
  const helper = source.match(/async function imageDataUrl\([\s\S]*?\n}\n(?=type PdfDoc)/)?.[0] ?? "";
  const render = source.match(/function renderThermalPdf\([\s\S]*?\n}\nexport async function generateReceiptPdf/)?.[0] ?? "";

  assert.match(helper, /Promise<\{ dataUrl: string; width: number; height: number \} \| null>/);
  assert.match(helper, /if \(width <= 0 \|\| height <= 0 \|\| !Number\.isFinite\(width\) \|\| !Number\.isFinite\(height\)\) return null/);
  assert.doesNotMatch(render, /new Image\s*\(/);
  assert.match(render, /logo\.width > 0 && logo\.height > 0 && Number\.isFinite\(w\) && Number\.isFinite\(h\)/);
  assert.match(render, /try\s*\{\s*doc\.addImage\(logo\.dataUrl,[\s\S]*?\}\s*catch/);
});

test("receipt and catalog verification badges are optional when PNG generation fails", async () => {
  const receipt = await read("apps/web/src/lib/receipt.ts");
  const catalog = await read("apps/web/src/lib/catalog-pdf.ts");

  assert.match(receipt, /createVerifiedBadgePng\(3\)\.catch\(\(\) => null\)/);
  assert.match(catalog, /createVerifiedBadgePng\(3\)\.catch\(\(\) => null\)/);
});

test("receipt date formatter safely handles invalid dates", async () => {
  const receipt = await read("apps/web/src/lib/receipt.ts");
  assert.match(receipt, /if \(!Number\.isFinite\(date\.getTime\(\)\)\) return "Tanggal tidak tersedia"/);
});

test("POS records receipt PDF errors without changing the customer-facing message", async () => {
  const pos = await readPosView();
  assert.match(pos, /console\.error\("Receipt PDF failed", err\)/);
  assert.match(pos, /Transaksi tersimpan, tetapi PDF nota gagal disiapkan\. Silakan coba kembali dari Riwayat Penjualan\./);
});

test("A4 credit invoice is additive and preserves the thermal receipt exports", async () => {
  const receipt = await read("apps/web/src/lib/receipt.ts");
  assert.match(receipt, /export async function generateCreditInvoicePdf\(data:CreditInvoicePdfData\)/);
  assert.match(receipt, /format:"a4"/);
  assert.match(receipt, /DETAIL PENJUALAN/);
  assert.match(receipt, /filter\(a=>a\.active&&a\.type==="BANK"\)/);
  assert.match(receipt, /Math\.max\(0,total-paid\)/);
  assert.match(receipt, /export async function generateReceiptPdf\(data:ReceiptPdfData\)/);
  assert.match(receipt, /export async function printReceipt\(data:ReceiptPdfData/);
});
