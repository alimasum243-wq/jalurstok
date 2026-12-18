import { useRef, useState } from "react";
import { apiFetch } from "../lib/api";
import { downloadImportFailureReport, downloadProductTemplate, parseProductWorkbook, type ImportProductRow } from "../lib/excelImport";

type PreviewRow = { excel_row:number; status:string; import_allowed:boolean; reasons:string[]; product:{id:string;sku:string;name:string;brand:string|null;base_unit:string;is_active:boolean}|null; data:ImportProductRow };
type PreviewResponse = { success?:boolean; message?:string; data?:{rows:PreviewRow[];counts:{ready:number;duplicates:number;review:number;errors:number}} };
type CommitResponse = { success?:boolean; message?:string; data?:{batch_id:string;total:number;inserted:number;skipped:number;failed:number;failures:Array<{excel_row:number;sku:string;message:string}>}; idempotent_replay?:boolean };

export default function ProductExcelImport({ disabled, onImported }:{disabled:boolean;onImported:()=>Promise<void>|void}) {
  const inputRef=useRef<HTMLInputElement>(null);
  const [rows,setRows]=useState<PreviewRow[]>([]);
  const [decisions,setDecisions]=useState<Record<number,boolean>>({});
  const [counts,setCounts]=useState<PreviewResponse["data"] extends infer T ? T extends {counts:infer C}?C:never:never>();
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [error,setError]=useState("");
  const [idempotencyKey,setIdempotencyKey]=useState("");
  const [result,setResult]=useState<CommitResponse["data"]|null>(null);

  async function selectFile(file?:File) {
    if(!file||busy||disabled)return;
    setBusy(true);setError("");setMessage("");setResult(null);setRows([]);setCounts(undefined);
    try {
      const parsed=await parseProductWorkbook(file);
      const response=await apiFetch<PreviewResponse>("/api/products/import/preview",{method:"POST",body:JSON.stringify({rows:parsed})});
      if(!response.ok||!response.data.data)throw new Error(response.data.message||"Gagal memeriksa file Excel.");
      setRows(response.data.data.rows);setCounts(response.data.data.counts);
      setDecisions(Object.fromEntries(response.data.data.rows.map(row=>[row.excel_row,row.status==="READY"])));
      setIdempotencyKey(crypto.randomUUID());
      setMessage("Pemeriksaan selesai. Tinjau baris yang memerlukan keputusan sebelum import.");
    } catch(e) {setError(e instanceof Error?e.message:"File Excel tidak dapat dibaca.");}
    finally {setBusy(false);if(inputRef.current)inputRef.current.value="";}
  }
  async function commit() {
    if(!idempotencyKey||busy||disabled||!rows.length)return;
    setBusy(true);setError("");setMessage("");
    try {
      const response=await apiFetch<CommitResponse>("/api/products/import/commit",{method:"POST",body:JSON.stringify({idempotency_key:idempotencyKey,rows:rows.map(row=>row.data),decisions:Object.fromEntries(Object.entries(decisions).map(([key,value])=>[key,value===true]))})});
      if(!response.ok||!response.data.data)throw new Error(response.data.message||"Import belum berhasil. Gunakan tombol coba kembali dengan kunci import yang sama.");
      setResult(response.data.data);setMessage("Import selesai.");await onImported();
    } catch(e) {setError(e instanceof Error?e.message:"Koneksi terputus. Coba kembali; kunci import tetap sama.");}
    finally {setBusy(false);}
  }
  const count=(key:"ready"|"duplicates"|"review"|"errors")=>counts?.[key]??0;
  const reviewedCount=rows.filter(row=>["POSSIBLE_DUPLICATE","SIMILAR_NAME"].includes(row.status)).length;
  return <section className="space-y-4 rounded-2xl border border-blue-200 bg-blue-50/40 p-4 shadow-sm sm:p-5">
    <div><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold text-slate-900">Import Excel</h2><span className="rounded-full bg-blue-100 px-3 py-1 text-xs font-semibold text-blue-900">Batch 1: Template Resmi JalurStok</span></div><p className="mt-1 text-sm text-slate-600">Tambahkan banyak master produk sekaligus. Stok awal setiap produk tetap 0.</p></div>
    <div className="grid gap-3 sm:grid-cols-2">
      <button type="button" disabled={busy} onClick={()=>void downloadProductTemplate()} className="min-h-11 rounded-xl border border-[#102b5c] bg-white px-3 py-2 text-sm font-semibold text-[#102b5c]">Unduh Template Excel (.xlsx)</button>
      <label className="flex min-h-11 cursor-pointer items-center justify-center rounded-xl bg-[#102b5c] px-3 py-2 text-center text-sm font-semibold text-white hover:bg-[#183c78]"><span>{busy?"Memeriksa file...":"Pilih File Excel (.xlsx)"}</span><input ref={inputRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy||disabled} className="sr-only" onChange={event=>void selectFile(event.target.files?.[0])}/></label>
    </div>
    {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {message&&<p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
    {counts&&<><div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {[["Siap Import",count("ready"),"text-emerald-800"],["Duplikat (Dilewati)",count("duplicates"),"text-rose-800"],["Perlu Diperiksa",count("review"),"text-amber-800"],["Error Validasi",count("errors"),"text-red-800"]].map(([label,value,color])=><div key={String(label)} className="rounded-xl border border-slate-200 bg-white p-3"><p className="text-xs text-slate-500">{label}</p><p className={"mt-1 text-2xl font-bold tabular-nums "+color}>{value}</p></div>)}
    </div>
    <div className="space-y-2"><h3 className="font-semibold text-slate-900">Langkah 2 — Preview & Pemeriksaan Duplikat</h3>
      {rows.map(row=><article key={row.excel_row} className="space-y-2 rounded-xl border border-slate-200 bg-white p-3 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-semibold">{row.data.name||"Nama belum valid"} <span className="font-normal text-slate-500">· {row.data.sku||"Tanpa SKU"}</span></p><p className="text-xs text-slate-500">Baris Excel {row.excel_row} · {row.data.brand||"Tanpa merek"} · {row.data.base_unit}</p></div><span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold">{row.status==="READY"?"Siap":row.status==="VALIDATION_ERROR"?"Error":row.status==="DUPLICATE_SKU"||row.status==="DUPLICATE_BARCODE"?"Duplikat":row.status==="POSSIBLE_DUPLICATE"?"Kemungkinan sama":"Nama mirip"}</span></div>
        {row.reasons.map(reason=><p key={reason} className="text-xs text-rose-700">{reason}</p>)}
        {row.product&&<p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900">Produk pembanding: {row.product.name} · SKU {row.product.sku}{row.product.is_active?"":" · Nonaktif"}</p>}
        {["POSSIBLE_DUPLICATE","SIMILAR_NAME"].includes(row.status)&&<label className="flex min-h-10 items-center gap-2 text-sm font-semibold text-slate-800"><input type="checkbox" checked={decisions[row.excel_row]===true} onChange={event=>setDecisions(current=>({...current,[row.excel_row]:event.target.checked}))}/>Tetap Import produk ini</label>}
      </article>)}
    </div>
    <div className="flex flex-wrap items-center gap-2"><button type="button" disabled={disabled||busy||!rows.length||rows.every(row=>row.status==="VALIDATION_ERROR"||row.status.startsWith("DUPLICATE_")||(["POSSIBLE_DUPLICATE","SIMILAR_NAME"].includes(row.status)&&!decisions[row.excel_row]))} onClick={()=>void commit()} className="min-h-11 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">{busy?"Memproses...":"Konfirmasi & Import Produk"}</button><p className="text-xs text-slate-500">Baris yang tidak dipilih dan duplikat pasti akan dilewati.</p></div>
    </>}
    {result&&<div className="space-y-3 rounded-xl border border-emerald-200 bg-white p-4"><h3 className="font-bold text-slate-900">Langkah 3 — Laporan Hasil Import</h3><div className="grid grid-cols-3 gap-2 text-center"><div><p className="text-2xl font-bold text-emerald-700">{result.inserted}</p><p className="text-xs text-slate-500">Berhasil ditambahkan</p></div><div><p className="text-2xl font-bold text-amber-700">{result.skipped}</p><p className="text-xs text-slate-500">Dilewati</p></div><div><p className="text-2xl font-bold text-rose-700">{result.failed}</p><p className="text-xs text-slate-500">Gagal</p></div></div>{result.failures.length>0&&<button type="button" onClick={()=>downloadImportFailureReport(result.failures)} className="min-h-10 rounded-lg border border-[#102b5c] px-3 text-sm font-semibold text-[#102b5c]">Unduh Laporan Baris Bermasalah</button>}</div>}
    <p className="text-xs text-slate-500">Batas 1.000 baris per batch, ukuran file maksimal 10 MB. Import ini hanya menambah katalog; untuk mengisi stok gunakan menu Stok Masuk.</p>
  </section>;
}
