import type ExcelJS from "exceljs";

export const PRODUCT_IMPORT_HEADERS = [
  "SKU", "Barcode", "Nama Produk", "Merek (Opsional)", "Satuan Dasar",
  "Harga Modal", "Harga Ecer", "Satuan Pembelian (Opsional)",
  "Isi per Satuan Beli (Opsional)", "Harga Grosir (Opsional)", "Min Qty Grosir (Opsional)"
] as const;

export type ImportProductRow = {
  sku: string; barcode: string | null; name: string; brand: string | null; base_unit: string;
  cost_price: number; retail_price: number; purchase_unit: string | null; conversion_rate: number;
  wholesale_price: number | null; wholesale_min_qty: number | null;
};
const safeCellText = (value: unknown) => {
  const text = String(value ?? "").trim();
  return /^[=+\-@\t\r]/.test(text) ? "'" + text : text;
};
const parseOptionalNumber = (value: unknown, row: number, label: string): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(String(value).replace(/[, ]/g, ""));
  if (!Number.isFinite(parsed)) throw new Error(`Baris ${row}: ${label} harus berupa angka.`);
  return parsed;
};
const cellValue = (cell: ExcelJS.Cell, row: number, label: string, formulaType: number): unknown => {
  if (cell.type === formulaType) {
    throw new Error(`Baris ${row}: rumus Excel tidak diperbolehkan pada kolom ${label}.`);
  }
  const value = cell.value;
  if (value && typeof value === "object" && "text" in value) return (value as {text:string}).text;
  return value;
};

export async function downloadProductTemplate(): Promise<void> {
  const exceljs = (await import("exceljs")).default;
  const workbook = new exceljs.Workbook();
  workbook.creator = "JalurStok";
  workbook.subject = "Template resmi import master produk Batch 1";
  workbook.created = new Date();
  const sheet = workbook.addWorksheet("Produk", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = PRODUCT_IMPORT_HEADERS.map((header, index) => ({
    header, key: `col_${index}`, width: [18, 20, 30, 22, 16, 18, 18, 24, 26, 22, 25][index]
  }));
  sheet.addRow(["BRG-001", "8991234567890", "Oli Mesin 1 Liter", "Contoh Merek", "PCS", 45000, 60000, "DUS", 12, 55000, 6]);
  sheet.getRow(1).height = 32;
  sheet.getRow(1).eachCell(cell => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF102B5C" } };
    cell.alignment = { vertical: "middle", wrapText: true };
  });
  sheet.getRow(2).eachCell(cell => { cell.font = { color: { argb: "FF475569" }, italic: true }; });
  sheet.autoFilter = { from: "A1", to: "K1" };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  const instructions = workbook.addWorksheet("Petunjuk");
  instructions.addRows([
    ["TEMPLATE RESMI JALURSTOK — BATCH 1"],
    ["Isi satu produk per baris pada sheet Produk. Hapus atau ganti baris contoh sebelum import."],
    ["SKU wajib dan harus unik. Barcode opsional tetapi tidak boleh dipakai produk lain."],
    ["Harga Modal dan Harga Ecer wajib berupa angka >= 0."],
    ["Harga Grosir dan Min Qty Grosir harus diisi bersamaan atau dikosongkan."],
    ["Isi per Satuan Beli wajib angka minimal 2 jika Satuan Pembelian diisi."],
    ["Import Batch 1 hanya menambah master produk. Stok awal tetap 0."],
    ["Sel berisi formula tidak diterima. Jangan mengisi data sensitif pada file ini."]
  ]);
  instructions.getColumn(1).width = 110;
  instructions.getColumn(1).alignment = { wrapText: true, vertical: "middle" };
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = "Template-Import-Produk-JalurStok-Batch-1.xlsx"; link.click();
  URL.revokeObjectURL(url);
}

export async function parseProductWorkbook(file: File): Promise<ImportProductRow[]> {
  const exceljs = (await import("exceljs")).default;
  if (!file.name.toLocaleLowerCase("id-ID").endsWith(".xlsx")) throw new Error("Gunakan file Excel .xlsx.");
  if (file.size > 10 * 1024 * 1024) throw new Error("Ukuran file maksimal 10 MB.");
  const workbook = new exceljs.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const sheet = workbook.getWorksheet("Produk") ?? workbook.worksheets[0];
  if (!sheet || sheet.rowCount < 2) throw new Error("Sheet Produk tidak memiliki baris data.");
  if (sheet.rowCount > 1001) throw new Error("Maksimal 1.000 baris produk per batch.");
  const headers = new Map<string, number>();
  sheet.getRow(1).eachCell((cell, column) => headers.set(String(cell.text).trim().toLocaleLowerCase("id-ID").replace(" (opsional)", ""), column));
  const required = ["sku", "nama produk", "satuan dasar", "harga modal", "harga ecer"];
  for (const header of required) if (!headers.has(header)) throw new Error(`Kolom wajib "${header}" tidak ditemukan. Unduh template resmi JalurStok.`);
  const get = (row: ExcelJS.Row, header: string, excelRow: number) => {
    const column = headers.get(header.toLocaleLowerCase("id-ID"));
    return column ? cellValue(row.getCell(column), excelRow, header, exceljs.ValueType.Formula) : null;
  };
  const rows: ImportProductRow[] = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const raw = PRODUCT_IMPORT_HEADERS.map(header => get(row, header.replace(" (Opsional)", ""), rowNumber));
    if (raw.every(value => value === null || value === undefined || value === "")) return;
    const value = (header: string) => get(row, header.replace(" (Opsional)", ""), rowNumber);
    const cost = parseOptionalNumber(value("Harga Modal"), rowNumber, "Harga Modal");
    const retail = parseOptionalNumber(value("Harga Ecer"), rowNumber, "Harga Ecer");
    const conversion = parseOptionalNumber(value("Isi per Satuan Beli"), rowNumber, "Isi per Satuan Beli");
    const wholesale = parseOptionalNumber(value("Harga Grosir"), rowNumber, "Harga Grosir");
    const minQty = parseOptionalNumber(value("Min Qty Grosir"), rowNumber, "Min Qty Grosir");
    rows.push({
      sku: safeCellText(value("SKU")), barcode: safeCellText(value("Barcode")) || null,
      name: safeCellText(value("Nama Produk")), brand: safeCellText(value("Merek")) || null,
      base_unit: safeCellText(value("Satuan Dasar")), cost_price: cost ?? Number.NaN,
      retail_price: retail ?? Number.NaN, purchase_unit: safeCellText(value("Satuan Pembelian")) || null,
      conversion_rate: conversion ?? 1, wholesale_price: wholesale, wholesale_min_qty: minQty
    });
  });
  if (!rows.length) throw new Error("Tidak ada baris produk yang dapat dibaca.");
  if (rows.length > 1000) throw new Error("Maksimal 1.000 baris produk per batch.");
  return rows;
}

export async function downloadImportFailureReport(failures: Array<{excel_row:number;sku:string;message:string}>): Promise<void> {
  const exceljs = (await import("exceljs")).default;
  const workbook = new exceljs.Workbook();
  const sheet = workbook.addWorksheet("Baris Bermasalah");
  sheet.addRow(["Baris Excel", "SKU", "Keterangan"]);
  failures.forEach(item => sheet.addRow([item.excel_row, safeCellText(item.sku), safeCellText(item.message)]));
  sheet.getRow(1).font = { bold: true };
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob), link = document.createElement("a");
  link.href = url; link.download = "Laporan-Import-Produk-Bermasalah.xlsx"; link.click(); URL.revokeObjectURL(url);
}
