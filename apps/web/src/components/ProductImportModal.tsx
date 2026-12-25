import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import { Modal } from "./ui";
import { apiFetch } from "../lib/api";
import { Download, Upload, CheckCircle2, AlertTriangle } from "lucide-react";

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
const templateColumns = [...columns, "stok_awal"];
const requiredImportColumns = ["sku", "nama_produk", "harga_ecer"] as const;
const headerAliases: Record<string, string> = {
  kode: "sku", kodebarang: "sku", kodeproduk: "sku", kodesku: "sku", sku: "sku",
  barcode: "barcode", kodebarcode: "barcode",
  nama: "nama_produk", namabarang: "nama_produk", namaproduk: "nama_produk", produk: "nama_produk",
  merk: "merek", brand: "merek", merek: "merek",
  satuan: "satuan_dasar", satuandasar: "satuan_dasar", unit: "satuan_dasar",
  satuanbeli: "satuan_beli", unitbeli: "satuan_beli",
  isipersatuanbeli: "isi_per_satuan_beli", isiperunitbeli: "isi_per_satuan_beli", konversi: "isi_per_satuan_beli",
  hpp: "harga_modal", modal: "harga_modal", hargabeli: "harga_modal", hargamodal: "harga_modal",
  hargajual: "harga_ecer", ecer: "harga_ecer", harga: "harga_ecer", hargaecer: "harga_ecer",
  hargagrosir: "harga_grosir", grosir: "harga_grosir",
  minqty: "min_qty_grosir", minqtygrosir: "min_qty_grosir", minimalqty: "min_qty_grosir", qtyminimal: "min_qty_grosir",
  aktif: "aktif", status: "aktif", statusaktif: "aktif",
  stok: "stok_awal", stokawal: "stok_awal", qtyawal: "stok_awal", stokawalproduk: "stok_awal"
};
function normalizeHeaderKey(value: string): string {
  const key = value.normalize("NFKD").replace(/[\\u0300-\\u036f]/g, "").toLocaleLowerCase("id-ID").replace(/[^a-z0-9]/g, "");
  return headerAliases[key] ?? key;
}

const fieldLabels: Record<string, string> = {
  sku: "SKU", barcode: "Barcode", nama_produk: "Nama Produk", merek: "Merek",
  satuan_dasar: "Satuan Dasar", satuan_beli: "Satuan Beli",
  isi_per_satuan_beli: "Isi per Satuan Beli", harga_modal: "Harga Modal",
  harga_ecer: "Harga Ecer", harga_grosir: "Harga Grosir",
  min_qty_grosir: "Minimal Qty Grosir", aktif: "Aktif"
};

