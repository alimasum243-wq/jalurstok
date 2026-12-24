import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { CheckCircle2, Eye, EyeOff, Info, RefreshCw, TrendingUp, Plus } from "lucide-react";
import { apiFetch } from "../lib/api";
import { exportCsv } from "../lib/csv";
import { openWhatsAppRenewal } from "../lib/whatsapp";
import { labelPlan, labelSubscription } from "../lib/labels";
import { Modal, Input, Select, Button, Card } from "./ui";

type DailyTrend = { date: string; revenue: number; gross_profit: number };
type TopProduct = { product_id: string; name: string; qty_sold: number; total_sales: number };
type Summary = { total_active_products?: number | null; low_stock_count?: number | null; voided_today_count?: number; price_changes_today_count?: number; has_any_products: boolean; revenue: number; cogs: number; gross_profit: number; operating_expenses: number; operating_profit: number; operating_expense_count: number; transaction_count: number; has_any_transactions: boolean; payment_cash: number; payment_non_cash: number; payment_credit?: number; cash_flow?: { sales_cash_in:number; receivable_payments_in:number; operating_expenses_out:number; payable_payments_out:number; net_cash_flow:number } | null; daily_trend: DailyTrend[]; top_products: TopProduct[]; previous_revenue: number | null; previous_operating_profit: number | null; net_profit: number | null; net_profit_available: boolean };
type Expense = { id: string; expense_date: string; category: string; description: string; amount: number; payment_method: string };
type Deposit = { id: string; deposit_date: string; sales_total: number; cash_received: number; non_cash_received: number; deposit_amount: number; status: string; notes: string | null; review_note: string | null; sales_user?: { name: string }; location?: { name: string } };
type Product = { id: string; cost_price?: number | null; stock_qty?: number | null };
type SalesPerformance = { sales: Array<{ user_id: string; name: string; net_revenue: number; deposit_accepted: number; deposit_pending: number; damaged_qty: number; damaged_loss: number }>; damaged_total_qty: number; damaged_total_loss: number; damaged_products: Array<{ product_id: string; name: string; qty_damaged: number; unit_cost: number; loss: number }> };
type RangePreset = "today" | "7d" | "month" | "custom";
const money = (value: number | null | undefined) => value == null ? "—" : "Rp" + Number(value).toLocaleString("id-ID");
const compactMoney = (value: number) => value >= 1_000_000 ? (value / 1_000_000).toLocaleString("id-ID", { maximumFractionDigits: 1 }) + "jt" : value >= 1_000 ? (value / 1_000).toLocaleString("id-ID", { maximumFractionDigits: 0 }) + "rb" : Math.round(value).toLocaleString("id-ID");
const dateKey = (date: Date) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date);
  const part = (type: string) => parts.find(item => item.type === type)?.value ?? "";
  return part("year") + "-" + part("month") + "-" + part("day");
};
const shiftDate = (date: string, days: number) => {
  const value = new Date(date + "T00:00:00.000Z");
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};
const categoryLabels: Record<string, string> = { RENT: "Sewa tempat", SALARY: "Gaji", UTILITIES: "Listrik, air, internet", TRANSPORT: "Transportasi", PACKAGING: "Kemasan", MARKETING: "Promosi", MAINTENANCE: "Perawatan", OTHER: "Lainnya" };

