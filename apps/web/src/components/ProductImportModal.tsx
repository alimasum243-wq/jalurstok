import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import { Modal } from "./ui";
import { apiFetch } from "../lib/api";
import { Download, FileSpreadsheet, Upload, CheckCircle2, AlertTriangle } from "lucide-react";

type DuplicateMode = "SKIP" | "UPDATE";
type ImportAction = "INSERT" | "UPDATE" | "SKIP" | "INVALID";
type PreviewStatus = "NEW" | "DUPLICATE" | "WARNING_SIMILAR" | "INVALID";
interface PreviewRow {
  row_number: number;
  status: PreviewStatus;
  reasons: string[];
  data: Record<string, unknown> | null;
  duplicate_type: string | null;
  product_id: string | null;
  product_label: string | null;
  duplicate_of_row: number | null;
  action: ImportAction;
  initial_stock: number;
}
interface ImportSummary {
  batch_id: string;
  total_rows: number;
  inserted_count: number;
  updated_count: number;
  skipped_count: number;
  error_count: number;
  rows: Array<{ row_number: number; status: string; sku?: string; message: string }>;
}
interface ApiResult<T> { success?: boolean; message?: string; data?: T; }
interface ImportLocation { id: string; name: string; is_locked: boolean; }

const columns = [
  "sku", "barcode", "nama_produk", "merek", "satuan_dasar", "satuan_beli",
  "isi_per_satuan_beli", "harga_modal", "harga_ecer", "harga_grosir",
  "min_qty_grosir", "aktif"
];

const fieldLabels: Record<string, string> = {
  sku: "SKU", barcode: "Barcode", nama_produk: "Nama Produk", merek: "Merek",
  satuan_dasar: "Satuan Dasar", satuan_beli: "Satuan Beli",
  isi_per_satuan_beli: "Isi per Satuan Beli", harga_modal: "Harga Modal",
  harga_ecer: "Harga Ecer", harga_grosir: "Harga Grosir",
  min_qty_grosir: "Minimal Qty Grosir", aktif: "Aktif"
};

type ExcelCellValue = string | number | boolean | Date | null;
interface ExcelWorksheet {
  rowCount: number;
  addRow(values: unknown[]): { font: Record<string, unknown>; height: number };
  getRow(row: number): { getCell(column: number): { value: unknown; text?: string } };
  getColumn(column: number): { width: number; numFmt?: string };
  dataValidations: { add(address: string, validation: Record<string, unknown>): void };
  views: Array<Record<string, unknown>>;
  autoFilter?: string;
}
interface ExcelWorkbook {
  creator: string;
  created: Date;
  worksheets: ExcelWorksheet[];
  addWorksheet(name: string): ExcelWorksheet;
  getWorksheet(name: string): ExcelWorksheet | undefined;
  xlsx: {
    load(buffer: ArrayBuffer): Promise<void>;
    writeBuffer(): Promise<ArrayBuffer>;
  };
}
interface ExcelJsConstructor { Workbook: new () => ExcelWorkbook; }