type ImportCellValue = string | number | boolean | Date | null;

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function downloadCsvTemplate() {
  const example = ["CONTOH-HAPUS", "8990000000001", "Contoh Kampas Rem Depan", "Honda", "PCS", "BOX", "10", "25000", "35000", "32000", "10", "YA", "0"];
  const quote = (value: string) => '"' + value.replace(/"/g, '""') + '"';
  const content = "\uFEFF" + [templateColumns, example].map(row => row.map(value => quote(String(value))).join(";")).join("\r\n");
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
  const delimiter=countDelimiter("\t")>Math.max(countDelimiter(";"),countDelimiter(","))?"\t":countDelimiter(";")>countDelimiter(",")?";":",";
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
async function parseCsvFile(file:File):Promise<{rows:Record<string,ImportCellValue>[];initialStocks:number[];skippedExampleCount:number}>{
  const records=parseCsvRecords(await file.text());if(!records.length)throw new Error("File CSV masih kosong.");
  const headers=records[0].map(value=>normalizeHeaderKey(value.trim()));
  const mappedColumns=headers.map(value=>columns.includes(value)||value==="stok_awal"?value:null);
  const missing=requiredImportColumns.filter(column=>!mappedColumns.includes(column));
  if(missing.length)throw new Error("Kolom wajib belum ditemukan: "+missing.join(", ")+". Periksa header CSV atau tempelan.");
  const duplicates=mappedColumns.filter((value,index)=>value!==null&&mappedColumns.indexOf(value)!==index);
  if(duplicates.length)throw new Error("Header kolom "+duplicates[0]+" muncul lebih dari satu kali.");
  const numericColumns=new Set(["isi_per_satuan_beli","harga_modal","harga_ecer","harga_grosir","min_qty_grosir","stok_awal"]);
  const rows:Record<string,ImportCellValue>[]=[];const initialStocks:number[]=[];let skippedExampleCount=0;
  for(let rowIndex=1;rowIndex<records.length;rowIndex++){
    const record=records[rowIndex];
    if(record.length>headers.length)throw new Error("Jumlah kolom pada baris "+(rowIndex+1)+" tidak sesuai header.");
    const values:Record<string,ImportCellValue>={};columns.forEach(column=>{values[column]=null;});
    let initialStock=0;
    mappedColumns.forEach((column,columnIndex)=>{
      if(!column)return;
      const raw=(record[columnIndex]??"").trim();
      if(column==="stok_awal"){const parsed=parseCsvNumber(raw,"Stok Awal");if(parsed!==null&&(!Number.isInteger(parsed)||parsed<0||parsed>1000000))throw new Error("Stok Awal harus bilangan bulat antara 0 dan 1.000.000.");initialStock=parsed??0;return;}
      values[column]=numericColumns.has(column)?parseCsvNumber(raw,fieldLabels[column]??column):raw===""?null:raw;
    });
    if(String(values.sku??"").trim().toLocaleUpperCase("id-ID")==="CONTOH-HAPUS"){skippedExampleCount++;continue;}
    if(Object.values(values).every(value=>value===null||String(value).trim()==="")&&initialStock===0)continue;
    if(values.isi_per_satuan_beli==null)values.isi_per_satuan_beli=1;
    if(values.aktif==null)values.aktif="YA";
    rows.push(values);initialStocks.push(initialStock);
  }
  if(!rows.length&&skippedExampleCount===0)throw new Error("Belum ada data produk pada file CSV.");
  if(rows.length>5000)throw new Error("Maksimal 5.000 baris produk dalam satu kali import.");
  return {rows,initialStocks,skippedExampleCount};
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
  const [skippedExampleCount,setSkippedExampleCount]=useState(0);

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
    setError(""); setSummary(null); setRows([]); setSkippedExampleCount(0); setFileName("Tempelan Excel atau Google Sheets"); setLoading(true);
    try {
      if (pasteText.length > 10 * 1024 * 1024) throw new Error("Teks tempelan maksimal 10 MB.");
      const file = new File([pasteText], "tempelan-produk.csv", { type: "text/csv;charset=utf-8" });
      const parsedRows = await parseCsvFile(file);
      setSkippedExampleCount(parsedRows.skippedExampleCount);
      if (!parsedRows.rows.length) return;
      const response = await apiFetch<ApiResult<{ rows: Array<Omit<PreviewRow, "action" | "initial_stock">>; total_rows: number }>>("/api/products/import/preview", { method: "POST", body: JSON.stringify({ rows: parsedRows.rows }) });
      if (!response.ok || !response.data.data) throw new Error(response.data.message || "Pemeriksaan data tempelan gagal.");
      setRows(response.data.data.rows.map((row,index) => ({ ...row, action: row.status === "NEW" ? "INSERT" : row.status === "INVALID" ? "INVALID" : "SKIP", initial_stock: row.status === "NEW" ? (parsedRows.initialStocks[index] ?? 0) : 0 })));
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
    setSkippedExampleCount(0);
    setFileName(file.name);
    setLoading(true);
    try {
      const extension=file.name.toLocaleLowerCase("id-ID").split(".").pop();
      if(extension!=="csv")throw new Error("Pilih file .csv Template JalurStok. File .xlsx tidak didukung; simpan sebagai CSV atau tempel langsung dari Excel/Google Sheets.");
      if(file.size>10*1024*1024)throw new Error("Ukuran file maksimal 10 MB.");
      const parsedRows=await parseCsvFile(file);
      setSkippedExampleCount(parsedRows.skippedExampleCount);
      if (!parsedRows.rows.length) return;
      const response = await apiFetch<ApiResult<{
        rows: Array<Omit<PreviewRow, "action" | "initial_stock">>;
        total_rows: number;
      }>>("/api/products/import/preview", {
        method: "POST",
        body: JSON.stringify({ rows: parsedRows.rows })
      });
      if (!response.ok || !response.data.data) throw new Error(response.data.message || "Pemeriksaan file import gagal.");
      setRows(response.data.data.rows.map((row,index) => ({
        ...row,
        action: row.status === "NEW" ? "INSERT" : row.status === "INVALID" ? "INVALID" : "SKIP",
        initial_stock: row.status === "NEW" ? (parsedRows.initialStocks[index] ?? 0) : 0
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
            <p className="text-xs leading-5 text-slate-500">Salin header beserta data dari Excel atau Google Sheets, lalu tempel di sini. Header dikenali otomatis dalam bahasa Indonesia; urutan kolom bebas.</p>
            <textarea id="product-import-paste" value={pasteText} onChange={event=>setPasteText(event.target.value)} rows={5} disabled={loading} placeholder="SKU; Barcode; Nama Produk; Harga Ecer; Stok Awal (opsional)" className="w-full rounded-xl border border-slate-300 p-3 text-xs font-mono disabled:bg-slate-50"/>
            <div className="flex justify-end"><button type="button" disabled={loading||!pasteText.trim()} onClick={()=>void handlePasteImport()} className={buttonClass+" bg-[#0D9488] text-white disabled:opacity-50"}>{loading?"Memeriksa tempelan...":"Periksa Tempelan"}</button></div>
          </section>
          <div className="grid gap-3 sm:grid-cols-2">
            <button type="button" disabled={loading} onClick={downloadCsvTemplate} className={buttonClass + " flex items-center justify-center gap-2 border border-emerald-300 text-emerald-800 disabled:opacity-50"}>
              <Download size={18}/> Download Template CSV
            </button>
            <label className={buttonClass + " flex cursor-pointer items-center justify-center gap-2 bg-[#102b5c] text-white " + (loading ? "pointer-events-none opacity-50" : "")}>
              <Upload size={18}/> {loading ? "Memeriksa file..." : "Pilih File .csv"}
              <input type="file" accept=".csv,text/csv" disabled={loading} onChange={handleFileChange} className="sr-only"/>
            </label>
          </div>
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">Import hanya menerima file .csv atau tempelan langsung dari Excel/Google Sheets. Punya file .xlsx? Buka di Excel/Google Sheets lalu simpan sebagai CSV, atau salin seluruh tabel dan tempel di kolom di atas.</p>
          {fileName && <p className="text-xs text-slate-500">File: {fileName}</p>}
          <p className="text-xs leading-5 text-slate-500">Maksimal 10 MB dan 5.000 baris. Header dapat menggunakan alias bahasa Indonesia dan urutan kolom bebas. Baris contoh CONTOH-HAPUS dilewati otomatis.</p>
        </>}

        {skippedExampleCount > 0 && !summary && <p role="status" aria-live="polite" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{skippedExampleCount} baris contoh CONTOH-HAPUS otomatis dilewati dan tidak akan diimpor.</p>}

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
