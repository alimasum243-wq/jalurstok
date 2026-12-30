import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../lib/api";
import type { PaymentAccount } from "../types/payment";
import { buildWhatsAppContactUrl } from "../lib/whatsapp";
import { Button, Card, Field, Input, Modal, Select, Textarea, EmptyState, SkeletonBlock } from "./ui";
import { useToast } from "./ui";

type Customer = { id:string; name:string; phone:string|null; address:string|null; notes:string|null; is_active:boolean; outstanding_amount:number };
type Receivable = { id:string; customer_id:string; reference_label:string; total_amount:number; paid_amount:number; due_date:string|null; created_at?:string|null; status:"UNPAID"|"PARTIAL"|"PAID"|"VOID"; notes:string|null; customer?:{id:string;name:string;phone:string|null}|null };
type Payment = { id:string; amount:number; payment_method:string; paid_at:string; notes:string|null };
type EligibleTransaction = { id:string; invoice_number:string; total_amount:number|string; created_at:string };
type Summary = { total_outstanding:number; overdue_count:number; unpaid_count:number };
type Pagination = { limit:number; offset:number; has_more:boolean };
const money=(value:number)=>"Rp"+Number(value||0).toLocaleString("id-ID");
const date=(value:string|null)=>value?new Date(value+"T00:00:00").toLocaleDateString("id-ID"):"Tanpa jatuh tempo";
const key=()=>crypto.randomUUID();
const todayWib=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Jakarta"}).format(new Date());
const emptyCustomer={name:"",phone:"",address:"",notes:""};
export default function ReceivablesView({businessName,businessLogoUrl=null,businessPhone=null,businessAddress=null,readOnly=false,paymentAccounts=[],paymentNote=null,qrisImageUrl=null}:{businessName:string;businessLogoUrl?:string|null;businessPhone?:string|null;businessAddress?:string|null;readOnly?:boolean;paymentAccounts?:PaymentAccount[];paymentNote?:string|null;qrisImageUrl?:string|null}) {
  const [section,setSection]=useState<"ledger"|"customers">("ledger");
  const [rows,setRows]=useState<Receivable[]>([]);
  const [customers,setCustomers]=useState<Customer[]>([]);
  const [eligibleTransactions,setEligibleTransactions]=useState<EligibleTransaction[]>([]);
  const [summary,setSummary]=useState<Summary>({total_outstanding:0,overdue_count:0,unpaid_count:0});
  const [status,setStatus]=useState("ALL");
  const [search,setSearch]=useState("");
  const [customerSearch,setCustomerSearch]=useState("");
  const [eligibleSearch,setEligibleSearch]=useState("");
  const [ledgerOffset,setLedgerOffset]=useState(0),[ledgerHasMore,setLedgerHasMore]=useState(false);
  const [customerOffset,setCustomerOffset]=useState(0),[customerHasMore,setCustomerHasMore]=useState(false);
  const [eligibleOffset,setEligibleOffset]=useState(0),[eligibleHasMore,setEligibleHasMore]=useState(false);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [modalError,setModalError]=useState("");
  const [customerModal,setCustomerModal]=useState(false);
  const [editingCustomer,setEditingCustomer]=useState<Customer|null>(null);
  const [customerForm,setCustomerForm]=useState(emptyCustomer);
  const [receivableModal,setReceivableModal]=useState(false);
  const [receivableForm,setReceivableForm]=useState({customer_id:"",transaction_id:"",reference_label:"",total_amount:"",due_date:"",notes:""});
  const [paymentTarget,setPaymentTarget]=useState<Receivable|null>(null);
  const [paymentAmount,setPaymentAmount]=useState("");
  const [paymentMethod,setPaymentMethod]=useState<"CASH"|"TRANSFER"|"QRIS">("CASH");
  const [historyTarget,setHistoryTarget]=useState<Receivable|null>(null);
  const [history,setHistory]=useState<Payment[]>([]);
  const [voidTarget,setVoidTarget]=useState<Receivable|null>(null);
  const [confirmCustomer,setConfirmCustomer]=useState<Customer|null>(null);
  const paymentKeyRef=useRef<{signature:string;key:string}|null>(null);
  const { toast } = useToast();

  async function downloadCreditInvoice(row: Receivable) {
    try {
      const tools = await import("../lib/receipt");
      const total = Math.max(0, Number(row.total_amount) || 0);
      const file = await tools.generateCreditInvoicePdf({
        businessName, businessLogoUrl, businessPhone, businessAddress,
        invoice: row.reference_label, createdAt: row.created_at ?? new Date().toISOString(),
        customerName: row.customer?.name ?? "Pelanggan", dueDate: row.due_date,
        items: [{ name: row.reference_label || "Tagihan Kredit", qty: 1, price: total }],
        total, paidAmount: Number(row.paid_amount) || 0, paymentAccounts, paymentNote
      });
      tools.downloadReceiptPdf(file);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Faktur Kredit A4 gagal dibuat."); }
  }

  async function load() {
    setLoading(true);
    try {
      const params = new URLSearchParams({ q: search, status: status==="OVERDUE"?"":status, overdue:String(status==="OVERDUE"), limit: "50", offset: "0" });
      const peopleParams = new URLSearchParams({ q: customerSearch, limit: "50", offset: "0" });
      const [ledger,people]=await Promise.all([
        apiFetch<{data:Receivable[];summary:Summary;pagination?:Pagination}>("/api/receivables?"+params),
        apiFetch<{data:Customer[];pagination?:Pagination}>("/api/receivables/customers?"+peopleParams)
      ]);
      if(!ledger.ok||!people.ok)throw new Error("Gagal memuat data buku piutang.");
      setRows(ledger.data.data??[]);setSummary(ledger.data.summary??{total_outstanding:0,overdue_count:0,unpaid_count:0});
      setCustomers(people.data.data??[]);
      setLedgerOffset(0);setLedgerHasMore(!!ledger.data.pagination?.has_more);
      setCustomerOffset(0);setCustomerHasMore(!!people.data.pagination?.has_more);setMessage("");
    } catch(error) {setMessage(error instanceof Error?error.message:"Koneksi gagal.");}
    finally {setLoading(false);}
  }
  async function loadEligible() {
    const eligibleParams = new URLSearchParams({ q: eligibleSearch, limit: "50", offset: "0" });
    const result = await apiFetch<{data:EligibleTransaction[];pagination?:Pagination;message?:string}>("/api/receivables/eligible-transactions?"+eligibleParams);
    if(!result.ok){setMessage(result.data.message??"Gagal memuat nota POS yang belum tertaut.");return;}
    setEligibleTransactions(result.data.data??[]);
    setEligibleOffset(0);
    setEligibleHasMore(!!result.data.pagination?.has_more);
  }
  async function loadMore(kind:"ledger"|"customers"|"eligible") {
    const current = kind==="ledger"?ledgerOffset:kind==="customers"?customerOffset:eligibleOffset;
    const params = new URLSearchParams({ q: kind==="ledger"?search:kind==="customers"?customerSearch:eligibleSearch, limit:"50", offset:String(current+50) });
    if(kind==="ledger"){params.set("status",status==="OVERDUE"?"":status);params.set("overdue",String(status==="OVERDUE"));}
    const path=kind==="ledger"?"/api/receivables":kind==="customers"?"/api/receivables/customers":"/api/receivables/eligible-transactions";
    const result=await apiFetch<{data:any[];pagination?:Pagination;message?:string}>(path+"?"+params);
    if(!result.ok){setMessage(result.data.message??"Gagal memuat halaman berikutnya.");return;}
    if(kind==="ledger"){setRows(v=>[...v,...result.data.data]);setLedgerOffset(current+50);setLedgerHasMore(!!result.data.pagination?.has_more);}
    else if(kind==="customers"){setCustomers(v=>[...v,...result.data.data]);setCustomerOffset(current+50);setCustomerHasMore(!!result.data.pagination?.has_more);}
    else{setEligibleTransactions(v=>[...v,...result.data.data]);setEligibleOffset(current+50);setEligibleHasMore(!!result.data.pagination?.has_more);}
  }
  useEffect(()=>{const timer=window.setTimeout(()=>void load(),300);return()=>window.clearTimeout(timer);},[search,status,customerSearch]);
  useEffect(()=>{const timer=window.setTimeout(()=>void loadEligible(),300);return()=>window.clearTimeout(timer);},[eligibleSearch]);
  const filtered=rows;
  async function saveCustomer(event:React.FormEvent) {
    event.preventDefault();if(readOnly||busy)return;setBusy(true);setMessage("");
    try {
      const result=await apiFetch<{message?:string}>("/api/receivables/customers"+(editingCustomer?"/"+editingCustomer.id:""),{
        method:editingCustomer?"PATCH":"POST",body:JSON.stringify({...customerForm,is_active:editingCustomer?.is_active??true})
      });
      if(!result.ok)throw new Error(result.data.message??"Pelanggan gagal disimpan.");
      setCustomerModal(false);setEditingCustomer(null);setCustomerForm(emptyCustomer);toast({title:"Pelanggan berhasil disimpan",variant:"success"});await load();
    }catch(error){const detail=error instanceof Error?error.message:"Pelanggan gagal disimpan.";setModalError(detail);setMessage(detail);toast({title:"Pelanggan gagal disimpan",message:detail,variant:"error"});}finally{setBusy(false);}
  }
  async function saveReceivable(event:React.FormEvent) {
    event.preventDefault();if(readOnly||busy)return;setBusy(true);setMessage("");
    try {
      const result=await apiFetch<{message?:string}>("/api/receivables",{method:"POST",body:JSON.stringify({
        customer_id:receivableForm.customer_id,transaction_id:receivableForm.transaction_id||null,reference_label:receivableForm.reference_label,total_amount:Number(receivableForm.total_amount),
        due_date:receivableForm.due_date||null,notes:receivableForm.notes||null
      })});
      if(!result.ok)throw new Error(result.data.message??"Piutang gagal dicatat.");
      setReceivableModal(false);setReceivableForm({customer_id:"",transaction_id:"",reference_label:"",total_amount:"",due_date:"",notes:""});toast({title:"Piutang berhasil dicatat",variant:"success"});await load();
    }catch(error){const detail=error instanceof Error?error.message:"Piutang gagal dicatat.";setModalError(detail);setMessage(detail);toast({title:"Piutang gagal dicatat",message:detail,variant:"error"});}finally{setBusy(false);}
  }
  async function recordPayment(full=false) {
    if(!paymentTarget||readOnly||busy)return;
    const remaining=Number(paymentTarget.total_amount)-Number(paymentTarget.paid_amount);
    const amount=full?remaining:Number(paymentAmount);
    if(!(amount>0)||amount>remaining){setModalError("Nominal pembayaran harus lebih dari nol dan tidak melebihi sisa piutang.");return;}
    setBusy(true);setMessage("");
    try {
      const signature=[paymentTarget.id,amount,paymentMethod].join(":");
      const idempotencyKey=paymentKeyRef.current?.signature===signature?paymentKeyRef.current.key:key();
      paymentKeyRef.current={signature,key:idempotencyKey};
      const result=await apiFetch<{message?:string}>(`/api/receivables/${paymentTarget.id}/payments`,{
        method:"POST",headers:{"Idempotency-Key":idempotencyKey},body:JSON.stringify({amount,payment_method:paymentMethod})
      });
      if(!result.ok)throw new Error(result.data.message??"Pembayaran gagal dicatat.");
      paymentKeyRef.current=null;setPaymentTarget(null);setPaymentAmount("");toast({title:"Pembayaran piutang berhasil dicatat",variant:"success"});await load();
    }catch(error){const detail=error instanceof Error?error.message:"Pembayaran gagal dicatat.";setModalError(detail);setMessage(detail);toast({title:"Pembayaran gagal dicatat",message:detail,variant:"error"});}finally{setBusy(false);}
  }
  async function showHistory(row:Receivable) {
    setHistoryTarget(row);setHistory([]);
    const result=await apiFetch<{data:Payment[];message?:string}>(`/api/receivables/${row.id}/payments`);
    if(result.ok)setHistory(result.data.data??[]);else setMessage(result.data.message??"Histori gagal dimuat.");
  }
  async function voidReceivable() {
    if(!voidTarget||readOnly||busy)return;setBusy(true);
    try {
      const result=await apiFetch<{message?:string}>(`/api/receivables/${voidTarget.id}/void`,{method:"POST",body:"{}"});
      if(!result.ok)throw new Error(result.data.message??"Piutang gagal dibatalkan.");
      setVoidTarget(null);toast({title:"Piutang berhasil dibatalkan",variant:"success"});await load();
    }catch(error){const detail=error instanceof Error?error.message:"Piutang gagal dibatalkan.";setModalError(detail);setMessage(detail);toast({title:"Piutang gagal dibatalkan",message:detail,variant:"error"});}finally{setBusy(false);}
  }
  async function toggleCustomer(customer:Customer) {
    if(readOnly||busy)return;setBusy(true);
    try {
      const result=await apiFetch<{message?:string}>(`/api/receivables/customers/${customer.id}`,{method:"PATCH",body:JSON.stringify({is_active:!customer.is_active})});
      if(!result.ok)throw new Error(result.data.message??"Status pelanggan gagal diubah.");
      await load();toast({title:"Status pelanggan berhasil diperbarui",variant:"success"});
    }catch(error){const detail=error instanceof Error?error.message:"Status pelanggan gagal diubah.";setMessage(detail);toast({title:"Status pelanggan gagal diubah",message:detail,variant:"error"});}finally{setBusy(false);setConfirmCustomer(null);}
  }
  function openEdit(customer:Customer) {
    setEditingCustomer(customer);setCustomerForm({name:customer.name,phone:customer.phone??"",address:customer.address??"",notes:customer.notes??""});setCustomerModal(true);
  }
  const statusLabel=(value:string)=>({UNPAID:"Belum Lunas",PARTIAL:"Sebagian",PAID:"Lunas",VOID:"Dibatalkan"} as Record<string,string>)[value]??value;
  return <section className="space-y-4">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-wide text-js-teal-ink">Penjualan kredit</p><h1 className="text-2xl font-bold text-slate-950">Buku Piutang</h1><p className="text-sm text-slate-600">Kelola pelanggan, tagihan, cicilan, dan histori pelunasan.</p></div><Button variant="secondary" onClick={()=>void load()}>Muat Ulang</Button></header>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><Card className="p-3 sm:p-4"><p className="text-xs leading-5 text-slate-500">Total Piutang Belum Lunas</p><p className="mt-2 break-words text-lg font-bold tabular-nums text-slate-950 sm:text-2xl">{money(summary.total_outstanding)}</p></Card><Card className="p-3 sm:p-4"><p className="text-xs leading-5 text-slate-500">Lewat Jatuh Tempo</p><p className="mt-2 text-lg font-bold tabular-nums text-rose-700 sm:text-2xl">{summary.overdue_count} tagihan</p></Card></div>
    <div className="flex gap-2 rounded-2xl border border-slate-200 bg-white p-2"><Button className="flex-1" variant={section==="ledger"?"primary":"secondary"} onClick={()=>setSection("ledger")}>Buku Piutang</Button><Button className="flex-1" variant={section==="customers"?"primary":"secondary"} onClick={()=>setSection("customers")}>Pelanggan</Button></div>
    {message&&<p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{message}</p>}
    {section==="ledger"&&<div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-[1fr_auto]"><Field label="Cari pelanggan atau referensi"><Input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Nama pelanggan / no nota"/></Field><Button disabled={readOnly} onClick={()=>{setReceivableForm({customer_id:"",transaction_id:"",reference_label:"",total_amount:"",due_date:"",notes:""});setReceivableModal(true);}}>+ Catat Piutang</Button></div>
      <Field label="Filter status"><Select value={status} onChange={e=>setStatus(e.target.value)}><option value="ALL">Semua</option><option value="UNPAID">Belum Lunas</option><option value="PARTIAL">Sebagian</option><option value="PAID">Lunas</option><option value="OVERDUE">Jatuh Tempo</option></Select></Field>
      {loading?<div className="space-y-3"><SkeletonBlock className="h-28"/><SkeletonBlock className="h-28"/><SkeletonBlock className="h-28"/></div>:filtered.map(row=>{
        const remaining=Number(row.total_amount)-Number(row.paid_amount);const overdue=!!row.due_date&&row.due_date<todayWib()&&["UNPAID","PARTIAL"].includes(row.status);
        const message=[`Halo ${row.customer?.name??"Pelanggan"}, pengingat tagihan dari ${businessName}.`,`Referensi: ${row.reference_label}`,`Sisa tagihan: ${money(remaining)}`,`Jatuh tempo: ${date(row.due_date)}`,...paymentAccounts.filter(account=>account.active).map(account=>`${account.type==="BANK"?"Bank":"E-Wallet"} ${account.provider}: ${account.account_number} (a.n. ${account.account_name})`),...(qrisImageUrl?[`Foto QRIS toko: ${qrisImageUrl}`]:[]),...(paymentNote?.trim()?[`Catatan pembayaran: ${paymentNote.trim()}`]:[]),"Mohon kirim bukti transfer setelah pembayaran."].join("\n");
        const wa=buildWhatsAppContactUrl(row.customer?.phone,message);
        return <Card key={row.id} className="min-w-0 space-y-3 p-3 sm:p-4"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><h3 className="break-words font-bold text-slate-900">{row.customer?.name??"Pelanggan"}</h3><p className="text-xs text-slate-500">{row.reference_label}</p></div><span className={`shrink-0 rounded-full px-2 py-1 text-xs font-bold ${overdue?"bg-rose-100 text-rose-800":row.status==="PAID"?"bg-emerald-100 text-emerald-800":row.status==="PARTIAL"?"bg-amber-100 text-amber-900":"bg-amber-50 text-amber-900"}`}>{overdue?"Lewat jatuh tempo":statusLabel(row.status)}</span></div><div className="grid grid-cols-1 gap-3 rounded-xl bg-slate-50 p-3 text-sm sm:grid-cols-2"><div><p className="text-xs text-slate-500">Sisa tagihan</p><p className="font-bold tabular-nums">{money(remaining)}</p></div><div><p className="text-xs text-slate-500">Jatuh tempo</p><p className="font-semibold">{date(row.due_date)}</p></div></div><div className="flex flex-wrap gap-2 [&>button]:min-h-11">{["UNPAID","PARTIAL"].includes(row.status)&&<Button disabled={readOnly} onClick={()=>{paymentKeyRef.current=null;setModalError("");setPaymentTarget(row);setPaymentAmount(String(remaining));}}>Catat Bayar</Button>}<Button variant="secondary" onClick={()=>void showHistory(row)}>Histori</Button><Button variant="secondary" onClick={()=>void downloadCreditInvoice(row)}>Unduh Faktur A4</Button><a aria-disabled={!wa} href={wa??undefined} target="_blank" rel="noopener noreferrer" onClick={e=>{if(!wa)e.preventDefault();}} className={`inline-flex min-h-11 items-center rounded-xl border px-3 text-sm font-semibold ${wa?"border-emerald-300 text-emerald-800":"pointer-events-none border-slate-200 text-slate-400"}`}>Ingatkan WA</a>{row.status==="UNPAID"&&Number(row.paid_amount)===0&&<Button variant="danger" disabled={readOnly} onClick={()=>setVoidTarget(row)}>Batalkan</Button>}</div></Card>;
      })}
      {!loading&&!filtered.length&&<EmptyState title="Belum ada piutang" description="Belum ada tagihan yang sesuai dengan filter saat ini."/>}{ledgerHasMore&&<Button variant="secondary" onClick={()=>void loadMore("ledger")}>Muat lebih banyak</Button>}
    </div>}
    {section==="customers"&&<div className="space-y-3"><div className="grid gap-2 sm:grid-cols-[1fr_auto]"><Field label="Cari pelanggan"><Input value={customerSearch} onChange={e=>setCustomerSearch(e.target.value)} placeholder="Nama atau nomor telepon"/></Field><Button disabled={readOnly} onClick={()=>{setModalError("");setEditingCustomer(null);setCustomerForm(emptyCustomer);setCustomerModal(true);}}>+ Tambah Pelanggan</Button></div>{loading?<div className="space-y-3"><SkeletonBlock className="h-24"/><SkeletonBlock className="h-24"/></div>:customers.length===0?<EmptyState title="Belum ada pelanggan" description="Tambahkan pelanggan untuk mulai mencatat transaksi kredit."/>:customers.map(customer=><Card key={customer.id} className="flex flex-wrap items-start justify-between gap-3 p-4"><div className="min-w-0"><h3 className="font-bold">{customer.name}</h3><p className="text-xs text-slate-500">{customer.phone??"No. WA belum diisi"}</p><p className="mt-1 text-sm font-semibold">{money(customer.outstanding_amount)} <span className="text-xs font-normal text-slate-500">sisa piutang aktif</span></p><p className="text-xs text-slate-500">{customer.is_active?"Aktif":"Nonaktif"}</p></div><div className="flex flex-wrap gap-2 [&>button]:min-h-11"><Button variant="secondary" disabled={readOnly} onClick={()=>openEdit(customer)}>Edit</Button><Button variant="secondary" disabled={readOnly} onClick={()=>setConfirmCustomer(customer)}>{customer.is_active?"Nonaktifkan":"Aktifkan"}</Button></div></Card>)}</div>}
    {section==="customers"&&customerHasMore&&<Button variant="secondary" onClick={()=>void loadMore("customers")}>Muat lebih banyak pelanggan</Button>}
    <Modal open={customerModal} onClose={()=>setCustomerModal(false)} title={editingCustomer?"Edit Pelanggan":"Tambah Pelanggan"}><form onSubmit={saveCustomer} className="space-y-3">{modalError&&<p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{modalError}</p>}<Field label="Nama pelanggan"><Input required maxLength={120} value={customerForm.name} onChange={e=>setCustomerForm(v=>({...v,name:e.target.value}))}/></Field><Field label="No. WhatsApp"><Input maxLength={30} value={customerForm.phone} onChange={e=>setCustomerForm(v=>({...v,phone:e.target.value}))}/></Field><Field label="Alamat"><Textarea maxLength={300} value={customerForm.address} onChange={e=>setCustomerForm(v=>({...v,address:e.target.value}))}/></Field><Field label="Catatan"><Textarea maxLength={500} value={customerForm.notes} onChange={e=>setCustomerForm(v=>({...v,notes:e.target.value}))}/></Field><div className="flex flex-wrap gap-2 [&>button]:min-h-11"><Button type="submit" disabled={busy||readOnly}>Simpan</Button><Button type="button" variant="secondary" onClick={()=>setCustomerModal(false)}>Batal</Button></div></form></Modal>
    <Modal open={receivableModal} onClose={()=>setReceivableModal(false)} title="Catat Piutang"><form onSubmit={saveReceivable} className="space-y-3">{modalError&&<p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{modalError}</p>}<Field label="Pelanggan"><Select required value={receivableForm.customer_id} onChange={e=>setReceivableForm(v=>({...v,customer_id:e.target.value}))}><option value="">Pilih pelanggan</option>{customers.filter(c=>c.is_active).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field><Field label="Cari nota kredit POS"><Input value={eligibleSearch} onChange={e=>setEligibleSearch(e.target.value)} placeholder="Cari nomor nota"/></Field><Field label="Tautkan Nota POS (opsional)"><Select value={receivableForm.transaction_id} onChange={e=>{const tx=eligibleTransactions.find(item=>item.id===e.target.value);setReceivableForm(v=>({...v,transaction_id:e.target.value,reference_label:tx?.invoice_number??(e.target.value?"":v.reference_label),total_amount:tx?String(Number(tx.total_amount)):(e.target.value?"":v.total_amount)}));}}><option value="">Tidak ditautkan</option>{eligibleTransactions.map(tx=><option key={tx.id} value={tx.id}>{tx.invoice_number} · {money(Number(tx.total_amount))}</option>)}</Select></Field>{eligibleHasMore&&<Button type="button" variant="secondary" onClick={()=>void loadMore("eligible")}>Muat lebih banyak nota</Button>}<Field label="Referensi / No. nota"><Input required maxLength={120} readOnly={!!receivableForm.transaction_id} value={receivableForm.reference_label} onChange={e=>setReceivableForm(v=>({...v,reference_label:e.target.value}))}/></Field><Field label="Total nominal (Rp)"><Input required type="number" min="0.01" step="0.01" readOnly={!!receivableForm.transaction_id} value={receivableForm.total_amount} onChange={e=>setReceivableForm(v=>({...v,total_amount:e.target.value}))}/></Field><Field label="Jatuh tempo"><Input type="date" value={receivableForm.due_date} onChange={e=>setReceivableForm(v=>({...v,due_date:e.target.value}))}/></Field><Field label="Catatan"><Textarea maxLength={500} value={receivableForm.notes} onChange={e=>setReceivableForm(v=>({...v,notes:e.target.value}))}/></Field><div className="flex flex-wrap gap-2 [&>button]:min-h-11"><Button type="submit" disabled={busy||readOnly}>Simpan Piutang</Button><Button type="button" variant="secondary" onClick={()=>setReceivableModal(false)}>Batal</Button></div></form></Modal>
    <Modal open={!!paymentTarget} onClose={()=>setPaymentTarget(null)} title="Catat Pembayaran"><div className="space-y-3">{modalError&&<p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{modalError}</p>}<p className="text-sm text-slate-600">Sisa tagihan {money(paymentTarget?Number(paymentTarget.total_amount)-Number(paymentTarget.paid_amount):0)}.</p><Field label="Nominal pembayaran"><Input type="number" min="0.01" step="0.01" value={paymentAmount} onChange={e=>setPaymentAmount(e.target.value)}/></Field><Field label="Metode pembayaran"><Select value={paymentMethod} onChange={e=>setPaymentMethod(e.target.value as typeof paymentMethod)}><option value="CASH">Tunai</option><option value="TRANSFER">Transfer</option><option value="QRIS">QRIS</option></Select></Field><div className="flex flex-wrap gap-2 [&>button]:min-h-11"><Button disabled={busy||readOnly} onClick={()=>void recordPayment(false)}>Simpan Cicilan</Button><Button variant="accent" disabled={busy||readOnly} onClick={()=>void recordPayment(true)}>Lunasi Penuh</Button></div></div></Modal>
    <Modal open={!!historyTarget} onClose={()=>setHistoryTarget(null)} title="Histori Pelunasan"><div className="space-y-2">{history.map(item=><div key={item.id} className="rounded-xl border border-slate-200 p-3"><div className="flex justify-between gap-2"><b>{money(Number(item.amount))}</b><span className="text-xs text-slate-500">{new Date(item.paid_at).toLocaleString("id-ID")}</span></div><p className="text-xs text-slate-600">{item.payment_method==="CASH"?"Tunai":item.payment_method==="TRANSFER"?"Transfer":"QRIS"} · {item.notes??"—"}</p></div>)}{!history.length&&<p className="text-sm text-slate-500">Belum ada pembayaran.</p>}</div></Modal>
    <Modal open={!!voidTarget} onClose={()=>setVoidTarget(null)} title="Batalkan Piutang"><div className="space-y-3">{modalError&&<p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{modalError}</p>}<p className="text-sm text-slate-700">Batalkan piutang <b>{voidTarget?.reference_label}</b>? Tindakan ini hanya tersedia sebelum pembayaran pertama.</p><div className="flex flex-wrap gap-2 [&>button]:min-h-11"><Button variant="danger" disabled={busy||readOnly} onClick={()=>void voidReceivable()}>Konfirmasi Batalkan</Button><Button variant="secondary" onClick={()=>setVoidTarget(null)}>Kembali</Button></div></div></Modal>
    <Modal open={!!confirmCustomer} onClose={()=>setConfirmCustomer(null)} title="Ubah Status Pelanggan"><div className="space-y-3"><p className="text-base sm:text-sm">Ubah status pelanggan <b>{confirmCustomer?.name}</b>?</p><div className="flex flex-wrap gap-2 [&>button]:min-h-11"><Button disabled={busy||readOnly} onClick={()=>confirmCustomer&&void toggleCustomer(confirmCustomer)}>Konfirmasi</Button><Button variant="secondary" onClick={()=>setConfirmCustomer(null)}>Batal</Button></div></div></Modal>
  </section>;
}