let excelJsPromise: Promise<ExcelJsConstructor> | null = null;
async function loadExcelJs(): Promise<ExcelJsConstructor> {
  if (!excelJsPromise) {
    excelJsPromise = import("exceljs").then((loaded: unknown) => {
      const module = loaded as { default?: ExcelJsConstructor; Workbook?: ExcelJsConstructor["Workbook"] };
      const excel = module.default ?? module as ExcelJsConstructor;
      if (!excel.Workbook) throw new Error("Library Excel tidak dapat dimuat.");
      return excel;
    }).catch((error) => {
      excelJsPromise = null;
      throw error;
    });
  }
  return excelJsPromise;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function downloadCsvTemplate() {
  const example = ["CONTOH-HAPUS", "8990000000001", "Contoh Kampas Rem Depan", "Honda", "PCS", "BOX", "10", "25000", "35000", "32000", "10", "YA"];
  const quote = (value: string) => '"' + value.replace(/"/g, '""') + '"';
  const content = "\uFEFF" + [columns, example].map(row => row.map(value => quote(String(value))).join(";")).join("\r\n");
  downloadBlob(new Blob([content], { type: "text/csv;charset=utf-8" }), "Template-Produk-JalurStok.csv");
}
function parseCsvRecords(content: string): string[][] {
  const text = content.replace(/^\uFEFF/, "");
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const countDelimiter = (delimiter: string) => {
    let count = 0, quoted = false;
    for (let i=0;i<firstLine.length;i++) {
      if(firstLine[i]==='"'){if(quoted&&firstLine[i+1]==='"')i++;else quoted=!quoted;}
      else if(!quoted&&firstLine[i]===delimiter)count++;
    }
    return count;
  };
  const delimiter=countDelimiter("\\t")>Math.max(countDelimiter(";"),countDelimiter(","))?"\\t":countDelimiter(";")>countDelimiter(",")?";":",";
  const records:string[][]=[];let row:string[]=[];let cell="";let quoted=false;
  for(let i=0;i<text.length;i++){
    const char=text[i];
    if(char==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}
    else if(!quoted&&char===delimiter){row.push(cell);cell="";}
    else if(!quoted&&(char==="\n"||char==="\r")){if(char==="\r"&&text[i+1]==="\n")i++;row.push(cell);cell="";if(row.some(value=>value.trim()!==""))records.push(row);row=[];}
    else cell+=char;
  }
  if(quoted)throw new Error("CSV memiliki tanda kutip yang belum ditutup.");
  row.push(cell);if(row.some(value=>value.trim()!==""))records.push(row);
  return records;
}
function parseCsvNumber(value:string,field:string):number|null{
  const raw=value.trim();if(!raw)return null;
  const normalized=raw.includes(",")?raw.replace(/\./g,"").replace(",","."):/^\d{1,3}(?:\.\d{3})+$/.test(raw)?raw.replace(/\./g,""):raw;
  const parsed=Number(normalized);if(!Number.isFinite(parsed))throw new Error(field+" harus berupa angka pada file CSV.");
  return parsed;
}
async function parseCsvFile(file:File):Promise<Record<string,ExcelCellValue>[]>{
  const records=parseCsvRecords(await file.text());if(!records.length)throw new Error("File CSV masih kosong.");
  const headers=records[0].map(value=>value.trim().toLocaleLowerCase("id-ID"));
  if(headers.length!==columns.length||headers.some((value,index)=>value!==columns[index]))throw new Error("Header CSV tidak sesuai Template JalurStok. Gunakan 12 kolom standar dan jangan mengubah urutannya.");
  const numericColumns=new Set(["isi_per_satuan_beli","harga_modal","harga_ecer","harga_grosir","min_qty_grosir"]);
  const rows=records.slice(1).map((record,index)=>{
    if(record.length>columns.length)throw new Error("Jumlah kolom pada baris "+(index+2)+" tidak sesuai template.");
    const values:Record<string,ExcelCellValue>={};
    columns.forEach((column,columnIndex)=>{const raw=(record[columnIndex]??"").trim();values[column]=numericColumns.has(column)?parseCsvNumber(raw,fieldLabels[column]??column):raw===""?null:raw;});
    if(values.isi_per_satuan_beli==null)values.isi_per_satuan_beli=1;
    if(values.aktif==null)values.aktif="YA";
    return values;
  }).filter(row=>Object.values(row).some(value=>value!==null&&String(value).trim()!==""));
  if(!rows.length)throw new Error("Belum ada data produk pada file CSV.");
  if(rows.length>5000)throw new Error("Maksimal 5.000 baris produk dalam satu kali import.");
  return rows;
}
async function downloadTemplate() {
  const ExcelJS = await loadExcelJs();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "JalurStok";
  workbook.created = new Date();

  const sheet = workbook.addWorksheet("Produk");
  sheet.addRow(columns);
  sheet.addRow([
    "CONTOH-HAPUS", "8990000000001", "Contoh Kampas Rem Depan", "Honda",
    "PCS", "BOX", 10, 25000, 35000, 32000, 10, "YA"
  ]);
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.autoFilter = "A1:L1";
  const widths = [18, 20, 34, 20, 18, 18, 22, 18, 18, 18, 20, 12];
  widths.forEach((width, index) => { sheet.getColumn(index + 1).width = width; });
  sheet.getColumn(1).numFmt = "@";
  sheet.getColumn(2).numFmt = "@";
  const header = sheet.getRow(1) as unknown as { font: Record<string, unknown>; height: number; fill: Record<string, unknown>; alignment: Record<string, unknown> };
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF102B5C" } };
  header.alignment = { vertical: "middle", horizontal: "center" };
  header.height = 28;
  sheet.dataValidations.add("E2:E5001", { type: "list", allowBlank: true, formulae: ['"PCS,BOX,BOTOL,SET"'] });
  sheet.dataValidations.add("L2:L5001", { type: "list", allowBlank: true, formulae: ['"YA,TIDAK"'] });

  const guide = workbook.addWorksheet("Panduan");
  guide.addRow(["PANDUAN IMPORT PRODUK JALURSTOK"]);
  guide.addRow(["1", "Isi data pada sheet Produk. Baris CONTOH-HAPUS hanya contoh dan wajib dihapus sebelum upload."]);
  guide.addRow(["2", "Kolom wajib: sku, nama_produk, satuan_dasar, harga_modal, harga_ecer."]);
  guide.addRow(["3", "SKU harus unik dalam satu usaha. Barcode opsional, tetapi tidak boleh dipakai dua produk."]);
  guide.addRow(["4", "Harga diisi angka tanpa mengetik simbol Rp. Nilai 0 diperbolehkan."]);
  guide.addRow(["5", "isi_per_satuan_beli default 1. aktif diisi YA atau TIDAK."]);
  guide.addRow(["6", "Import Batch 1 hanya mengelola katalog dan harga. Import ini TIDAK mengubah stok."]);
  guide.addRow(["7", "Stok masuk dan penyesuaian tetap dilakukan melalui menu stok JalurStok."]);
  guide.addRow(["8", "Simpan file sebagai .xlsx dan jangan mengubah nama header pada baris pertama."]);
  guide.getColumn(1).width = 12;
  guide.getColumn(2).width = 110;
  guide.views = [{ state: "frozen", ySplit: 1 }];
  const guideHeader = guide.getRow(1) as unknown as { font: Record<string, unknown>; height: number };
  guideHeader.font = { bold: true, color: { argb: "FF102B5C" }, size: 14 };
  guideHeader.height = 28;

  const buffer = await workbook.xlsx.writeBuffer();
  downloadBlob(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "Template-Produk-JalurStok.xlsx");
}

function readCell(value: unknown): ExcelCellValue {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean" || value instanceof Date) return value;
  if (typeof value === "object") {
    const cell = value as { text?: unknown; result?: unknown; richText?: Array<{ text?: string }> };
    if (typeof cell.text === "string") return cell.text;
    if (cell.result !== undefined) return readCell(cell.result);
    if (Array.isArray(cell.richText)) return cell.richText.map(item => item.text ?? "").join("");
  }
  return String(value);
}

async function parseWorkbook(file: File): Promise<Record<string, ExcelCellValue>[]> {
  const ExcelJS = await loadExcelJs();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const sheet = workbook.getWorksheet("Produk");
  if (!sheet) throw new Error("Sheet Produk tidak ditemukan. Gunakan Template Resmi JalurStok.");
  const headerValues = columns.map((_, index) => {
    const value = readCell(sheet.getRow(1).getCell(index + 1).value);
    return String(value ?? "").trim().toLocaleLowerCase("id-ID");
  });
  if (headerValues.some((value, index) => value !== columns[index])) {
    throw new Error("Header Excel tidak sesuai Template Resmi JalurStok. Jangan mengubah nama atau urutan kolom.");
  }
  const rows: Record<string, ExcelCellValue>[] = [];
  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    const values: Record<string, ExcelCellValue> = {};
    let hasValue = false;
    columns.forEach((column, index) => {
      const value = readCell(row.getCell(index + 1).value);
      values[column] = value;
      if (value !== null && String(value).trim() !== "") hasValue = true;
    });
    if (hasValue) rows.push(values);
  }
  if (!rows.length) throw new Error("Belum ada data produk pada sheet Produk.");
  if (rows.length > 5000) throw new Error("Maksimal 5.000 baris produk dalam satu kali import.");
  return rows;
}

function downloadFailureReport(rows: ImportSummary["rows"]) {
  const quote = (value: unknown) => '"' + String(value ?? "").replace(/"/g, '""') + '"';
  const csv = [
    ["Baris Excel", "SKU", "Status", "Keterangan"].map(quote).join(","),
    ...rows.filter(row => ["SKIPPED", "ERROR", "INVALID"].includes(row.status))
      .map(row => [row.row_number, row.sku ?? "", row.status, row.message].map(quote).join(","))
  ].join("\r\n");
  downloadBlob(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }), "Laporan-Import-Produk.csv");
}

