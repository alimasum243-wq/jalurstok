import { parseLocalizedNumber } from "./product-import-number.mjs";
export type ImportField = "sku" | "barcode" | "nama_produk" | "merek" | "satuan_dasar" | "satuan_beli" | "isi_per_satuan_beli" | "harga_modal" | "harga_ecer" | "harga_grosir" | "min_qty_grosir" | "aktif";
export type ImportGrid = { records: string[][]; headerIndex: number; mapping: Partial<Record<ImportField, number>>; dataRows: Array<{ rowNumber: number; values: string[] }> };
const aliases: Record<ImportField, string[]> = {
  sku: ["sku", "kode barang", "kode produk", "kode item", "item code", "product code"],
  barcode: ["barcode", "ean", "upc", "kode batang"],
  nama_produk: ["nama", "nama item", "nama barang", "produk", "deskripsi", "description", "product name", "item name"],
  merek: ["merek", "brand", "pabrik", "merk", "manufacturer"],
  satuan_dasar: ["satuan dasar", "satuan", "unit", "uom"],
  satuan_beli: ["satuan beli", "unit beli", "purchase unit"],
  isi_per_satuan_beli: ["isi per satuan", "konversi", "conversion", "isi"],
  harga_modal: ["harga modal", "modal", "hpp", "harga pabrik", "harga beli", "cost", "purchase price"],
  harga_ecer: ["harga ecer", "eceran", "harga jual", "otr", "retail", "selling price"],
  harga_grosir: ["harga grosir", "grosir", "harga ss", "wholesale", "partai"],
  min_qty_grosir: ["min qty grosir", "minimal qty", "minimum qty", "min order", "qty grosir"],
  aktif: ["aktif", "status", "active"]
};
const normalize = (value: string) => value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("id-ID").replace(/[^a-z0-9]+/g, " ").trim();
const summaryPattern = /^(total|subtotal|ringkasan|grand total|jumlah keseluruhan)(?:\b|$)/i;
const matches = (header: string, alias: string) => header === alias || header.includes(alias) || alias.includes(header) && header.length >= 4;
export function detectProductHeader(records: string[][]): ImportGrid {
  if (!records.length) throw new Error("File tidak memiliki baris yang dapat dibaca.");
  let bestIndex = -1, bestScore = 0, bestMapping: Partial<Record<ImportField, number>> = {};
  const scan = Math.min(records.length, 20);
  for (let rowIndex = 0; rowIndex < scan; rowIndex++) {
    const cells = records[rowIndex].map(normalize);
    const mapping: Partial<Record<ImportField, number>> = {};
    const claimedColumns = new Set<number>();
    for (const field of Object.keys(aliases) as ImportField[]) {
      const index = cells.findIndex((cell, columnIndex) => cell && !claimedColumns.has(columnIndex) && aliases[field].some(alias => matches(cell, normalize(alias))));
      if (index >= 0) { mapping[field] = index; claimedColumns.add(index); }
    }
    const score = Object.keys(mapping).length + (mapping.nama_produk !== undefined ? 3 : 0) + (mapping.harga_modal !== undefined ? 1 : 0) + (mapping.harga_ecer !== undefined ? 1 : 0);
    if (score > bestScore) { bestScore = score; bestIndex = rowIndex; bestMapping = mapping; }
  }
  if (bestIndex < 0 || bestMapping.nama_produk === undefined || bestScore < 4) throw new Error("Header produk belum terdeteksi. Pastikan ada kolom Nama Produk dan beberapa kolom produk lain.");
  const dataRows: ImportGrid["dataRows"] = [];
  for (let index = bestIndex + 1; index < records.length; index++) {
    const values = records[index] ?? [];
    const nonEmpty = values.map(value => value.trim()).filter(Boolean);
    if (!nonEmpty.length) continue;
    const normalizedRow = values.map(normalize);
    const repeatedHeaderMatches = normalizedRow.filter(cell => cell && Object.values(aliases).some(list => list.some(alias => matches(cell, normalize(alias))))).length;
    if (repeatedHeaderMatches >= 4 || normalizedRow.some(cell => /^(ringkasan|rekap|summary|resume)\\b/.test(cell))) break;
    if (summaryPattern.test(nonEmpty[0]) || nonEmpty.some(cell => summaryPattern.test(cell))) continue;
    if (nonEmpty.length === 1 && /^(keterangan|catatan|sumber data|dicetak pada)\b/i.test(nonEmpty[0])) continue;
    dataRows.push({ rowNumber: index + 1, values });
  }
  if (!dataRows.length) throw new Error("Tidak ada baris produk setelah header.");
  if (dataRows.length > 5000) throw new Error("Maksimal 5.000 baris produk dalam satu kali import.");
  return { records, headerIndex: bestIndex, mapping: bestMapping, dataRows };
}
export function makeImportRows(grid: ImportGrid, mapping: Partial<Record<ImportField, number>>, autoSku: boolean): Array<Record<string, unknown>> {
  const result: Array<Record<string, unknown>> = [];
  const used = new Set<string>();
  grid.dataRows.forEach((record, index) => {
    const get = (field: ImportField) => {
      const column = mapping[field];
      return column === undefined ? "" : String(record.values[column] ?? "").trim();
    };
    const name = get("nama_produk");
    if (!name || /^(total|subtotal|ringkasan)$/i.test(name)) return;
    const brand = get("merek");
    let sku = get("sku");
    if (!sku && autoSku) {
      const seed = (brand || name).normalize("NFKD").replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 8) || "PRODUK";
      sku = seed + "-" + String(index + 1).padStart(4, "0");
      while (used.has(sku)) sku = seed + "-" + String(index + 1).padStart(4, "0") + "-" + String(used.size + 1);
    }
    if (sku) used.add(sku);
    const number = (field: ImportField) => parseLocalizedNumber(get(field));
    const row: Record<string, unknown> = {
      sku, barcode: get("barcode") || null, nama_produk: name, merek: brand || null,
      satuan_dasar: get("satuan_dasar") || "PCS", satuan_beli: get("satuan_beli") || null,
      isi_per_satuan_beli: number("isi_per_satuan_beli") ?? 1,
      harga_modal: number("harga_modal"), harga_ecer: number("harga_ecer"),
      harga_grosir: number("harga_grosir"), min_qty_grosir: number("min_qty_grosir"),
      aktif: (get("aktif") || "YA").toLocaleUpperCase("id-ID") === "TIDAK" ? "TIDAK" : "YA"
    };
    result.push(row);
  });
  if (!result.length) throw new Error("Tidak ada baris produk yang dapat diimpor.");
  if (result.some(row => !row.sku)) throw new Error("Kolom SKU tidak ditemukan. Aktifkan opsi pembuatan SKU otomatis.");
  return result;
}
