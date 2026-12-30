import { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
import { labelPayment } from "../lib/labels";
import { exportCsv } from "../lib/csv";
import ActionFeedback from "./ActionFeedback";
import { Modal, Drawer, Input, Select, Textarea, FilterToolbar, Badge, DataTable, SkeletonBlock, EmptyState } from "./ui";
import { useToast } from "./ui";


interface TxItem { id: string; product_id: string; qty: number; selling_price: number; subtotal: number; product?: { name: string; sku: string } | null; }
interface ReturnItem { transaction_item_id: string; qty: number; refund_subtotal: number; }
interface CustomerReturn { id: string; reason: string; settlement_type: "CASH_REFUND" | "NON_CASH_REFUND" | "EXCHANGE"; total_refund: number; created_at: string; customer_return_items: ReturnItem[]; }
interface TxLocation { id:string; name:string; }
interface Pagination { limit:number; offset:number; has_more:boolean; }
interface TxReceivable { status: string; due_date: string | null; total_amount: number; paid_amount: number; remaining_amount: number; }
interface Tx { id: string; verification_token?: string | null; invoice_number: string; total_amount: number; assigned_location_id?: string | null; cash_received?: number | null; change_amount?: number | null; payment_method: string; customer_name?: string | null; customer_phone?: string | null; created_at: string; voided_at?: string | null; void_reason?: string | null; voided_by?: string | null; location?: { id?: string; name: string } | null; cashier?: { name: string } | null; receivable?: TxReceivable | null; transaction_items: TxItem[]; customer_returns?: CustomerReturn[]; }
const txReceiptStatus = (tx: Tx): "LUNAS" | "BELUM LUNAS" | "DIBATALKAN" => tx.voided_at ? "DIBATALKAN" : tx.payment_method === "CREDIT" ? (tx.receivable && (tx.receivable.status === "PAID" || tx.receivable.remaining_amount <= 0) ? "LUNAS" : "BELUM LUNAS") : "LUNAS";
const money = (v: number) => "Rp" + Number(v || 0).toLocaleString("id-ID");
const formatInvoiceNumber = (invoice: string) => /^INV-/i.test(invoice) ? invoice : "#" + (invoice.length > 12 ? invoice.slice(-8) : invoice);
export default function TransactionsView({ businessName, businessLogoUrl = null, businessPhone = null, businessAddress = null, subscriptionStatus = "", role = "CASHIER", readOnly = false }: { businessName: string; businessLogoUrl?: string | null; businessPhone?: string | null; businessAddress?: string | null; subscriptionStatus?: string; role?: string; readOnly?: boolean }) {
  const [rows, setRows] = useState<Tx[]>([]);
  const [detailId, setDetailId] = useState<string | null>(null);
  const { toast } = useToast();
  const [dailyTotal, setDailyTotal] = useState(0);
  const [dailyCount,setDailyCount]=useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [query,setQuery]=useState("");
  const [paymentFilter,setPaymentFilter]=useState("ALL");
  const [offset,setOffset]=useState(0);
  const [hasMore,setHasMore]=useState(false);
  const [locations,setLocations]=useState<TxLocation[]>([]);
  const [locationFilter,setLocationFilter]=useState("ALL");
  const [voidingId,setVoidingId]=useState<string|null>(null);
  const [voidReason,setVoidReason]=useState("");
  const [voidBusy,setVoidBusy]=useState(false);
  const [actionMessage,setActionMessage]=useState("");
  const [returningId,setReturningId]=useState<string|null>(null);
  const [returnReason,setReturnReason]=useState("");
  const [returnLocationId,setReturnLocationId]=useState("");
  const [returnSettlement,setReturnSettlement]=useState<"CASH_REFUND"|"NON_CASH_REFUND"|"EXCHANGE">("CASH_REFUND");
  const [refundMethod,setRefundMethod]=useState<"NON_CASH">("NON_CASH");
  const [returnQty,setReturnQty]=useState<Record<string,number>>({});
  const [returnCondition,setReturnCondition]=useState<Record<string,"SELLABLE"|"DAMAGED">>({});
  const [returnBusy,setReturnBusy]=useState(false);
  const load = async (nextOffset=0,append=false) => {
    setLoading(true);
    try {
      const params=new URLSearchParams({q:query,limit:"50",offset:String(nextOffset)});
      if(paymentFilter!=="ALL")params.set("payment_method",paymentFilter);
      const [r,summary]=await Promise.all([
        apiFetch<{data:Tx[];pagination?:Pagination;message?:string}>("/api/transactions?"+params),
        apiFetch<{data:{total:number;count:number};message?:string}>("/api/transactions/summary")
      ]);
      if(r.ok){setRows(current=>append?[...current,...(r.data.data??[])]:r.data.data??[]);setOffset(nextOffset);setHasMore(!!r.data.pagination?.has_more);setError("");}
      else setError(r.data.message??"Gagal memuat transaksi.");
      if(summary.ok){setDailyTotal(summary.data.data.total??0);setDailyCount(summary.data.data.count??0);}
      else if(r.ok)setError(summary.data.message??"Gagal memuat ringkasan omzet.");
    }catch{setError("Koneksi gagal. Riwayat transaksi belum dapat dimuat.");}
    finally{setLoading(false);}
  };
  const loadMore=()=>void load(offset+50,true);
  useEffect(()=>{const timer=window.setTimeout(()=>void load(0,false),300);return()=>window.clearTimeout(timer);},[query,paymentFilter]);
  useEffect(()=>{apiFetch<{data:TxLocation[]}>("/api/locations").then(r=>{if(r.ok)setLocations(r.data.data??[]);}).catch(()=>undefined);},[role]);
  const remainingQty = (tx: Tx, item: TxItem) => {
    const returned = (tx.customer_returns ?? []).flatMap(r => r.customer_return_items ?? []).filter(r => r.transaction_item_id === item.id).reduce((sum, r) => sum + Number(r.qty), 0);
    return Math.max(0, Number(item.qty) - returned);
  };
  async function submitReturn(tx: Tx) {
    if (readOnly || !returnReason.trim() || returnBusy) return;
    const items = tx.transaction_items.map(item => ({ transaction_item_id: item.id, qty: Number(returnQty[item.id] ?? 0), item_condition: returnCondition[item.id] ?? "SELLABLE" })).filter(item => item.qty > 0);
    if (!items.length || !returnLocationId) { setActionMessage("Pilih barang yang diretur dan lokasi penerimaan."); return; }
    setReturnBusy(true); setActionMessage("");
    try {
      const result = await apiFetch<{message?:string}>("/api/transactions/" + tx.id + "/returns", { method: "POST", body: JSON.stringify({ return_location_id: returnLocationId, reason: returnReason.trim(), settlement_type: returnSettlement, refund_payment_method: returnSettlement === "CASH_REFUND" ? "CASH" : returnSettlement === "NON_CASH_REFUND" ? refundMethod : null, items }) });
      if (!result.ok) throw new Error(result.data.message || "Retur gagal disimpan.");
      setReturningId(null); setReturnReason(""); setReturnQty({}); setReturnCondition({}); setReturnLocationId(""); setActionMessage("Retur pembeli berhasil dicatat · "+money(items.reduce((sum,item)=>sum+Number(tx.transaction_items.find(row=>row.id===item.transaction_item_id)?.selling_price??0)*item.qty,0))+" dikembalikan."); toast({ title: "Retur berhasil dicatat", message: tx.invoice_number, variant: "success" }); await load();
    } catch (error) { setActionMessage(error instanceof Error ? error.message : "Retur gagal disimpan."); }
    finally { setReturnBusy(false); }
  }
  async function voidTransaction(id:string) {
    if (readOnly || !voidReason.trim() || voidBusy) return;
    setVoidBusy(true); setActionMessage("");
    try {
      const result = await apiFetch<{message?:string}>(`/api/transactions/${id}/void`, { method: "POST", body: JSON.stringify({ reason: voidReason.trim() }) });
      if (!result.ok) throw new Error(result.data.message || "Pembatalan transaksi gagal.");
      setRows(current => current.map(row => row.id === id ? { ...row, voided_at: new Date().toISOString(), void_reason: voidReason.trim() } : row));
      setVoidingId(null); setVoidReason(""); setActionMessage("Transaksi dibatalkan. Stok barang dikembalikan ke lokasi asal.");
      toast({ title: "Transaksi dibatalkan", message: "Stok dikembalikan ke lokasi asal.", variant: "success" });
      await load();
    } catch (error) { setActionMessage(error instanceof Error ? error.message : "Pembatalan transaksi gagal."); }
    finally { setVoidBusy(false); }
  }
  if (loading && !rows.length) return <section className="animate-pulse motion-reduce:animate-none space-y-4" aria-label="Memuat transaksi"><SkeletonBlock className="h-9 w-56"/><SkeletonBlock className="h-28"/><SkeletonBlock className="h-20"/><SkeletonBlock className="h-32"/></section>;
  const filteredRows=rows.filter((tx)=>(paymentFilter==="ALL"||(paymentFilter==="NON_CASH"?tx.payment_method==="TRANSFER"||tx.payment_method==="QRIS":tx.payment_method===paymentFilter))&&(locationFilter==="ALL"||(tx.location?.id?tx.location.id===locationFilter:tx.location?.name===locations.find(l=>l.id===locationFilter)?.name)));
  const displayedTotal = filteredRows.reduce((sum, tx) => sum + Number(tx.total_amount || 0), 0);
  const selectedReturnTx = filteredRows.find(tx => tx.id === returningId) ?? null;
  const selectedVoidTx = filteredRows.find(tx => tx.id === voidingId) ?? null;
  const selectedDetailTx = rows.find(tx => tx.id === detailId) ?? null;
  const renderTransactionCard = (tx: Tx, isDetail = false) => <article key={tx.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      {!isDetail && <div className="mb-2 flex justify-end"><button type="button" onClick={()=>setDetailId(tx.id)} className="min-h-11 rounded-lg border border-js-navy px-3 text-xs font-semibold text-js-navy">Detail</button></div>}
      <div className="flex flex-wrap items-start justify-between gap-2"><div><p title={tx.id} className="font-mono text-xs tabular-nums font-semibold">{formatInvoiceNumber(tx.invoice_number)}</p><p className="text-xs text-slate-500">{new Date(tx.created_at).toLocaleString("id-ID",{timeZone:"Asia/Jakarta"})} · {tx.location?.name ?? "Lokasi"} · {tx.cashier?.name ?? "Kasir"}</p></div><div className="flex flex-col items-end gap-1"><strong className="tabular-nums">{money(Number(tx.total_amount))}</strong>{tx.voided_at?<span className="rounded-full bg-rose-100 px-2.5 py-1 text-xs font-bold text-rose-800">DIBATALKAN</span>:tx.payment_method==="CREDIT"?<span className={"rounded-full px-2.5 py-1 text-xs font-bold "+(txReceiptStatus(tx)==="LUNAS"?"bg-emerald-100 text-emerald-800":"bg-amber-100 text-amber-900")}>{txReceiptStatus(tx)==="LUNAS"?"KREDIT · LUNAS":"BELUM LUNAS"}</span>:null}</div></div>
      <div className="my-3 space-y-1 border-y py-2 text-sm">{tx.transaction_items.map((item) => <div key={item.id} className="flex justify-between gap-3"><span>{item.product?.name ?? item.product_id} ({item.product?.sku ?? "-"}) × {item.qty}</span><span className="tabular-nums">{money(Number(item.subtotal))}</span></div>)}</div>
      {(tx.customer_returns??[]).length>0&&<div className="my-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950"><strong>{tx.transaction_items.every(item=>remainingQty(tx,item)===0)?"SUDAH DIRETUR":"RETUR SEBAGIAN"}</strong>{(tx.customer_returns??[]).map(ret=><p key={ret.id} className="mt-1">{new Date(ret.created_at).toLocaleString("id-ID",{timeZone:"Asia/Jakarta"})} · {ret.settlement_type==="CASH_REFUND"?"Pengembalian Tunai":ret.settlement_type==="NON_CASH_REFUND"?"Pengembalian Non-Tunai":"Tukar Barang"} · {money(Number(ret.total_refund))} · {ret.reason}</p>)}</div>}

      <div className="flex flex-wrap items-center justify-between gap-2"><span className="inline-flex rounded-full bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-800">{labelPayment(tx.payment_method)}</span>{tx.customer_name&&<span className="text-xs text-slate-600">Pembeli: <strong>{tx.customer_name}</strong></span>}<div className="flex flex-wrap gap-2 [&>button]:min-h-11"><button type="button" onClick={async()=>{const popup=window.open("","_blank","width=420,height=720");if(!popup){setActionMessage("Pop-up diblokir browser. Izinkan pop-up untuk mencetak struk, atau gunakan menu Unduh PDF.");return;}const {printReceipt}=await import("../lib/receipt");await printReceipt({businessName,businessLogoUrl,businessPhone,businessAddress,verificationToken:tx.verification_token,invoice:tx.invoice_number,createdAt:tx.created_at,customerName:tx.customer_name,items:tx.transaction_items.map(i=>({name:i.product?.name??i.product_id,qty:Number(i.qty),price:Number(i.selling_price)})),total:Number(tx.total_amount),payment:tx.payment_method,dueDate:tx.receivable?.due_date??null,paidAmount:tx.receivable?.paid_amount??null,remainingAmount:tx.receivable?.remaining_amount??null,cashReceived:tx.cash_received == null ? undefined : Number(tx.cash_received),change:tx.change_amount == null ? undefined : Number(tx.change_amount),status:txReceiptStatus(tx),isTrial:subscriptionStatus==="TRIALING"},popup);}} className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm font-semibold text-slate-700">Cetak Struk</button><button type="button" onClick={async()=>{const {generateReceiptPdf,shareReceiptPdf}=await import("../lib/receipt");const file=await generateReceiptPdf({businessName,businessLogoUrl,businessPhone,businessAddress,verificationToken:tx.verification_token,invoice:tx.invoice_number,createdAt:tx.created_at,customerName:tx.customer_name,items:tx.transaction_items.map(i=>({name:i.product?.name??i.product_id,qty:Number(i.qty),price:Number(i.selling_price)})),total:Number(tx.total_amount),payment:tx.payment_method,dueDate:tx.receivable?.due_date??null,paidAmount:tx.receivable?.paid_amount??null,remainingAmount:tx.receivable?.remaining_amount??null,cashReceived:tx.cash_received == null ? undefined : Number(tx.cash_received),change:tx.change_amount == null ? undefined : Number(tx.change_amount),status:txReceiptStatus(tx),isTrial:subscriptionStatus==="TRIALING"});await shareReceiptPdf(file,()=>setActionMessage("PDF nota berhasil diunduh. Lampirkan file PDF tersebut ke WhatsApp pembeli."),"Halo, terlampir nota resmi dari "+businessName+". Terima kasih.");}} className="min-h-11 rounded-xl bg-emerald-700 px-3 text-sm font-semibold text-white">Kirim WA</button><details className="relative"><summary aria-label="Aksi lainnya" className="flex min-h-11 min-w-11 cursor-pointer list-none items-center justify-center rounded-xl border border-slate-300 text-lg font-bold text-slate-700">⋯</summary><div role="menu" className="absolute right-0 top-full z-20 mt-2 w-52 rounded-xl border border-slate-200 bg-white p-2 shadow-xl"><button type="button" onClick={async()=>{const {generateReceiptPdf,downloadReceiptPdf}=await import("../lib/receipt");const file=await generateReceiptPdf({businessName,businessLogoUrl,businessPhone,businessAddress,verificationToken:tx.verification_token,invoice:tx.invoice_number,createdAt:tx.created_at,customerName:tx.customer_name,items:tx.transaction_items.map(i=>({name:i.product?.name??i.product_id,qty:Number(i.qty),price:Number(i.selling_price)})),total:Number(tx.total_amount),payment:tx.payment_method,dueDate:tx.receivable?.due_date??null,paidAmount:tx.receivable?.paid_amount??null,remainingAmount:tx.receivable?.remaining_amount??null,cashReceived:tx.cash_received == null ? undefined : Number(tx.cash_received),change:tx.change_amount == null ? undefined : Number(tx.change_amount),status:txReceiptStatus(tx),isTrial:subscriptionStatus==="TRIALING"});downloadReceiptPdf(file);}} className="min-h-11 w-full rounded-lg px-3 text-left text-sm font-semibold text-js-navy hover:bg-slate-50">Unduh PDF</button>{!readOnly&&!tx.voided_at&&["OWNER","WAREHOUSE_ADMIN","CASHIER"].includes(role)&&<button type="button" onClick={()=>{setReturningId(tx.id);setReturnReason("");setReturnQty({});setReturnLocationId(role==="OWNER"?"":tx.assigned_location_id??locations[0]?.id??"");}} className="min-h-11 w-full rounded-lg px-3 text-left text-sm font-semibold text-amber-800 hover:bg-slate-50">Retur Sebagian</button>}{!readOnly&&role==="OWNER"&&!tx.voided_at&&(tx.customer_returns??[]).length===0&&<button type="button" onClick={()=>{setVoidingId(tx.id);setVoidReason("");setActionMessage("");}} className="min-h-11 w-full rounded-lg px-3 text-left text-sm font-semibold text-rose-700 hover:bg-rose-50">Batalkan Transaksi</button>} </div></details></div></div>
      {tx.voided_at&&<p className="mt-2 rounded-xl bg-rose-50 p-2 text-xs text-rose-800">Dibatalkan pada {new Date(tx.voided_at).toLocaleString("id-ID",{timeZone:"Asia/Jakarta"})}. Alasan: {tx.void_reason||"—"}</p>}

    </article>;
  return <section className="space-y-4">
    <header className="space-y-1"><p className="text-xs font-semibold uppercase tracking-wide text-js-teal-ink">Aktivitas penjualan</p><h1 className="text-2xl font-bold text-slate-950">Riwayat Transaksi</h1><p className="text-sm text-slate-600">Telusuri nota, metode pembayaran, dan lokasi transaksi.</p></header><button type="button" onClick={()=>exportCsv("jalurstok-transaksi",["Invoice","Tanggal","Lokasi","Kasir","Pembeli","Metode","Total Rp","Status","Alasan pembatalan"],filteredRows.map(tx=>[tx.invoice_number,new Date(tx.created_at).toLocaleString("id-ID",{timeZone:"Asia/Jakarta"}),tx.location?.name??"",tx.cashier?.name??"",tx.customer_name??"",labelPayment(tx.payment_method),Number(tx.total_amount),tx.voided_at?"DIBATALKAN":"AKTIF",tx.void_reason??""]))} className="min-h-11 rounded-lg border border-js-navy px-3 text-xs font-semibold text-js-navy">Ekspor CSV ({filteredRows.length})</button>
    <div className="grid gap-3 overflow-hidden rounded-2xl border border-slate-200 bg-gradient-to-r from-[#102b5c] to-[#1a3f7a] p-4 text-white shadow-sm sm:grid-cols-2 sm:p-5">
      <div><p className="text-sm font-medium text-white/80">Omzet Hari Ini</p><p className="text-2xl font-bold tabular-nums text-white">{money(dailyTotal)}</p><p className="mt-1 text-xs text-white/75">{dailyCount} transaksi hari ini</p></div><div><p className="text-sm font-medium text-white/80">Total daftar ditampilkan</p><p className="text-2xl font-bold tabular-nums text-white">{money(displayedTotal)}</p><p className="mt-1 text-xs text-white/75">{filteredRows.length} nota pada hasil saat ini</p></div>
      <div className="flex items-center justify-end"><button type="button" onClick={() => void load()} className="min-h-11 rounded-xl border border-white/30 px-3 py-2 text-sm font-semibold text-white hover:bg-white/10">Muat Ulang</button></div>
    </div>
    {actionMessage&&(actionMessage.startsWith("Retur pembeli berhasil dicatat")||actionMessage.startsWith("Transaksi dibatalkan")?<ActionFeedback title={actionMessage.startsWith("Retur pembeli")?"Retur pembeli berhasil dicatat":"Transaksi dibatalkan"} description={actionMessage.startsWith("Retur pembeli")?actionMessage.replace("Retur pembeli berhasil dicatat · ",""):"Stok barang telah dikembalikan ke lokasi asal."} onClose={()=>setActionMessage("")}/>:<p role="status" className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700">{actionMessage}</p>)}{error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    <FilterToolbar
      search={<label className="block min-w-0 space-y-1"><span className="text-xs font-semibold text-slate-600">Cari invoice, nama pembeli, atau WA</span><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Cari transaksi..." className="min-h-11 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-base sm:text-sm"/></label>}
      filters={<details className="rounded-xl border border-slate-200 bg-white p-3"><summary className="cursor-pointer text-sm font-semibold text-slate-700">Filter lainnya</summary><div className="mt-3 grid gap-2 sm:grid-cols-2"><label className="block min-w-0 space-y-1"><span className="text-xs font-semibold text-slate-600">Metode pembayaran</span><select value={paymentFilter} onChange={e=>setPaymentFilter(e.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-base sm:text-sm"><option value="ALL">Semua</option><option value="CASH">Tunai</option><option value="TRANSFER">Transfer</option><option value="QRIS">QRIS</option><option value="CREDIT">Kredit / Kasbon</option><option value="NON_CASH">Non-Tunai</option></select></label>{(role==="OWNER"||role==="WAREHOUSE_ADMIN")&&<label className="block min-w-0 space-y-1"><span className="text-xs font-semibold text-slate-600">Lokasi</span><select value={locationFilter} onChange={e=>setLocationFilter(e.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-base sm:text-sm"><option value="ALL">Semua lokasi</option>{locations.map(location=><option key={location.id} value={location.id}>{location.name}</option>)}</select></label>}</div></details>}
      activeChips={[...(query.trim()?[{key:"query",label:"Pencarian: "+query,onRemove:()=>setQuery("")}]:[]),...(paymentFilter!=="ALL"?[{key:"payment",label:"Pembayaran: "+(paymentFilter==="NON_CASH"?"Non-Tunai":labelPayment(paymentFilter)),onRemove:()=>setPaymentFilter("ALL")}]:[]),...(locationFilter!=="ALL"?[{key:"location",label:"Lokasi: "+(locations.find(item=>item.id===locationFilter)?.name??"Dipilih"),onRemove:()=>setLocationFilter("ALL")}]:[])]}
      onReset={()=>{setQuery("");setPaymentFilter("ALL");setLocationFilter("ALL");}}
      hasActiveFilters={query.trim().length>0||paymentFilter!=="ALL"||locationFilter!=="ALL"}
    />
    <DataTable
      rows={filteredRows}
      rowKey={tx=>tx.id}
      pageSizeOptions={[10,15,30]}
      defaultPageSize={15}
      loading={loading}
      empty={<EmptyState title="Belum ada transaksi" description="Nota penjualan akan tampil di sini setelah transaksi pertama."/>}
      renderMobileCard={tx=>renderTransactionCard(tx)}
      columns={[
        {key:"invoice",label:"Nota & Waktu",sortValue:tx=>tx.created_at,render:tx=><div><p title={tx.id} className="font-mono text-xs font-semibold tabular-nums text-slate-900">{formatInvoiceNumber(tx.invoice_number)}</p><p className="text-xs text-slate-500">{new Date(tx.created_at).toLocaleString("id-ID",{timeZone:"Asia/Jakarta"})}</p></div>},
        {key:"location",label:"Lokasi / Kasir",sortValue:tx=>tx.location?.name??"",render:tx=><div><p>{tx.location?.name??"Lokasi"}</p><p className="text-xs text-slate-500">{tx.cashier?.name??"Kasir"}</p></div>},
        {key:"items",label:"Item",sortValue:tx=>tx.transaction_items.length,render:tx=><span>{tx.transaction_items.length} item</span>},
        {key:"payment",label:"Pembayaran",sortValue:tx=>labelPayment(tx.payment_method),render:tx=><Badge tone={tx.payment_method==="CREDIT"?"warning":tx.payment_method==="CASH"?"neutral":"info"}>{labelPayment(tx.payment_method)}</Badge>},
        {key:"total",label:"Total",align:"right",sortValue:tx=>Number(tx.total_amount),render:tx=><strong className="tabular-nums">{money(Number(tx.total_amount))}</strong>},
        {key:"status",label:"Status",render:tx=>tx.voided_at?<Badge tone="danger">Dibatalkan</Badge>:<Badge tone="success">Aktif</Badge>},
        {key:"actions",label:"Aksi",hideable:true,defaultHidden:false,render:tx=><div className="flex flex-wrap gap-1"><button type="button" onClick={()=>setDetailId(tx.id)} className="min-h-11 rounded-lg border border-js-navy px-2 text-xs font-semibold text-js-navy">Detail</button>{!readOnly&&!tx.voided_at&&["OWNER","WAREHOUSE_ADMIN","CASHIER"].includes(role)&&<button type="button" onClick={()=>{setReturningId(tx.id);setReturnReason("");setReturnQty({});setReturnLocationId(role==="OWNER"?"":tx.assigned_location_id??locations[0]?.id??"");}} className="min-h-11 rounded-lg border border-amber-300 px-2 text-xs font-semibold text-amber-800">Retur</button>}{!readOnly&&role==="OWNER"&&!tx.voided_at&&(tx.customer_returns??[]).length===0&&<button type="button" onClick={()=>{setVoidingId(tx.id);setVoidReason("");setActionMessage("");}} className="min-h-11 rounded-lg border border-rose-300 px-2 text-xs font-semibold text-rose-700">Batalkan</button>}</div>}
      ]}
    />
    {hasMore&&<button type="button" onClick={loadMore} disabled={loading} className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 disabled:opacity-50">{loading?"Memuat...":"Muat lebih banyak"}</button>}
    <Drawer open={!!selectedDetailTx} onClose={()=>setDetailId(null)} title={selectedDetailTx ? "Detail Nota " + selectedDetailTx.invoice_number : "Detail Transaksi"}>
      {selectedDetailTx && <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2 text-sm"><div className="rounded-xl bg-[#f3f6fa] p-3"><p className="text-xs text-slate-500">Lokasi</p><p className="font-semibold text-js-navy">{selectedDetailTx.location?.name ?? "—"}</p></div><div className="rounded-xl bg-[#f3f6fa] p-3"><p className="text-xs text-slate-500">Kasir</p><p className="font-semibold text-js-navy">{selectedDetailTx.cashier?.name ?? "—"}</p></div><div className="rounded-xl bg-[#f3f6fa] p-3"><p className="text-xs text-slate-500">Metode bayar</p><p className="font-semibold text-js-navy">{labelPayment(selectedDetailTx.payment_method)}</p></div><div className="rounded-xl bg-[#f3f6fa] p-3"><p className="text-xs text-slate-500">Status</p><Badge tone={selectedDetailTx.voided_at ? "danger" : "success"}>{selectedDetailTx.voided_at ? "Void" : "Aktif"}</Badge></div></div>
        <div className="flex items-center justify-between rounded-xl border border-js-navy/15 bg-[#f3f6fa] p-3"><span className="text-sm font-semibold text-js-navy">Total Nota</span><strong className="text-lg tabular-nums text-js-navy">{money(Number(selectedDetailTx.total_amount))}</strong></div>
        {renderTransactionCard(selectedDetailTx, true)}
      </div>}
    </Drawer>
    <Modal open={!!selectedReturnTx} onClose={()=>setReturningId(null)} title="Retur pembeli" className="max-w-xl" zIndex="z-[90]">
      {selectedReturnTx&&<div className="space-y-3">
        <p className="text-sm text-slate-600">Nota {selectedReturnTx.invoice_number}. Pilih jumlah barang yang dikembalikan ke lokasi.</p>
        {selectedReturnTx.transaction_items.map(item=>{const remaining=remainingQty(selectedReturnTx,item);return <label key={item.id} className="flex items-center justify-between gap-3 text-sm"><span className="min-w-0">{item.product?.name??item.product_id} · sisa {remaining}</span><div className="flex flex-wrap items-center gap-2"><Input aria-label={"Jumlah retur "+(item.product?.name??item.product_id)} type="number" min="0" max={remaining} disabled={!remaining} value={returnQty[item.id]??0} onChange={e=>setReturnQty(v=>({...v,[item.id]:Math.min(remaining,Math.max(0,Number(e.target.value)||0))}))} className="w-20"/><Select aria-label={"Kondisi retur "+(item.product?.name??item.product_id)} value={returnCondition[item.id]??"SELLABLE"} onChange={e=>setReturnCondition(v=>({...v,[item.id]:e.target.value as "SELLABLE"|"DAMAGED"}))}><option value="SELLABLE">Layak Jual</option><option value="DAMAGED">Rusak / Tidak Layak Jual</option></Select></div></label>;})}
        <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900">Barang rusak tidak masuk kembali ke stok siap jual.</p><label className="block space-y-1 text-sm font-semibold text-slate-700">Lokasi penerimaan<Select disabled={role!=="OWNER"} value={returnLocationId} onChange={e=>setReturnLocationId(e.target.value)}><option value="">Pilih lokasi penerimaan</option>{locations.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</Select></label>
        <label className="block space-y-1 text-sm font-semibold text-slate-700">Alasan retur<Textarea value={returnReason} onChange={e=>setReturnReason(e.target.value)} maxLength={500} placeholder="Alasan retur wajib diisi"/></label>
        <label className="block space-y-1 text-sm font-semibold text-slate-700">Penyelesaian<Select value={returnSettlement} onChange={e=>setReturnSettlement(e.target.value as typeof returnSettlement)}><option value="CASH_REFUND">Pengembalian Tunai</option><option value="NON_CASH_REFUND">Pengembalian Non-Tunai</option><option value="EXCHANGE">Tukar Barang</option></Select></label>
        {returnSettlement==="NON_CASH_REFUND"&&<label className="block space-y-1 text-sm font-semibold text-slate-700">Metode pengembalian<Select value={refundMethod} onChange={e=>setRefundMethod(e.target.value as typeof refundMethod)}><option value="NON_CASH">Non-Tunai</option></Select></label>}
        {returnSettlement==="EXCHANGE"&&<p className="text-xs text-slate-600">Barang pengganti dicatat sebagai transaksi baru di Kasir.</p>}
        <p className="text-sm font-bold">Nilai retur: {money(selectedReturnTx.transaction_items.reduce((sum,item)=>sum+Number(item.selling_price)*Number(returnQty[item.id]??0),0))}</p>
        <div className="flex flex-wrap gap-2 [&>button]:min-h-11"><button type="button" disabled={returnBusy||!returnReason.trim()} onClick={()=>void submitReturn(selectedReturnTx)} className="min-h-11 rounded-xl bg-amber-700 px-4 text-sm font-bold text-white disabled:opacity-50">{returnBusy?"Menyimpan...":"Simpan Retur"}</button><button type="button" onClick={()=>setReturningId(null)} className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold">Batal</button></div>
      </div>}
    </Modal>
    <Modal open={!!selectedVoidTx} onClose={()=>{setVoidingId(null);setVoidReason("");}} title="Batalkan transaksi" className="max-w-lg" zIndex="z-[90]">{selectedVoidTx&&<div className="space-y-3"><p className="text-sm text-slate-600">Nota {selectedVoidTx.invoice_number}. Pembatalan akan mengembalikan stok ke lokasi asal.</p><label className="block space-y-1 text-sm font-semibold text-slate-700">Alasan pembatalan wajib diisi<Textarea required minLength={1} maxLength={500} value={voidReason} onChange={e=>setVoidReason(e.target.value)} placeholder="Contoh: transaksi salah input dan barang dikembalikan."/></label><div className="flex flex-wrap gap-2 [&>button]:min-h-11"><button type="button" disabled={voidBusy} onClick={()=>{setVoidingId(null);setVoidReason("");}} className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold">Kembali</button><button type="button" disabled={voidBusy||!voidReason.trim()} onClick={()=>void voidTransaction(selectedVoidTx.id)} className="min-h-11 rounded-xl bg-rose-700 px-4 text-sm font-semibold text-white disabled:opacity-50">{voidBusy?"Memproses...":"Konfirmasi Pembatalan"}</button></div></div>}</Modal>
  </section>;
}