export default function ProductImportModal({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [duplicateMode, setDuplicateMode] = useState<DuplicateMode>("SKIP");
  const [filter, setFilter] = useState<"ALL" | PreviewStatus>("ALL");
  const [fileName, setFileName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [locations, setLocations] = useState<ImportLocation[]>([]);
  const [initialStockLocation, setInitialStockLocation] = useState("");
  const [pasteText,setPasteText]=useState("");

  useEffect(() => {
    let active = true;
    apiFetch<ApiResult<ImportLocation[]>>("/api/locations").then(response => {
      if (!active) return;
      if (!response.ok) {
        setError(response.data.message || "Gagal memuat lokasi stok awal.");
        return;
      }
      const available = (response.data.data ?? []).filter(location => !location.is_locked);
      setLocations(available);
      setInitialStockLocation(current => current || available[0]?.id || "");
    }).catch(() => {
      if (active) setError("Koneksi gagal. Lokasi stok awal belum dapat dimuat.");
    });
    return () => { active = false; };
  }, []);

  const visibleRows = useMemo(() => filter === "ALL" ? rows : rows.filter(row => row.status === filter), [rows, filter]);
  const counts = useMemo(() => ({
    newCount: rows.filter(row => row.status === "NEW").length,
    duplicateCount: rows.filter(row => row.status === "DUPLICATE").length,
    warningCount: rows.filter(row => row.status === "WARNING_SIMILAR").length,
    invalidCount: rows.filter(row => row.status === "INVALID").length
  }), [rows]);

  async function handlePasteImport() {
    if (!pasteText.trim() || loading) return;
    setError(""); setSummary(null); setRows([]); setFileName("Tempelan Excel atau Google Sheets"); setLoading(true);
    try {
      if (pasteText.length > 10 * 1024 * 1024) throw new Error("Teks tempelan maksimal 10 MB.");
      const file = new File([pasteText], "tempelan-produk.csv", { type: "text/csv;charset=utf-8" });
      const parsedRows = await parseCsvFile(file);
      const response = await apiFetch<ApiResult<{ rows: Array<Omit<PreviewRow, "action" | "initial_stock">>; total_rows: number }>>("/api/products/import/preview", { method: "POST", body: JSON.stringify({ rows: parsedRows }) });
      if (!response.ok || !response.data.data) throw new Error(response.data.message || "Pemeriksaan data tempelan gagal.");
      setRows(response.data.data.rows.map(row => ({ ...row, action: row.status === "NEW" ? "INSERT" : row.status === "INVALID" ? "INVALID" : "SKIP", initial_stock: 0 })));
      setIdempotencyKey(crypto.randomUUID());
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Data tempelan tidak dapat dibaca."); }
    finally { setLoading(false); }
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError("");
    setSummary(null);
    setRows([]);
    setFileName(file.name);
    setLoading(true);
    try {
      const extension=file.name.toLocaleLowerCase("id-ID").split(".").pop();
      if(extension!=="xlsx"&&extension!=="csv")throw new Error("Pilih file .xlsx atau .csv Template JalurStok.");
      if(file.size>10*1024*1024)throw new Error("Ukuran file maksimal 10 MB.");
      const parsedRows=extension==="csv"?await parseCsvFile(file):await parseWorkbook(file);
      const response = await apiFetch<ApiResult<{
        rows: Array<Omit<PreviewRow, "action" | "initial_stock">>;
        total_rows: number;
      }>>("/api/products/import/preview", {
        method: "POST",
        body: JSON.stringify({ rows: parsedRows })
      });
      if (!response.ok || !response.data.data) throw new Error(response.data.message || "Pemeriksaan file import gagal.");
      setRows(response.data.data.rows.map(row => ({
        ...row,
        action: row.status === "NEW" ? "INSERT" : row.status === "INVALID" ? "INVALID" : "SKIP",
        initial_stock: 0
      })));
      setIdempotencyKey(crypto.randomUUID());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "File import tidak dapat dibaca.");
    } finally {
      setLoading(false);
      event.target.value = "";
    }
  }

  function changeDuplicateMode(mode: DuplicateMode) {
    setDuplicateMode(mode);
    setRows(current => current.map(row => row.status === "DUPLICATE" && row.product_id
      ? { ...row, action: mode === "UPDATE" ? "UPDATE" : "SKIP" }
      : row));
  }

  function changeRowAction(rowNumber: number, action: ImportAction) {
    setRows(current => current.map(row => row.row_number === rowNumber ? { ...row, action } : row));
  }

  async function commitImport() {
    if (!rows.length || loading || summary) return;
    setLoading(true);
    setError("");
    try {
      const response = await apiFetch<ApiResult<ImportSummary>>("/api/products/import/commit", {
        method: "POST",
        body: JSON.stringify({
          idempotency_key: idempotencyKey,
          duplicate_mode: duplicateMode,
          location_id: rows.some(row => row.status === "NEW" && row.action === "INSERT" && row.initial_stock > 0) ? initialStockLocation : null,
          rows: rows.map(row => ({
            row_number: row.row_number,
            status: row.status,
            action: row.action,
            product_id: row.product_id,
            data: row.data,
            initial_stock: row.status === "NEW" && row.action === "INSERT" ? row.initial_stock : 0,
            message: row.reasons.join(" ")
          }))
        })
      });
      if (!response.ok || !response.data.data) throw new Error(response.data.message || "Import produk gagal diproses.");
      setSummary(response.data.data);
      onImported();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Koneksi terputus. Gunakan tombol import kembali dengan file yang sama.");
    } finally {
      setLoading(false);
    }
  }

  const buttonClass = "min-h-11 rounded-xl px-4 py-2.5 text-sm font-semibold";
  return <Modal open={true} onClose={onClose} title="Import Produk" className="max-w-5xl"><div className="flex max-h-[92dvh] flex-col overflow-hidden"><div className="border-b border-slate-200 px-4 pb-4 sm:px-5"><p className="text-sm text-slate-600">Masukkan banyak produk sekaligus menggunakan template resmi JalurStok.</p></div><div className="min-h-0 space-y-4 overflow-y-auto p-4 sm:p-5">
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-950">
          <strong>Produk baru langsung Aktif.</strong> Import tidak menambah atau mengubah stok untuk baris Duplikat, Perbarui, atau Lewati. Stok awal opsional hanya diproses untuk baris produk baru melalui RPC Stok Masuk resmi dan tercatat pada kartu mutasi.
        </div>

        {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

        {!summary && <>
          <section className="space-y-2 rounded-xl border border-slate-200 p-3">
            <label htmlFor="product-import-paste" className="block text-sm font-bold text-slate-800">Tempel dari Excel / Google Sheets</label>
            <p className="text-xs leading-5 text-slate-500">Salin header beserta data (kolom dipisahkan tab), lalu tempel di sini. Header harus sama dengan Template CSV JalurStok.</p>
            <textarea id="product-import-paste" value={pasteText} onChange={event=>setPasteText(event.target.value)} rows={5} disabled={loading} placeholder="sku\tbarcode\tnama_produk\t..." className="w-full rounded-xl border border-slate-300 p-3 text-xs font-mono disabled:bg-slate-50"/>
            <div className="flex justify-end"><button type="button" disabled={loading||!pasteText.trim()} onClick={()=>void handlePasteImport()} className={buttonClass+" bg-[#0D9488] text-white disabled:opacity-50"}>{loading?"Memeriksa tempelan...":"Periksa Tempelan"}</button></div>
          </section>
          <div className="grid gap-3 sm:grid-cols-2">
            <button type="button" disabled={loading} onClick={() => void downloadTemplate().catch(caught => setError(caught instanceof Error ? caught.message : "Template Excel gagal dibuat."))} className={buttonClass + " flex items-center justify-center gap-2 border border-slate-300 text-slate-700 disabled:opacity-50"}>
              <FileSpreadsheet size={18}/> Download Template Excel
            </button>
            <button type="button" disabled={loading} onClick={downloadCsvTemplate} className={buttonClass + " flex items-center justify-center gap-2 border border-emerald-300 text-emerald-800 disabled:opacity-50"}>
              <Download size={18}/> Download Template CSV
            </button>
            <label className={buttonClass + " flex cursor-pointer items-center justify-center gap-2 bg-[#102b5c] text-white sm:col-span-2 " + (loading ? "pointer-events-none opacity-50" : "")}>
              <Upload size={18}/> {loading ? "Memeriksa file..." : "Pilih File .xlsx atau .csv"}
              <input type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" disabled={loading} onChange={handleFileChange} className="sr-only"/>
            </label>
          </div>
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">Jika pemilih file di HP sering menutup halaman, gunakan file .csv yang lebih ringan atau lakukan import melalui browser laptop/PC.</p>
          {fileName && <p className="text-xs text-slate-500">File: {fileName}</p>}
          <p className="text-xs leading-5 text-slate-500">Maksimal 10 MB dan 5.000 baris. Hapus baris contoh CONTOH-HAPUS sebelum mengunggah. Jangan mengubah nama atau urutan header.</p>
        </>}

        {rows.length > 0 && !summary && <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-xl bg-emerald-50 p-3"><p className="text-2xl font-bold text-emerald-700">{counts.newCount}</p><p className="text-xs text-emerald-800">Produk baru</p></div>
            <div className="rounded-xl bg-amber-50 p-3"><p className="text-2xl font-bold text-amber-700">{counts.duplicateCount}</p><p className="text-xs text-amber-800">Duplikat</p></div>
            <div className="rounded-xl bg-orange-50 p-3"><p className="text-2xl font-bold text-orange-700">{counts.warningCount}</p><p className="text-xs text-orange-800">Nama mirip</p></div>
            <div className="rounded-xl bg-red-50 p-3"><p className="text-2xl font-bold text-red-700">{counts.invalidCount}</p><p className="text-xs text-red-800">Bermasalah</p></div>
          </div>

          <label className="block max-w-sm space-y-1"><span className="text-xs font-semibold text-slate-700">Lokasi Stok Awal untuk produk baru</span><select value={initialStockLocation} onChange={event=>setInitialStockLocation(event.target.value)} className="min-h-10 w-full rounded-lg border border-slate-300 px-3" disabled={!locations.length}><option value="">Pilih lokasi stok</option>{locations.map(location=><option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
              Tampilkan
              <select value={filter} onChange={event => setFilter(event.target.value as typeof filter)} className="min-h-10 rounded-lg border border-slate-300 px-2">
                <option value="ALL">Semua baris</option>
                <option value="DUPLICATE">Duplikat</option>
                <option value="WARNING_SIMILAR">Nama mirip</option>
                <option value="INVALID">Bermasalah</option>
                <option value="NEW">Produk baru</option>
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
              Jika produk sudah ada
              <select value={duplicateMode} onChange={event => changeDuplicateMode(event.target.value as DuplicateMode)} className="min-h-10 rounded-lg border border-slate-300 px-2">
                <option value="SKIP">Lewati produk lama</option>
                <option value="UPDATE">Perbarui produk lama</option>
              </select>
            </label>
          </div>

          <div className="max-h-[38vh] overflow-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[760px] border-collapse text-left text-xs">
              <thead className="sticky top-0 bg-slate-100 text-slate-700">
                <tr><th className="p-3">Baris</th><th className="p-3">SKU / Produk</th><th className="p-3">Status</th><th className="p-3">Keterangan</th><th className="p-3">Stok Awal</th><th className="p-3">Tindakan</th></tr>
              </thead>
              <tbody>
                {visibleRows.map(row => <tr key={row.row_number} className="border-t border-slate-100 align-top">
                  <td className="p-3 tabular-nums">{row.row_number}</td>
                  <td className="p-3"><strong>{String(row.data?.sku ?? "—")}</strong><p className="mt-1 text-slate-500">{String(row.data?.name ?? "Data tidak valid")}</p>{row.product_label && <p className="mt-1 text-blue-700">Cocok: {row.product_label}</p>}</td>
                  <td className="p-3"><span className={"inline-flex rounded-full px-2 py-1 font-semibold " + (row.status === "NEW" ? "bg-emerald-100 text-emerald-800" : row.status === "INVALID" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800")}>{row.status === "NEW" ? "Baru" : row.status === "DUPLICATE" ? "Duplikat" : row.status === "WARNING_SIMILAR" ? "Nama mirip" : "Bermasalah"}</span></td>
                  <td className="max-w-xs whitespace-normal p-3 text-slate-600">{row.reasons.join(" ")}{row.duplicate_of_row && " Duplikat baris " + row.duplicate_of_row + "."}</td>
                  <td className="p-3"><input aria-label={"Stok awal baris " + row.row_number} type="number" min="0" max="1000000" step="1" inputMode="numeric" value={row.initial_stock} disabled={row.status !== "NEW" || row.action !== "INSERT"} onChange={event=>setRows(current=>current.map(item=>item.row_number===row.row_number?{...item,initial_stock:Math.max(0,Math.min(1000000,Math.floor(Number(event.target.value)||0)))}:item))} className="w-24 rounded-lg border border-slate-300 px-2 py-2 disabled:bg-slate-100 disabled:text-slate-400"/></td>
                  <td className="p-3">
                    <select aria-label={"Tindakan baris " + row.row_number} value={row.action} onChange={event => changeRowAction(row.row_number, event.target.value as ImportAction)} disabled={row.status === "INVALID" || (row.status === "DUPLICATE" && !row.product_id)} className="min-h-9 rounded-lg border border-slate-300 px-2">
                      {row.status === "NEW" && <option value="INSERT">Tambahkan</option>}
                      {row.status === "DUPLICATE" && <><option value="SKIP">Lewati</option>{row.product_id && <option value="UPDATE">Perbarui</option>}</>}
                      {row.status === "WARNING_SIMILAR" && <><option value="SKIP">Lewati</option><option value="INSERT">Tetap tambahkan</option></>}
                      {row.status === "INVALID" && <option value="INVALID">Perbaiki Excel</option>}
                    </select>
                  </td>
                </tr>)}
              </tbody>
            </table>
          </div>
        </>}
        {summary && <div className="space-y-4">
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-emerald-900"><CheckCircle2 size={20}/><strong>Import selesai diproses.</strong></div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-xl bg-emerald-50 p-3"><p className="text-2xl font-bold text-emerald-700">{summary.inserted_count}</p><p className="text-xs">Ditambahkan</p></div>
            <div className="rounded-xl bg-blue-50 p-3"><p className="text-2xl font-bold text-blue-700">{summary.updated_count}</p><p className="text-xs">Diperbarui</p></div>
            <div className="rounded-xl bg-amber-50 p-3"><p className="text-2xl font-bold text-amber-700">{summary.skipped_count}</p><p className="text-xs">Dilewati</p></div>
            <div className="rounded-xl bg-red-50 p-3"><p className="text-2xl font-bold text-red-700">{summary.error_count}</p><p className="text-xs">Bermasalah</p></div>
          </div>
          {(summary.error_count > 0 || summary.skipped_count > 0) && <button type="button" onClick={() => downloadFailureReport(summary.rows)} className={buttonClass + " flex items-center gap-2 border border-slate-300 text-slate-700"}><Download size={17}/> Download Laporan Baris Dilewati / Gagal</button>}
          <p className="text-sm text-slate-600">Produk yang berhasil diimport langsung tersedia di daftar Produk dan tetap dapat diedit seperti produk yang ditambahkan manual.</p>
        </div>}
      </div>

      <footer className="flex flex-wrap justify-end gap-2 border-t border-slate-200 p-4">
        <button type="button" onClick={onClose} className={buttonClass + " border border-slate-300 text-slate-700"}>{summary ? "Tutup" : "Batal"}</button>
        {!summary && rows.length > 0 && <button type="button" disabled={loading || (rows.some(row=>row.status==="NEW"&&row.action==="INSERT"&&row.initial_stock>0)&&!initialStockLocation)} onClick={() => void commitImport()} className={buttonClass + " bg-[#102b5c] text-white disabled:opacity-50"}>{loading ? "Memproses..." : "Konfirmasi Import"}</button>}
      </footer>
    </div>
  </Modal>;
}