export default function OwnerDashboard({ showSalesFeatures = false, maxProducts = null, onNavigate, onOpenSubscriptionPayment, supportWhatsapp, tenantId, businessName = "", ownerEmail = "", subscriptionStatus = "", subscriptionPlan = "STARTER", canShowReceivables = false, canShowPayables = false, remainingDays = null, logoUrl = null, phone = null, address = null }: { showSalesFeatures?: boolean; maxProducts?: number | null; onOpenSubscriptionPayment?: () => void; supportWhatsapp?: string | null; tenantId: string; onNavigate: (tab: "WOPS" | "WOPS_LOW_STOCK" | "TX" | "TEAM" | "WH" | "WH_INBOUND" | "POS" | "AUDIT" | "AUDIT_VOIDED" | "AR" | "AP") => void; canShowReceivables?: boolean; canShowPayables?: boolean; businessName?: string; ownerEmail?: string; subscriptionStatus?: string; subscriptionPlan?: string; remainingDays?: number | null; logoUrl?: string | null; phone?: string | null; address?: string | null }) {
  const today = dateKey(new Date());
  const [obligations,setObligations]=useState<{receivable:number;receivableOverdue:number;payable:number;payableOverdue:number}>({receivable:0,receivableOverdue:0,payable:0,payableOverdue:0});
  useEffect(()=>{let active=true;const load=async()=>{const jobs:Promise<any>[]=[];if(canShowReceivables)jobs.push(apiFetch<any>("/api/receivables").then(r=>({kind:"receivable",r})).catch(()=>null));if(canShowPayables)jobs.push(apiFetch<any>("/api/payables").then(r=>({kind:"payable",r})).catch(()=>null));const results=await Promise.all(jobs);if(!active)return;setObligations(prev=>{const next={...prev};for(const item of results){if(!item?.r?.ok)continue;const s=item.r.data.summary??{};if(item.kind==="receivable"){next.receivable=Number(s.total_outstanding??0);next.receivableOverdue=Number(s.overdue_count??0);}else{next.payable=Number(s.total_outstanding??0);next.payableOverdue=Number(s.overdue_count??0);}}return next;});};void load();return()=>{active=false;};},[canShowReceivables,canShowPayables]);
  const [preset, setPreset] = useState<RangePreset>("today");
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [deposits, setDeposits] = useState<Deposit[]>([]);
  const [salesPerformance, setSalesPerformance] = useState<SalesPerformance | null>(null);
  const [dailyTrend, setDailyTrend] = useState<DailyTrend[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedTrendDay, setSelectedTrendDay] = useState(today);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [expenseDate, setExpenseDate] = useState(today);
  const [expenseCategory, setExpenseCategory] = useState("OTHER");
  const [expenseDescription, setExpenseDescription] = useState("");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [expensePayment, setExpensePayment] = useState("CASH");
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [expenseEditingId, setExpenseEditingId] = useState<string | null>(null);
  const [expenseDeleteTarget, setExpenseDeleteTarget] = useState<Expense | null>(null);
  const [methodInfoOpen, setMethodInfoOpen] = useState(false);
  const [hiddenMoney, setHiddenMoney] = useState(() => { try { return localStorage.getItem("jalurstok:owner-hide-money") === "1"; } catch { return false; } });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const profileGuideStorageKey = "jalurstok:profile-guide-dismissed:" + tenantId;
  const [profileGuideHidden, setProfileGuideHidden] = useState(() => { try { return localStorage.getItem(profileGuideStorageKey) === "1"; } catch { return false; } });
  useEffect(() => { try { setProfileGuideHidden(localStorage.getItem(profileGuideStorageKey) === "1"); } catch { setProfileGuideHidden(false); } }, [profileGuideStorageKey]);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [expenseBusy, setExpenseBusy] = useState(false);
  const displayMoney = (value: number | null | undefined) => hiddenMoney && value != null ? "••••••" : money(value);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const start = new Date(from + "T00:00:00+07:00").toISOString();
      const end = new Date(to + "T23:59:59.999+07:00").toISOString();
      const query = new URLSearchParams({ from, to });
      const [summaryResponse, expenseResponse, salesPerformanceResponse] = await Promise.all([
        apiFetch<{ data: Summary; message?: string }>("/api/operations/owner/summary?from=" + encodeURIComponent(start) + "&to=" + encodeURIComponent(end) + "&preset=" + encodeURIComponent(preset)),
        apiFetch<{ data: Expense[]; message?: string }>("/api/operations/owner/expenses?" + query.toString()),
        showSalesFeatures ? apiFetch<{ data: SalesPerformance; message?: string }>("/api/operations/owner/sales-performance?from=" + encodeURIComponent(start) + "&to=" + encodeURIComponent(end)) : Promise.resolve(null)
      ]);
      const loadErrors: string[] = [];
      if (summaryResponse.ok) setSummary(summaryResponse.data.data);
      else loadErrors.push(summaryResponse.data.message || "Ringkasan keuangan gagal dimuat.");
      if (expenseResponse.ok) setExpenses(expenseResponse.data.data ?? []);
      else loadErrors.push(expenseResponse.data.message || "Catatan pengeluaran gagal dimuat.");
      if (showSalesFeatures && salesPerformanceResponse) {
        if (salesPerformanceResponse.ok) setSalesPerformance(salesPerformanceResponse.data.data ?? null);
        else loadErrors.push(salesPerformanceResponse.data.message || "Rekap performa Sales gagal dimuat.");
      } else {
        setSalesPerformance(null);
      }
      setError(loadErrors.join(" "));
    } catch (e) { setError(e instanceof Error ? e.message : "Gagal memuat dasbor."); }
    finally { setLoading(false); }
  }, [from, to, preset, showSalesFeatures]);

  const loadStable = useCallback(async () => {
    try {
      const trendFrom = shiftDate(today, -6);
      const trendStart = new Date(trendFrom + "T00:00:00+07:00").toISOString();
      const trendEnd = new Date(today + "T23:59:59.999+07:00").toISOString();
      const [depositResponse, trendResponse, productResponse, balanceResponse] = await Promise.all([
        showSalesFeatures ? apiFetch<{ data: Deposit[] }>("/api/operations/sales-deposits") : Promise.resolve(null),
        apiFetch<{ data: Summary; message?: string }>("/api/operations/owner/summary?from=" + encodeURIComponent(trendStart) + "&to=" + encodeURIComponent(trendEnd) + "&include_stock_counts=false"),
        apiFetch<{ data: Product[] }>("/api/products?limit=1000"),
        apiFetch<{ data: Array<{ product_id: string; quantity: number; location: { type: string } | null }> }>("/api/inventory/balances")
      ]);
      if (depositResponse?.ok) setDeposits(depositResponse.data.data ?? []); else if (!showSalesFeatures) setDeposits([]);
      if (trendResponse.ok) setDailyTrend(trendResponse.data.data.daily_trend ?? []);
      if (productResponse.ok && balanceResponse.ok) {
        const stockTotals = new Map<string, number>();
        for (const row of balanceResponse.data.data ?? []) {
          if (!row.location || !["WAREHOUSE", "STORE"].includes(row.location.type)) continue;
          stockTotals.set(row.product_id, (stockTotals.get(row.product_id) ?? 0) + Number(row.quantity));
        }
        setProducts((productResponse.data.data ?? []).map(product => ({
          id: product.id,
          cost_price: product.cost_price,
          stock_qty: stockTotals.get(product.id) ?? 0
        })));
      } else {
        setProducts([]);
      }
    } catch (e) { setError(e instanceof Error ? e.message : "Gagal memuat data pendukung dasbor."); }
  }, [today, showSalesFeatures]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void loadStable(); }, [loadStable]);
  useEffect(() => { try { localStorage.setItem("jalurstok:owner-hide-money", hiddenMoney ? "1" : "0"); } catch { /* Storage may be unavailable. */ } }, [hiddenMoney]);

  const lastSevenDays = useMemo(() => {
    const daily = new Map(dailyTrend.map(item => [item.date, item]));
    return Array.from({ length: 7 }, (_, index) => {
      const day = shiftDate(today, index - 6);
      const totals = daily.get(day);
      return { day, label: new Date(day + "T12:00:00").toLocaleDateString("id-ID", { weekday: "short" }), revenue: totals?.revenue ?? 0, grossProfit: totals?.gross_profit ?? 0 };
    });
  }, [dailyTrend, today]);
  useEffect(() => {
    const latestTransactionDay = [...lastSevenDays].reverse().find(day => day.revenue > 0)?.day ?? today;
    setSelectedTrendDay(latestTransactionDay);
  }, [lastSevenDays, today]);

  if (loading && !summary) return <section className="animate-pulse motion-reduce:animate-none space-y-4" aria-label="Memuat dasbor pemilik">
    <div className="h-9 w-56 rounded-xl bg-slate-200"/>
    <div className="h-11 rounded-xl bg-slate-100"/>
    <div className="h-40 rounded-2xl bg-slate-200"/>


    <div className="grid gap-3 lg:grid-cols-3"><div className="h-28 rounded-2xl bg-slate-100"/><div className="h-28 rounded-2xl bg-slate-100"/></div>
    <div className="h-48 rounded-2xl bg-slate-100"/>
  </section>;

  const missingProfile = [{ label: "Nomor Telepon / WhatsApp", detail: "wajib untuk kontak & nota", complete: Boolean(phone?.trim()) }, { label: "Alamat Usaha", detail: "tampil di header Nota PDF & Katalog", complete: Boolean(address?.trim()) }, { label: "Logo Usaha", detail: "agar Nota & Katalog terlihat profesional", complete: Boolean(logoUrl?.trim()) }];

  function choosePreset(value: RangePreset) {
    setPreset(value);
    if (value === "custom") return;
    const end = dateKey(new Date());
    setTo(end);
    setFrom(value === "today" ? end : value === "7d" ? shiftDate(end, -6) : end.slice(0, 8) + "01");
  }

  async function addExpense(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setExpenseBusy(true); setError("");
    try {
      const response = await apiFetch<{ data: Expense; message?: string }>(expenseEditingId ? "/api/operations/owner/expenses/" + expenseEditingId : "/api/operations/owner/expenses", {
        method: expenseEditingId ? "PATCH" : "POST", body: JSON.stringify({ expense_date: expenseDate, category: expenseCategory, description: expenseDescription.trim(), amount: Number(expenseAmount), payment_method: expensePayment })
      });
      if (!response.ok) throw new Error(response.data.message || "Gagal menyimpan pengeluaran.");
      setExpenseDescription(""); setExpenseAmount(""); setExpenseEditingId(null); setExpenseOpen(false); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Gagal menyimpan pengeluaran."); }
    finally { setExpenseBusy(false); }
  }

  function editExpense(expense: Expense) {
    setExpenseEditingId(expense.id); setExpenseDate(expense.expense_date); setExpenseCategory(expense.category);
    setExpenseDescription(expense.description); setExpenseAmount(String(expense.amount)); setExpensePayment(expense.payment_method); setExpenseOpen(true);
  }

  async function removeExpense() {
    if (!expenseDeleteTarget) return;
    setExpenseBusy(true); setError("");
    try {
      const response = await apiFetch<{ message?: string }>("/api/operations/owner/expenses/" + expenseDeleteTarget.id, { method: "DELETE" });
      if (!response.ok) throw new Error(response.data.message || "Gagal menghapus pengeluaran.");
      setExpenseDeleteTarget(null); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Gagal menghapus pengeluaran."); }
    finally { setExpenseBusy(false); }
  }

  async function reviewDeposit(id: string, status: "ACCEPTED" | "NEEDS_CORRECTION") {
    setReviewBusy(true); setError("");
    try {
      const response = await apiFetch<{ message?: string }>(`/api/operations/sales-deposits/${id}/review`, { method: "PATCH", body: JSON.stringify({ status, review_note: reviewNotes[id] || null }) });
      if (!response.ok) throw new Error(response.data.message || "Gagal memeriksa setoran.");
      await loadStable();
    } catch (e) { setError(e instanceof Error ? e.message : "Gagal memeriksa setoran."); }
    finally { setReviewBusy(false); }
  }

  const payments = { cash: summary?.payment_cash ?? 0, nonCash: summary?.payment_non_cash ?? 0, count: summary?.transaction_count ?? 0 };
  const pendingDeposits = deposits.filter(deposit => deposit.status === "PENDING");
  const correctionDeposits = deposits.filter(deposit => deposit.status === "NEEDS_CORRECTION");
  const outstandingDeposits = deposits.filter(deposit => deposit.status === "PENDING" || deposit.status === "NEEDS_CORRECTION");
  const lowStockCount = typeof summary?.low_stock_count === "number" ? summary.low_stock_count : products.filter(product => product.stock_qty != null && product.stock_qty <= 5).length;
  const totalActiveProducts = typeof summary?.total_active_products === "number" ? summary.total_active_products : products.length;
  const margin = summary && summary.revenue > 0 ? summary.gross_profit / summary.revenue * 100 : null;
  const periodLabel = from === to ? new Date(from + "T12:00:00").toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }) : new Date(from + "T12:00:00").toLocaleDateString("id-ID", { day: "numeric", month: "short" }) + " – " + new Date(to + "T12:00:00").toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
  const selectedTrend = lastSevenDays.find(day => day.day === selectedTrendDay) ?? lastSevenDays[lastSevenDays.length - 1];
  const chartMax = Math.max(1, ...lastSevenDays.map(day => Math.max(day.revenue, day.grossProfit)));
  const totalExpense = expenses.reduce((sum, expense) => sum + Number(expense.amount), 0);
  const quickStartProductsReady = summary?.has_any_products === true;
  const quickStartStockReady = products.some(product => Number(product.stock_qty ?? 0) > 0) || (summary?.transaction_count ?? 0) > 0;
  const quickStartTransactionReady = summary?.has_any_transactions === true || (summary?.transaction_count ?? 0) > 0;
  const showQuickStart = summary?.has_any_products === false || summary?.has_any_transactions === false;
  const showRenewal = (remainingDays != null && remainingDays <= 3) || !["ACTIVE", "TRIALING"].includes(subscriptionStatus);
  const previousProfit = summary?.previous_operating_profit;
  const profitChange = previousProfit == null ? null : (summary?.operating_profit ?? 0) - previousProfit;
  const profitChangePercent = previousProfit == null || previousProfit === 0 ? null : profitChange! / Math.abs(previousProfit) * 100;
  const allTrendDaysEmpty = lastSevenDays.every(day => day.revenue === 0);
  const recentExpenses = expenses.slice(0, 4);

  return <section className="space-y-4 pb-3">
    {(canShowReceivables||canShowPayables)&&<section className="grid grid-cols-2 gap-3" aria-label="Kewajiban dan Piutang">
      {canShowReceivables&&<button type="button" onClick={()=>onNavigate("AR")} className="rounded-2xl border border-slate-200 bg-white p-3 text-left shadow-sm"><span className="text-xs text-slate-500">Total Piutang Pelanggan</span><strong className="mt-2 block break-words text-base font-bold tabular-nums text-slate-900">{money(obligations.receivable)}</strong><span className="mt-1 inline-flex rounded-full bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700">{obligations.receivableOverdue} lewat jatuh tempo</span></button>}
      {canShowPayables&&<button type="button" onClick={()=>onNavigate("AP")} className="rounded-2xl border border-slate-200 bg-white p-3 text-left shadow-sm"><span className="text-xs text-slate-500">Total Utang ke Supplier</span><strong className="mt-2 block break-words text-base font-bold tabular-nums text-slate-900">{money(obligations.payable)}</strong><span className="mt-1 inline-flex rounded-full bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700">{obligations.payableOverdue} lewat jatuh tempo</span></button>}
    </section>}

    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0"><p className="text-xs font-semibold uppercase tracking-wide text-[#0D9488]">Ringkasan usaha</p><h1 className="text-2xl font-bold tracking-tight text-slate-950">Dasbor</h1><p className="text-xs text-slate-500">{periodLabel}</p></div>
      <div className="flex shrink-0 items-center gap-2">
        <button type="button" onClick={()=>exportCsv("jalurstok-laba-rugi-"+from+"-"+to,["Jenis","Periode","Nominal Rp","Keterangan"],[["Omzet",periodLabel,summary?.revenue??0,"Transaksi penjualan aktif"],["HPP",periodLabel,summary?.cogs??0,"Harga pokok penjualan"],["Laba kotor",periodLabel,summary?.gross_profit??0,"Omzet dikurangi HPP"],["Pengeluaran operasional",periodLabel,summary?.operating_expenses??0,"Total beban operasional"],["Laba usaha",periodLabel,summary?.operating_profit??0,"Laba kotor dikurangi pengeluaran"],...(Number(summary?.payment_credit??0)>0?[["Penjualan Kredit",periodLabel,summary?.payment_credit??0,"Belum diterima sebagai kas"]]:[]),...expenses.map(expense=>["Pengeluaran",expense.expense_date,expense.amount,categoryLabels[expense.category]+" - "+expense.description])])} className="min-h-11 rounded-xl border border-[#102b5c] px-3 text-xs font-semibold text-[#102b5c]">Ekspor CSV</button>
        <button type="button" aria-label="Muat ulang dasbor" aria-busy={loading} title="Muat ulang" onClick={() => void Promise.all([load(), loadStable()])} disabled={loading} className="grid min-h-11 min-w-11 place-items-center rounded-full border border-slate-200 bg-white text-[#102b5c] shadow-sm disabled:opacity-50"><RefreshCw size={17} className={loading ? "animate-spin motion-reduce:animate-none" : ""}/></button>
      </div>
    </div>



    {summary?.cash_flow&&<section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" aria-label="Arus Kas Operasional Sederhana">
      <div className="mb-3"><h2 className="text-sm font-bold text-slate-900">Arus Kas Operasional Sederhana</h2><p className="text-xs text-slate-500">{periodLabel}</p></div>
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl bg-emerald-50 p-3"><p className="text-xs text-emerald-800">Penjualan Lunas</p><p className="mt-1 break-words text-base font-bold tabular-nums text-emerald-950">{money(summary?.cash_flow?.sales_cash_in)}</p></div>
        <div className="rounded-xl bg-rose-50 p-3"><p className="text-xs text-rose-800">Beban Operasional</p><p className="mt-1 break-words text-base font-bold tabular-nums text-rose-950">{money(summary?.cash_flow?.operating_expenses_out)}</p></div>
        {showSalesFeatures&&<div className="rounded-xl bg-emerald-50 p-3"><p className="text-xs text-emerald-800">Cicilan Piutang Masuk</p><p className="mt-1 break-words text-base font-bold tabular-nums text-emerald-950">{money(summary?.cash_flow?.receivable_payments_in)}</p></div>}
        {showSalesFeatures&&<div className="rounded-xl bg-rose-50 p-3"><p className="text-xs text-rose-800">Pembayaran Utang Supplier</p><p className="mt-1 break-words text-base font-bold tabular-nums text-rose-950">{money(summary?.cash_flow?.payable_payments_out)}</p></div>}
      </div>
      <div className="mt-3 flex items-center justify-between gap-3 border-t border-slate-100 pt-3"><span className="text-sm font-semibold text-slate-700">Selisih Arus Kas</span><strong className={`text-lg font-bold tabular-nums ${summary?.cash_flow?.net_cash_flow>=0?"text-emerald-700":"text-rose-700"}`}>{money(summary?.cash_flow?.net_cash_flow)}</strong></div>
      <p className="mt-2 text-[11px] leading-relaxed text-slate-500">Belum termasuk pembelian stok tunai langsung (di luar Buku Utang), modal, pajak, dan penyusutan.</p>
    </section>}
    <div className="flex items-center gap-1 overflow-x-auto whitespace-nowrap pb-1">
      {([["today","Hari Ini"],["7d","7 Hari"],["month","Bulan Ini"],["custom","Custom"]] as [RangePreset,string][]).map(([value,label]) => <button key={value} type="button" onClick={() => choosePreset(value)} aria-pressed={preset===value} className={"min-h-9 shrink-0 rounded-full border px-3 text-xs font-semibold " + (preset===value ? "border-[#102b5c] bg-[#102b5c] text-white" : "border-slate-200 bg-white text-slate-600")}>{label}</button>)}
    </div>
    {preset === "custom" && <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-slate-100/75 p-3">
      <label className="space-y-1 text-xs font-semibold text-slate-600">Dari<input type="date" value={from} max={to} onChange={event=>setFrom(event.target.value)} className="min-h-11 w-full rounded-lg border px-2 text-sm text-slate-900"/></label>
      <label className="space-y-1 text-xs font-semibold text-slate-600">Sampai<input type="date" value={to} min={from} onChange={event=>setTo(event.target.value)} className="min-h-11 w-full rounded-lg border px-2 text-sm text-slate-900"/></label>
    </div>}
    {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"><p className="min-w-0 flex-1">{error}</p><button type="button" onClick={() => { void load(); void loadStable(); }} className="min-h-10 shrink-0 rounded-lg border border-red-200 bg-white px-3 font-semibold text-red-800">Coba Lagi</button></div>}

    <article className="overflow-hidden rounded-2xl bg-gradient-to-br from-[#102b5c] to-[#1a3f7a] p-4 text-white shadow-lg shadow-[#102b5c]/15 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2"><h2 className="text-sm font-semibold text-blue-100">Laba Usaha</h2><button type="button" aria-label="Penjelasan perhitungan laba usaha" aria-expanded={methodInfoOpen} onClick={()=>setMethodInfoOpen(value=>!value)} className="grid min-h-11 min-w-11 place-items-center rounded-full border border-white/30 text-blue-100"><Info size={14}/></button></div>
        <button type="button" aria-label={hiddenMoney ? "Tampilkan nominal" : "Sembunyikan nominal"} onClick={()=>setHiddenMoney(value=>!value)} className="grid min-h-11 min-w-11 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20">{hiddenMoney?<EyeOff size={18}/>:<Eye size={18}/>}</button>
      </div>
      {methodInfoOpen && <div className="mt-3 rounded-xl border border-white/15 bg-white/10 p-3 text-xs leading-5 text-blue-50">Laba usaha = omzet dikurangi HPP produk yang terjual dan beban operasional yang dicatat pada periode ini. Hasil ini mengikuti data transaksi dan harga modal yang tersimpan; biaya atau penyesuaian yang belum dicatat tidak termasuk.</div>}
      <p className="mt-2 break-words text-3xl font-extrabold tracking-tight tabular-nums sm:text-4xl">{displayMoney(summary?.operating_profit)}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {margin != null && <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">Margin {margin.toLocaleString("id-ID", { maximumFractionDigits: 1 })}%</span>}
        {summary != null && <span className="text-xs text-blue-100">{summary.transaction_count} transaksi</span>}
        {summary?.transaction_count === 0 ? <p className="text-xs text-blue-100">Belum ada transaksi pada periode ini</p> : summary != null && (summary.transaction_count ?? 0) > 0 && summary.previous_revenue === 0 ? <p className="text-xs text-blue-100">Periode sebelumnya belum memiliki transaksi</p> : summary?.has_any_transactions === true && summary.previous_operating_profit != null && (summary.operating_profit !== 0 || summary.previous_operating_profit !== 0) && <span className={"rounded-full px-3 py-1 text-xs font-semibold " + ((profitChange ?? 0) >= 0 ? "bg-emerald-400/20 text-emerald-100" : "bg-rose-400/20 text-rose-100")}>{profitChangePercent == null ? "Periode pembanding tersedia" : `${profitChange! >= 0 ? "Naik" : "Turun"} ${Math.abs(profitChangePercent).toLocaleString("id-ID", { maximumFractionDigits: 1 })}% dari periode lalu`}</span>}
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2 border-t border-white/15 pt-3">
        {[["Omzet",summary?.revenue],["Modal (HPP)",summary?.cogs],["Pengeluaran",summary?.operating_expenses]].map(([label,value])=><div key={String(label)} className="min-w-0"><p className="text-xs text-blue-100">{label}</p><p className="mt-1 break-words text-sm font-bold tabular-nums sm:text-base">{displayMoney(value as number | null | undefined)}</p></div>)}
      </div>
    </article>
    {((!profileGuideHidden && missingProfile.some(item=>!item.complete)) || Number(summary?.voided_today_count??0)>0 || Number(summary?.price_changes_today_count??0)>0 || outstandingDeposits.length>0 || showRenewal) && <section className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50/50 p-3 sm:p-4"><h2 className="text-sm font-bold text-slate-800">Perlu Tindakan</h2>    {!profileGuideHidden && missingProfile.some(item => !item.complete) && <section className="rounded-xl border border-blue-200 bg-blue-50/70 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><div className="min-w-0"><h2 className="text-sm font-bold text-[#102b5c]">Lengkapi Profil Usaha <span className="ml-1 text-xs font-semibold text-slate-600">{missingProfile.filter(item=>item.complete).length}/3</span></h2><p className="text-xs text-slate-600">Lengkapi kontak dan identitas untuk nota usaha.</p></div><div className="flex shrink-0 items-center gap-1.5"><button type="button" onClick={()=>onNavigate("TEAM")} className="min-h-9 rounded-lg bg-[#102b5c] px-3 text-xs font-bold text-white">Lengkapi</button><button type="button" onClick={()=>{setProfileGuideHidden(true);try{localStorage.setItem(profileGuideStorageKey,"1");}catch{/* Storage unavailable. */}}} className="min-h-9 rounded-lg px-2 text-xs font-semibold text-slate-600 hover:bg-white">Nanti saja</button></div></div><p className="mt-2 text-xs text-slate-600">{missingProfile.filter(item=>!item.complete).map(item=>item.label).join(" · ")} belum lengkap.</p></section>}
    {outstandingDeposits.length>0&&<a href="#sales-deposit-review" className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-amber-200 bg-white px-4 text-sm font-semibold text-amber-900"><span>{outstandingDeposits.length} setoran Sales menunggu pemeriksaan / perbaikan</span><span aria-hidden="true">↓</span></a>}
    {(Number(summary?.voided_today_count??0)>0||Number(summary?.price_changes_today_count??0)>0)&&<div className="grid gap-2 sm:grid-cols-2">
      {Number(summary?.voided_today_count??0)>0&&<button type="button" onClick={()=>onNavigate("AUDIT_VOIDED")} className="flex min-h-14 items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-left text-sm font-semibold text-amber-950 hover:bg-amber-100"><span>{summary!.voided_today_count} transaksi dibatalkan hari ini</span><span aria-hidden="true">›</span></button>}
      {Number(summary?.price_changes_today_count??0)>0&&<button type="button" onClick={()=>onNavigate("AUDIT")} className="flex min-h-14 items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-left text-sm font-semibold text-blue-950 hover:bg-blue-100"><span>{summary!.price_changes_today_count} perubahan harga produk hari ini</span><span aria-hidden="true">›</span></button>}
    </div>}
    {showRenewal&&<section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4"><div><p className="font-bold text-amber-950">Status langganan: {labelSubscription(subscriptionStatus)}</p><p className="text-sm text-amber-900">{remainingDays==null?"Perpanjang masa aktif usaha Anda.":remainingDays<=0?"Masa aktif sudah berakhir.":"Sisa masa aktif "+remainingDays+" hari · Paket "+labelPlan(subscriptionPlan)}</p></div><button type="button" onClick={()=>onOpenSubscriptionPayment?onOpenSubscriptionPayment():openWhatsAppRenewal({businessName,ownerEmail,plan:labelPlan(subscriptionPlan),status:labelSubscription(subscriptionStatus),remainingDays,supportWhatsapp})} className="min-h-11 rounded-xl bg-[#102b5c] px-4 text-sm font-semibold text-white">Pilih Paket & Pembayaran</button></section>}</section>}



    {showQuickStart&&<section aria-labelledby="owner-quick-start-title" className="rounded-2xl border border-[#0D9488]/30 bg-white p-3 shadow-sm"><div><h2 id="owner-quick-start-title" className="text-sm font-bold text-[#102b5c]">Mulai Cepat dalam 3 Langkah</h2><p className="mt-1 text-xs text-slate-600">Siapkan produk, stok awal, lalu coba transaksi pertama.</p></div><div className="mt-3 grid gap-2 sm:grid-cols-3"><button type="button" onClick={()=>onNavigate("WH")} aria-current={quickStartProductsReady?"step":undefined} className={"min-h-16 rounded-xl border p-3 text-left "+(quickStartProductsReady?"border-emerald-200 bg-emerald-50/60":"border-slate-200")}><span className={"block text-xs font-semibold "+(quickStartProductsReady?"text-emerald-700":"text-slate-500")}>{quickStartProductsReady?"✓ Selesai":"1"}</span><b className="mt-1 block text-sm text-[#102b5c]">Tambah produk & harga jual</b><span className="text-xs text-slate-500">Buat katalog produk.</span></button><button type="button" onClick={()=>onNavigate("WH_INBOUND")} aria-current={quickStartStockReady?"step":undefined} className={"min-h-16 rounded-xl border p-3 text-left "+(quickStartStockReady?"border-emerald-200 bg-emerald-50/60":"border-slate-200")}><span className={"block text-xs font-semibold "+(quickStartStockReady?"text-emerald-700":"text-slate-500")}>{quickStartStockReady?"✓ Selesai":"2"}</span><b className="mt-1 block text-sm text-[#102b5c]">Catat pembelian / stok awal</b><span className="text-xs text-slate-500">Isi stok gudang atau toko.</span></button><button type="button" onClick={()=>onNavigate("POS")} aria-current={quickStartTransactionReady?"step":undefined} className={"min-h-16 rounded-xl border p-3 text-left "+(quickStartTransactionReady?"border-emerald-200 bg-emerald-50/60":"border-slate-200")}><span className={"block text-xs font-semibold "+(quickStartTransactionReady?"text-emerald-700":"text-slate-500")}>{quickStartTransactionReady?"✓ Selesai":"3"}</span><b className="mt-1 block text-sm text-[#102b5c]">Coba transaksi pertama di Kasir</b><span className="text-xs text-slate-500">Catat penjualan pertama.</span></button></div></section>}

    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between gap-2"><div><h2 className="font-bold text-slate-900">Uang Masuk</h2><p className="text-xs text-slate-500">Rekap pembayaran dari transaksi tersimpan</p></div>{summary != null && <p className="text-xs text-slate-500">{payments.count} transaksi</p>}</div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <div className="flex h-full flex-col justify-between rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Tunai</p><p className="mt-1 font-bold tabular-nums text-slate-900">{displayMoney(payments.cash)}</p></div>
        <div className="flex h-full flex-col justify-between rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Non-Tunai</p><p className="mt-1 font-bold tabular-nums text-slate-900">{displayMoney(payments.nonCash)}</p></div>
      </div>
      {Number(summary?.payment_credit??0)>0&&<div className="mt-2 flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3"><div><p className="text-xs font-semibold text-amber-900">Penjualan Kredit</p><p className="text-xs text-amber-800">Belum diterima sebagai kas.</p></div><b className="tabular-nums text-amber-950">{displayMoney(summary?.payment_credit)}</b></div>}
      <p className="mt-2 text-xs text-slate-500">Pencatatan pembayaran non-tunai (diproses di luar aplikasi).</p>
      {showSalesFeatures && <div id="sales-deposit-review" className="mt-3 scroll-mt-24 border-t border-slate-100 pt-3">
        {pendingDeposits.length === 0 && correctionDeposits.length === 0 ? <p className="flex items-center gap-2 text-sm font-semibold text-emerald-700"><CheckCircle2 size={17}/> Semua setoran Sales sudah diverifikasi</p> :
          <div className="space-y-3"><p className="text-sm font-semibold text-amber-800">{pendingDeposits.length} setoran menunggu · {correctionDeposits.length} perlu perbaikan</p>
            {outstandingDeposits.slice(0,3).map(deposit=><article key={deposit.id} className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
              <div className="flex flex-wrap justify-between gap-2 text-sm"><b>{deposit.sales_user?.name ?? "Sales"} · {deposit.location?.name ?? "Lokasi"}</b><span className="text-xs text-slate-500">{deposit.deposit_date}</span></div>
              <p className="mt-1 text-sm">Setoran {displayMoney(deposit.deposit_amount)}</p>
              <label className="mt-2 block text-xs font-medium text-slate-600">Catatan pemeriksaan<textarea value={reviewNotes[deposit.id] ?? ""} onChange={event=>setReviewNotes(current=>({...current,[deposit.id]:event.target.value}))} className="mt-1 min-h-10 w-full rounded-lg border px-3 py-2 text-sm"/></label>
              <div className="mt-2 flex flex-wrap gap-2"><button type="button" disabled={reviewBusy} onClick={()=>void reviewDeposit(deposit.id,"ACCEPTED")} className="min-h-11 rounded-xl bg-emerald-700 px-3 text-xs font-semibold text-white disabled:opacity-50">Terima</button><button type="button" disabled={reviewBusy} onClick={()=>void reviewDeposit(deposit.id,"NEEDS_CORRECTION")} className="min-h-11 rounded-xl border border-amber-300 bg-white px-3 text-xs font-semibold text-amber-800 disabled:opacity-50">Minta Perbaikan</button></div>
            </article>)}
          </div>}
      </div>}
    </section>

    {showSalesFeatures && <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-bold text-slate-900">Performa Tim Sales</h2><p className="text-xs text-slate-500">Omzet bersih, setoran, dan barang rusak · {periodLabel}</p></div><span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-600">{salesPerformance?.sales.length ?? 0} akun</span></div>
      {(salesPerformance?.sales ?? []).length ? <div className="mt-3 space-y-3">{salesPerformance!.sales.map(sales => <article key={sales.user_id} className="rounded-xl border border-slate-200 p-3">
        <h3 className="font-semibold text-slate-900">{sales.name}</h3>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
          <div className="rounded-lg bg-slate-50 p-2"><p className="text-xs text-slate-500">Omzet bersih</p><p className="text-sm font-bold tabular-nums">{displayMoney(sales.net_revenue)}</p></div>
          <div className="rounded-lg bg-emerald-50 p-2"><p className="text-xs text-emerald-800">Setoran diterima</p><p className="text-sm font-bold tabular-nums">{displayMoney(sales.deposit_accepted)}</p></div>
          <div className="rounded-lg bg-amber-50 p-2"><p className="text-xs text-amber-900">Setoran menunggu</p><p className="text-sm font-bold tabular-nums">{displayMoney(sales.deposit_pending)}</p></div>
          <div className="rounded-lg bg-rose-50 p-2"><p className="text-xs text-rose-800">Barang rusak</p><p className="text-sm font-bold tabular-nums">{sales.damaged_qty.toLocaleString("id-ID")} unit</p></div>
          <div className="rounded-lg bg-rose-50 p-2"><p className="text-xs text-rose-800">Estimasi kerugian</p><p className="text-sm font-bold tabular-nums">{displayMoney(sales.damaged_loss)}</p></div>
        </div>
      </article>)}</div> : <p className="mt-3 rounded-xl bg-slate-50 p-3 text-sm text-slate-500">Belum ada akun Sales aktif pada usaha ini.</p>}
      <div className="mt-4 border-t border-slate-100 pt-3"><div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-semibold text-slate-900">Kerugian Barang Rusak</h3><p className="text-xs text-slate-500">Qty rusak × HPP produk saat ini</p></div><div className="text-right"><p className="text-xs text-slate-500">{(salesPerformance?.damaged_total_qty ?? 0).toLocaleString("id-ID")} unit</p><p className="font-bold tabular-nums text-rose-700">{displayMoney(salesPerformance?.damaged_total_loss ?? 0)}</p></div></div>
        {(salesPerformance?.damaged_products ?? []).length ? <div className="mt-2 divide-y divide-slate-100">{salesPerformance!.damaged_products.map(product => <div key={product.product_id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"><div className="min-w-0"><p className="font-semibold text-slate-800">{product.name}</p><p className="text-xs text-slate-500">{product.qty_damaged} unit × {displayMoney(product.unit_cost)}</p></div><strong className="tabular-nums text-rose-700">{displayMoney(product.loss)}</strong></div>)}</div> : <p className="mt-2 text-sm text-slate-500">Belum ada barang rusak pada periode ini.</p>}
      </div>
    </section>}

    <div className="grid gap-3 lg:grid-cols-3">
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-2">
        <div className="flex items-center justify-between gap-2"><div><h2 className="font-bold text-slate-900">Tren 7 Hari</h2><p className="text-xs text-slate-500">Omzet dan laba kotor</p></div><TrendingUp size={18} className="text-[#0D9488]"/></div>
        <div className="mt-3 flex items-center gap-3 text-xs text-slate-500"><span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-[#102b5c]"/>Omzet</span><span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-[#0D9488]"/>Laba kotor</span></div>
        {allTrendDaysEmpty ? <div className="js-flow-surface mt-3 rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center"><TrendingUp size={24} className="mx-auto text-slate-400"/><p className="mt-2 text-sm font-semibold text-slate-700">Belum ada transaksi dalam 7 hari terakhir</p><p className="mt-1 text-xs text-slate-500">Grafik akan terisi otomatis setelah transaksi pertama.</p></div> : <>
          <div className="mt-3 overflow-hidden rounded-xl bg-slate-50/70"><svg viewBox="0 0 700 190" role="img" aria-label="Grafik batang omzet dan laba kotor selama tujuh hari" className="block h-auto w-full">
            {[0,1,2,3].map(step=>{const y=148-step*43;return <g key={step}><line x1="48" x2="690" y1={y} y2={y} stroke="#dbe4ed" strokeWidth="1"/><text x="42" y={y+4} textAnchor="end" fontSize="11" fill="#64748b">{compactMoney(chartMax*step/3)}</text></g>;})}
            {lastSevenDays.map((day,index)=>{const x=75+index*88;const revenueHeight=Math.max(2,day.revenue/chartMax*128);const profitHeight=Math.max(2,Math.max(0,day.grossProfit)/chartMax*128);return <g key={day.day}><rect x={x-30} y="8" width="76" height="150" rx="9" fill={selectedTrendDay===day.day?"#dce8f4":"transparent"}/><rect x={x-17} y={148-revenueHeight} width="25" height={revenueHeight} rx="5" fill="#102b5c"/><rect x={x+12} y={148-profitHeight} width="25" height={profitHeight} rx="5" fill="#0D9488"/><text x={x+5} y="176" textAnchor="middle" fontSize="11" fontWeight={selectedTrendDay===day.day?700:500} fill="#475569">{day.label}</text></g>;})}
          </svg></div>
          <div className="mt-2 flex flex-wrap gap-2" aria-label="Pilih hari pada grafik">{lastSevenDays.map(day=><button key={day.day} type="button" aria-label={day.label+", omzet "+money(day.revenue)+", laba kotor "+money(day.grossProfit)} aria-pressed={selectedTrendDay===day.day} onClick={()=>setSelectedTrendDay(day.day)} className={"min-h-11 flex-1 rounded-xl px-2 text-xs font-semibold "+(selectedTrendDay===day.day?"bg-[#102b5c] text-white":"bg-slate-100 text-slate-600")}>{day.label}</button>)}</div>
          <div className="mt-3 rounded-xl bg-[#eef6f6] p-3"><p className="text-xs font-semibold text-slate-700">{new Date(selectedTrend.day+"T12:00:00").toLocaleDateString("id-ID",{weekday:"long",day:"numeric",month:"long"})}</p><div className="mt-2 grid grid-cols-2 gap-3"><div><p className="text-xs text-slate-500">Omzet</p><p className="text-sm font-bold tabular-nums text-[#102b5c]">{displayMoney(selectedTrend.revenue)}</p></div><div><p className="text-xs text-slate-500">Laba Kotor</p><p className="text-sm font-bold tabular-nums text-[#0D9488]">{displayMoney(selectedTrend.grossProfit)}</p></div></div></div>
        </>}
        <div className="mt-3 grid grid-cols-2 gap-2"><div className="rounded-xl bg-slate-100/75 p-3"><p className="text-xs text-slate-500">Hari Terbaik</p><p className="mt-1 text-xs font-semibold text-slate-800">{lastSevenDays.reduce((best,day)=>day.revenue>best.revenue?day:best,lastSevenDays[0]).label}</p><p className="text-sm font-bold tabular-nums text-[#102b5c]">{displayMoney(Math.max(...lastSevenDays.map(day=>day.revenue)))}</p></div><div className="rounded-xl bg-slate-100/75 p-3"><p className="text-xs text-slate-500">Rata-rata Harian</p><p className="mt-1 text-xs font-semibold text-slate-800">Omzet · 7 hari</p><p className="text-sm font-bold tabular-nums text-[#102b5c]">{displayMoney(lastSevenDays.reduce((sum,day)=>sum+day.revenue,0)/7)}</p></div></div>
      </section>
      {products.length === 0 ? <button type="button" onClick={()=>onNavigate("WH")} className="flex min-h-36 flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50 p-4 text-left shadow-sm hover:bg-slate-100"><span className="text-sm font-bold text-slate-800">Belum Ada Produk</span><span><span className="block text-2xl font-extrabold text-slate-800">0 produk</span><span className="text-xs text-slate-600">Tambahkan produk pertama melalui menu Stok.</span></span></button> : <button type="button" onClick={()=>onNavigate("WOPS_LOW_STOCK")} className={"flex min-h-36 flex-col justify-between rounded-2xl border p-4 text-left shadow-sm " + (lowStockCount > 0 ? "border-amber-200 bg-amber-50 hover:bg-amber-100/70" : "border-emerald-200 bg-emerald-50/70 hover:bg-emerald-50")}>
        <span className="flex items-center justify-between gap-2"><span className={"text-sm font-bold " + (lowStockCount > 0 ? "text-amber-950" : "text-emerald-950")}>{lowStockCount > 0 ? "Perlu Perhatian" : "Stok Aman"}</span><span className={"rounded-full bg-white px-2.5 py-1 text-xs font-bold " + (lowStockCount > 0 ? "text-amber-900" : "text-emerald-800")}>{lowStockCount} produk</span></span>
        <span><span className={"block text-2xl font-extrabold tabular-nums " + (lowStockCount > 0 ? "text-amber-950" : "text-emerald-950")}>{lowStockCount}</span><span className={"text-xs " + (lowStockCount > 0 ? "text-amber-900" : "text-emerald-900")}>{lowStockCount > 0 ? "produk menipis · Buka Stok" : "Semua produk berada di atas batas minimal · Buka Stok"}</span></span>
      </button>}
      <p className="mt-1 text-xs text-slate-500">batas stok minimum (≤ 5 jika belum diatur)</p>
    </div>

    <div className="grid gap-3 lg:grid-cols-2">
    <Card className="p-4">
      <div className="flex items-center justify-between gap-2"><div><h2 className="font-bold text-slate-900">Produk Terlaris</h2><p className="text-xs text-slate-500">3 produk dengan jumlah terjual terbanyak</p><p className="mt-1 text-xs font-semibold text-[#0D9488]">Katalog: {totalActiveProducts}{maxProducts != null ? " / " + maxProducts : ""} produk</p>{maxProducts != null && totalActiveProducts > maxProducts && <p role="status" className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs leading-5 text-amber-900">Produk aktif melebihi kuota paket ({totalActiveProducts} / {maxProducts}). Produk lama tetap aman, penambahan produk baru dibatasi.</p>}</div><span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-600">{periodLabel}</span></div>
      {(summary?.top_products ?? []).length ? <div className="mt-3 divide-y divide-slate-100">{summary!.top_products.map((product,index)=><div key={product.product_id} className="flex items-center justify-between gap-3 py-2"><div className="flex min-w-0 items-center gap-3"><span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-slate-100 text-xs font-bold text-slate-600">{index+1}</span><div className="min-w-0"><p className="truncate text-sm font-semibold text-slate-900">{product.name}</p><p className="text-xs text-slate-500">{product.qty_sold.toLocaleString("id-ID")} terjual</p></div></div><strong className="shrink-0 text-sm tabular-nums text-slate-900">{displayMoney(product.total_sales)}</strong></div>)}</div> : <p className="mt-3 rounded-xl bg-slate-50 p-3 text-sm text-slate-500">Belum ada penjualan pada periode ini. Produk yang terjual akan tampil di sini.</p>}
    </Card>

    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between gap-3"><div><h2 className="font-bold text-slate-900">Pengeluaran Terbaru</h2><p className="text-xs text-slate-500">Total periode ini: <strong className="tabular-nums">{displayMoney(totalExpense)}</strong></p></div><button type="button" onClick={()=>setExpenseOpen(value=>!value)} className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-xl bg-[#102b5c] px-3 text-xs font-semibold text-white"><Plus size={15}/> Catat Pengeluaran</button></div>
      <Modal open={expenseOpen} onClose={()=>{setExpenseOpen(false);setExpenseEditingId(null);}} title={expenseEditingId ? "Edit pengeluaran usaha" : "Catat pengeluaran usaha"} className="max-w-xl">
        <form onSubmit={addExpense} className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs font-semibold text-slate-600">Tanggal<Input required type="date" value={expenseDate} onChange={event=>setExpenseDate(event.target.value)}/></label>
          <label className="space-y-1 text-xs font-semibold text-slate-600">Kategori<Select value={expenseCategory} onChange={event=>setExpenseCategory(event.target.value)}>{Object.entries(categoryLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</Select></label>
          <label className="space-y-1 text-xs font-semibold text-slate-600">Nominal (Rp)<Input required type="number" min="0.01" max="1000000000000" step="0.01" inputMode="decimal" value={expenseAmount} onChange={event=>setExpenseAmount(event.target.value)} placeholder="Contoh: 250000"/></label>
          <label className="space-y-1 text-xs font-semibold text-slate-600">Keterangan<Input required minLength={1} maxLength={160} value={expenseDescription} onChange={event=>setExpenseDescription(event.target.value)} placeholder="Contoh: Bayar listrik toko"/></label>
          <label className="space-y-1 text-xs font-semibold text-slate-600">Pembayaran<Select value={expensePayment} onChange={event=>setExpensePayment(event.target.value)}><option value="CASH">Tunai</option><option value="TRANSFER">Non-Tunai</option></Select></label>
          <Button disabled={expenseBusy} className="self-end">{expenseBusy?"Menyimpan...":expenseEditingId?"Simpan Perubahan":"Simpan Pengeluaran"}</Button>
        </form>
      </Modal>
      <div className="mt-3 space-y-2">{recentExpenses.map(expense=><article key={expense.id} className="flex items-center justify-between gap-2 border-t border-slate-100 py-2"><div className="min-w-0"><p className="truncate text-sm font-semibold text-slate-900">{expense.description}</p><p className="text-xs text-slate-500">{expense.expense_date} · {categoryLabels[expense.category] ?? "Lainnya"}</p></div><div className="flex shrink-0 flex-col items-end gap-1"><strong className="text-sm tabular-nums text-slate-900">{displayMoney(expense.amount)}</strong><div className="flex gap-1"><button type="button" onClick={()=>editExpense(expense)} className="min-h-9 rounded-lg border border-slate-200 px-2 text-xs font-semibold text-slate-700">Edit</button><button type="button" onClick={()=>setExpenseDeleteTarget(expense)} className="min-h-9 rounded-lg border border-rose-200 px-2 text-xs font-semibold text-rose-700">Hapus</button></div></div></article>)}{recentExpenses.length===0&&<p className="border-t border-slate-100 pt-3 text-sm text-slate-500">Belum ada pengeluaran pada periode ini.</p>}</div>
      <Modal open={Boolean(expenseDeleteTarget)} onClose={()=>setExpenseDeleteTarget(null)} title="Hapus pengeluaran?" className="max-w-md">
        <p className="text-sm text-slate-600">Pengeluaran {expenseDeleteTarget?.description ?? "ini"} akan dihapus dari catatan usaha. Tindakan ini tidak dapat dibatalkan.</p>
        <div className="mt-4 flex justify-end gap-2"><Button variant="secondary" onClick={()=>setExpenseDeleteTarget(null)} disabled={expenseBusy}>Batal</Button><Button variant="danger" onClick={()=>void removeExpense()} disabled={expenseBusy}>{expenseBusy?"Menghapus...":"Hapus Pengeluaran"}</Button></div>
      </Modal>
    </section>

    </div>

    {summary?.cash_flow&&<Card className="space-y-3 p-4"><div><h2 className="font-bold text-slate-900">Arus Kas Operasional Sederhana</h2><p className="text-xs text-slate-500">Pergerakan kas masuk dan keluar pada periode terpilih.</p></div><div className="grid gap-3 sm:grid-cols-2"><div className="space-y-2"><div className="flex justify-between gap-2 text-sm"><span>Penjualan Lunas</span><b>{displayMoney(summary?.cash_flow?.sales_cash_in)}</b></div>{showSalesFeatures&&<div className="flex justify-between gap-2 text-sm"><span>Cicilan Piutang Masuk</span><b>{displayMoney(summary?.cash_flow?.receivable_payments_in)}</b></div>}</div><div className="space-y-2"><div className="flex justify-between gap-2 text-sm"><span>Beban Operasional</span><b>{displayMoney(summary?.cash_flow?.operating_expenses_out)}</b></div>{showSalesFeatures&&<div className="flex justify-between gap-2 text-sm"><span>Pembayaran Utang Supplier</span><b>{displayMoney(summary?.cash_flow?.payable_payments_out)}</b></div>}</div></div><div className="flex items-center justify-between border-t border-slate-200 pt-3"><span className="text-sm font-bold">Selisih Arus Kas</span><b className="text-lg tabular-nums">{displayMoney(summary?.cash_flow?.net_cash_flow)}</b></div><p className="text-xs leading-5 text-slate-500">Belum termasuk pembelian stok tunai langsung (di luar Buku Utang), modal, pajak, dan penyusutan.</p></Card>}
    <div className="grid grid-cols-3 gap-2">
      <button type="button" onClick={()=>onNavigate("WOPS")} className="min-h-20 rounded-xl border border-slate-200 bg-white p-3 text-left hover:border-[#0D9488]"><span className="text-xs font-bold text-[#0D9488]">Stok</span><span className="mt-1 block text-sm font-bold text-slate-900">Semua Lokasi</span></button>
      <button type="button" onClick={()=>onNavigate("TX")} className="min-h-20 rounded-xl border border-slate-200 bg-white p-3 text-left hover:border-[#0D9488]"><span className="text-xs font-bold text-[#0D9488]">Laporan</span><span className="mt-1 block text-sm font-bold text-slate-900">Penjualan</span></button>
      <button type="button" onClick={()=>onNavigate("TEAM")} className="min-h-20 rounded-xl border border-slate-200 bg-white p-3 text-left hover:border-[#0D9488]"><span className="text-xs font-bold text-[#0D9488]">{subscriptionPlan==="STARTER"?"Kasir & Profil":showSalesFeatures?"Tim":"Profil & Logo"}</span><span className="mt-1 block text-sm font-bold text-slate-900">{subscriptionPlan==="STARTER"?"Kasir":showSalesFeatures?"Karyawan":"Identitas Usaha"}</span></button>
    </div>
  </section>;
}
