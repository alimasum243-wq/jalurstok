import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Eye, EyeOff, Info, RefreshCw } from "lucide-react";
import { apiFetch } from "../lib/api";
import { exportCsv } from "../lib/csv";
import { openWhatsAppRenewal } from "../lib/whatsapp";
import { labelPlan, labelSubscription } from "../lib/labels";
import { Card, SkeletonBlock, Badge, StatCard } from "./ui";
import CashInAndDepositsSection from "./owner-dashboard/CashInAndDepositsSection";
import SalesPerformanceSection from "./owner-dashboard/SalesPerformanceSection";
import TrendSevenDaysSection from "./owner-dashboard/TrendSevenDaysSection";
import TopProductsSection from "./owner-dashboard/TopProductsSection";
import RecentExpensesSection from "./owner-dashboard/RecentExpensesSection";
import { categoryLabels, dateKey, money, shiftDate } from "./owner-dashboard/types";
import type { DailyTrend, Deposit, Expense, RangePreset, SalesPerformance, Summary } from "./owner-dashboard/types";

export default function OwnerDashboard({ showSalesFeatures = false, maxProducts = null, onNavigate, onOpenSubscriptionPayment, supportWhatsapp, tenantId, businessName = "", ownerEmail = "", subscriptionStatus = "", subscriptionPlan = "STARTER", canShowReceivables = false, canShowPayables = false, remainingDays = null, logoUrl = null, phone = null, address = null }: { showSalesFeatures?: boolean; maxProducts?: number | null; onOpenSubscriptionPayment?: () => void; supportWhatsapp?: string | null; tenantId: string; onNavigate: (tab: "WOPS" | "WOPS_LOW_STOCK" | "TX" | "TEAM" | "WH" | "WH_INBOUND" | "POS" | "AUDIT" | "AUDIT_VOIDED" | "AR" | "AP") => void; canShowReceivables?: boolean; canShowPayables?: boolean; businessName?: string; ownerEmail?: string; subscriptionStatus?: string; subscriptionPlan?: string; remainingDays?: number | null; logoUrl?: string | null; phone?: string | null; address?: string | null }) {
  const today = dateKey(new Date());
  const [obligations,setObligations]=useState<{receivable:number;receivableOverdue:number;payable:number;payableOverdue:number}>({receivable:0,receivableOverdue:0,payable:0,payableOverdue:0});
  useEffect(()=>{let active=true;const load=async()=>{const jobs:Promise<any>[]=[];if(canShowReceivables)jobs.push(apiFetch<any>("/api/receivables?summary_only=true").then(r=>({kind:"receivable",r})).catch(()=>null));if(canShowPayables)jobs.push(apiFetch<any>("/api/payables?summary_only=true").then(r=>({kind:"payable",r})).catch(()=>null));const results=await Promise.all(jobs);if(!active)return;setObligations(prev=>{const next={...prev};for(const item of results){if(!item?.r?.ok)continue;const s=item.r.data.summary??{};if(item.kind==="receivable"){next.receivable=Number(s.total_outstanding??0);next.receivableOverdue=Number(s.overdue_count??0);}else{next.payable=Number(s.total_outstanding??0);next.payableOverdue=Number(s.overdue_count??0);}}return next;});};void load();return()=>{active=false;};},[canShowReceivables,canShowPayables]);
  const [preset, setPreset] = useState<RangePreset>("today");
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [deposits, setDeposits] = useState<Deposit[]>([]);
  const [salesPerformance, setSalesPerformance] = useState<SalesPerformance | null>(null);
  const [dailyTrend, setDailyTrend] = useState<DailyTrend[]>([]);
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
        apiFetch<{ data: Expense[]; message?: string }>("/api/operations/owner/expenses?" + query.toString() + "&limit=4"),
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
    } catch (e) { setError(e instanceof Error ? e.message : "Gagal memuat dashboard."); }
    finally { setLoading(false); }
  }, [from, to, preset, showSalesFeatures]);

  const loadStable = useCallback(async () => {
    try {
      const trendFrom = shiftDate(today, -6);
      const trendStart = new Date(trendFrom + "T00:00:00+07:00").toISOString();
      const trendEnd = new Date(today + "T23:59:59.999+07:00").toISOString();
      const [depositResponse, trendResponse] = await Promise.all([
        showSalesFeatures ? apiFetch<{ data: Deposit[] }>("/api/operations/sales-deposits?status=open") : Promise.resolve(null),
        apiFetch<{ data: Summary; message?: string }>("/api/operations/owner/summary?from=" + encodeURIComponent(trendStart) + "&to=" + encodeURIComponent(trendEnd) + "&include_stock_counts=false"),
      ]);
      if (depositResponse?.ok) setDeposits(depositResponse.data.data ?? []); else if (!showSalesFeatures) setDeposits([]);
      if (trendResponse.ok) setDailyTrend(trendResponse.data.data.daily_trend ?? []);
      // Stock count and stock-presence signals come from the owner summary response.
    } catch (e) { setError(e instanceof Error ? e.message : "Gagal memuat data pendukung dashboard."); }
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

  if (loading && !summary) return <section className="animate-pulse motion-reduce:animate-none space-y-4" aria-label="Memuat dashboard pemilik"><SkeletonBlock className="h-9 w-56"/><SkeletonBlock className="h-11"/><SkeletonBlock className="h-40 rounded-2xl"/><div className="grid gap-3 lg:grid-cols-7"><div className="space-y-3 lg:col-span-4"><SkeletonBlock className="h-48"/><SkeletonBlock className="h-28"/></div><div className="space-y-3 lg:col-span-3"><SkeletonBlock className="h-28"/><SkeletonBlock className="h-28"/></div></div></section>;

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
  const lowStockCount = summary?.low_stock_count ?? 0;
  const totalActiveProducts = summary?.total_active_products ?? 0;
  const margin = summary && summary.revenue > 0 ? summary.gross_profit / summary.revenue * 100 : null;
  const periodLabel = from === to ? new Date(from + "T12:00:00").toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }) : new Date(from + "T12:00:00").toLocaleDateString("id-ID", { day: "numeric", month: "short" }) + " – " + new Date(to + "T12:00:00").toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
  const selectedTrend = lastSevenDays.find(day => day.day === selectedTrendDay) ?? lastSevenDays[lastSevenDays.length - 1];
  const chartMax = Math.max(1, ...lastSevenDays.map(day => Math.max(day.revenue, day.grossProfit)));
  const totalExpense = Number(summary?.operating_expenses ?? 0);
  const quickStartProductsReady = summary?.has_any_products === true;
  const quickStartStockReady = summary?.has_any_stock === true;
  const quickStartTransactionReady = summary?.has_any_transactions === true;
  const showQuickStart = summary != null && !(quickStartProductsReady && quickStartStockReady && quickStartTransactionReady);
  const showRenewal = (remainingDays != null && remainingDays <= 3) || !["ACTIVE", "TRIALING"].includes(subscriptionStatus);
  const previousProfit = summary?.previous_operating_profit;
  const profitChange = previousProfit == null ? null : (summary?.operating_profit ?? 0) - previousProfit;
  const profitChangePercent = previousProfit == null || previousProfit === 0 ? null : profitChange! / Math.abs(previousProfit) * 100;
  const allTrendDaysEmpty = lastSevenDays.every(day => day.revenue === 0);
  const recentExpenses = expenses.slice(0, 4);

  return <section className="@container space-y-4 pb-6 sm:space-y-5">
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0"><p className="text-xs font-semibold uppercase tracking-wide text-js-teal-ink">Ringkasan usaha</p><h1 className="text-2xl font-bold tracking-tight text-slate-950">Dashboard</h1><p className="text-xs text-slate-500">{periodLabel}</p></div>
      <div className="flex shrink-0 items-center gap-2">
        <button type="button" onClick={()=>exportCsv("jalurstok-laba-rugi-"+from+"-"+to,["Jenis","Periode","Nominal Rp","Keterangan"],[["Omzet",periodLabel,summary?.revenue??0,"Transaksi penjualan aktif"],["HPP",periodLabel,summary?.cogs??0,"Harga pokok penjualan"],["Laba kotor",periodLabel,summary?.gross_profit??0,"Omzet dikurangi HPP"],["Pengeluaran operasional",periodLabel,summary?.operating_expenses??0,"Total beban operasional"],["Laba usaha",periodLabel,summary?.operating_profit??0,"Laba kotor dikurangi pengeluaran"],...(Number(summary?.payment_credit??0)>0?[["Penjualan Kredit",periodLabel,summary?.payment_credit??0,"Belum diterima sebagai kas"]]:[]),...expenses.map(expense=>["Pengeluaran",expense.expense_date,expense.amount,categoryLabels[expense.category]+" - "+expense.description])])} className="min-h-11 rounded-xl border border-js-navy px-3 text-sm font-semibold text-js-navy">Ekspor CSV</button>
        <button type="button" aria-label="Muat ulang dashboard" aria-busy={loading} title="Muat ulang" onClick={() => void Promise.all([load(), loadStable()])} disabled={loading} className="grid min-h-11 min-w-11 place-items-center rounded-full border border-slate-200 bg-white text-[#102b5c] shadow-sm disabled:opacity-50"><RefreshCw size={17} className={loading ? "animate-spin motion-reduce:animate-none" : ""}/></button>
      </div>
    </div>
    <div className="flex items-center gap-1 overflow-x-auto whitespace-nowrap pb-1">
      {([["today","Hari Ini"],["7d","7 Hari"],["month","Bulan Ini"],["custom","Custom"]] as [RangePreset,string][]).map(([value,label]) => <button key={value} type="button" onClick={() => choosePreset(value)} aria-pressed={preset===value} className={"min-h-11 shrink-0 rounded-full border px-3 text-sm font-semibold " + (preset===value ? "border-[#102b5c] bg-[#102b5c] text-white" : "border-slate-200 bg-white text-slate-600")}>{label}</button>)}
    </div>
    {preset === "custom" && <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-slate-100/75 p-3">
      <label className="space-y-1 text-xs font-semibold text-slate-600">Dari<input type="date" value={from} max={to} onChange={event=>setFrom(event.target.value)} className="min-h-11 w-full rounded-lg border px-2 text-base text-slate-900 sm:text-sm"/></label>
      <label className="space-y-1 text-xs font-semibold text-slate-600">Sampai<input type="date" value={to} min={from} onChange={event=>setTo(event.target.value)} className="min-h-11 w-full rounded-lg border px-2 text-base text-slate-900 sm:text-sm"/></label>
    </div>}
    {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700"><p className="min-w-0 flex-1">{error}</p><button type="button" onClick={() => { void load(); void loadStable(); }} className="min-h-11 shrink-0 rounded-lg border border-rose-200 bg-white px-3 font-semibold text-rose-800">Coba Lagi</button></div>}

    <StatCard
      label={<span className="flex w-full items-center justify-between gap-2"><h2 className="text-sm font-semibold text-slate-700">Laba Usaha</h2><span className="flex shrink-0 items-center gap-1"><button type="button" aria-label="Penjelasan perhitungan laba usaha" aria-expanded={methodInfoOpen} onClick={event=>{event.stopPropagation();setMethodInfoOpen(value=>!value);}} className="grid min-h-11 min-w-11 place-items-center rounded-full border border-slate-200 text-slate-500"><Info size={14}/></button><button type="button" aria-label={hiddenMoney ? "Tampilkan nominal" : "Sembunyikan nominal"} onClick={event=>{event.stopPropagation();setHiddenMoney(value=>!value);}} className="grid min-h-11 min-w-11 place-items-center rounded-full border border-slate-200 text-slate-500">{hiddenMoney?<EyeOff size={17}/>:<Eye size={17}/>}</button></span></span>}
      value={displayMoney(summary?.operating_profit)}
      badge={margin != null ? <Badge tone="brand">Margin {margin.toLocaleString("id-ID", { maximumFractionDigits: 1 })}%</Badge> : undefined}
      hint={<div className="space-y-2">{methodInfoOpen && <p className="rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600">Laba usaha = omzet dikurangi HPP produk yang terjual dan beban operasional yang dicatat pada periode ini. Hasil ini mengikuti data transaksi dan harga modal yang tersimpan; biaya atau penyesuaian yang belum dicatat tidak termasuk.</p>}<div className="flex flex-wrap items-center gap-2">{summary != null && <Badge tone="neutral">{summary.transaction_count} transaksi</Badge>}<span className="hidden">{summary != null && <span className="text-xs text-white/80">{summary.transaction_count} transaksi</span>}</span>{summary?.transaction_count === 0 ? <span>Belum ada transaksi pada periode ini</span> : summary != null && (summary.transaction_count ?? 0) > 0 && summary.previous_revenue === 0 ? <span>Periode sebelumnya belum memiliki transaksi</span> : summary?.has_any_transactions === true && summary.previous_operating_profit != null && (summary.operating_profit !== 0 || summary.previous_operating_profit !== 0) && <Badge tone={(profitChange ?? 0) >= 0 ? "success" : "danger"}>{profitChangePercent == null ? "Periode pembanding tersedia" : `${profitChange! >= 0 ? "Naik" : "Turun"} ${Math.abs(profitChangePercent).toLocaleString("id-ID", { maximumFractionDigits: 1 })}% dari periode lalu`}</Badge>}</div><div className="border-t border-slate-100 pt-1">{[["Omzet",summary?.revenue],["Modal (HPP)",summary?.cogs],["Pengeluaran",summary?.operating_expenses]].map(([label,value])=><div key={String(label)} className="flex items-center justify-between gap-3 border-b border-slate-100 py-2 last:border-0"><span className="text-xs text-slate-500">{label}</span><strong className="text-right text-sm font-bold tabular-nums tracking-tight text-[#102b5c]">{displayMoney(value as number | null | undefined)}</strong></div>)}</div></div>}
      className="p-4 sm:p-5 [&>div]:min-w-0"
    />
    {(canShowReceivables||canShowPayables)&&<section className={"grid grid-cols-2 gap-2 sm:gap-3} aria-label="Kewajiban dan Piutang">
      {canShowReceivables&&<StatCard label="Total Piutang Pelanggan" value={money(obligations.receivable)} badge={<Badge tone={obligations.receivableOverdue ? "warning" : "success"}>{obligations.receivableOverdue} terlambat</Badge>} onClick={()=>onNavigate("AR")} className="p-3"/>}
      {canShowPayables&&<StatCard label="Total Utang ke Supplier" value={money(obligations.payable)} badge={<Badge tone={obligations.payableOverdue ? "warning" : "success"}>{obligations.payableOverdue} terlambat</Badge>} onClick={()=>onNavigate("AP")} className="p-3"/>}
    </section>}
    {((!profileGuideHidden && missingProfile.some(item=>!item.complete)) || Number(summary?.voided_today_count??0)>0 || Number(summary?.price_changes_today_count??0)>0 || outstandingDeposits.length>0 || showRenewal) && <section className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50/50 p-3 sm:p-4"><h2 className="text-sm font-bold text-slate-800">Perlu Tindakan</h2>    {!profileGuideHidden && missingProfile.some(item => !item.complete) && <section className="rounded-xl border border-[#102b5c]/20 bg-[#102b5c]/5/70 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><div className="min-w-0"><h2 className="text-sm font-bold text-[#102b5c]">Lengkapi Profil Usaha <span className="ml-1 text-xs font-semibold text-slate-600">{missingProfile.filter(item=>item.complete).length}/3</span></h2><p className="text-xs text-slate-600">Lengkapi kontak dan identitas untuk nota usaha.</p></div><div className="flex shrink-0 items-center gap-1.5"><button type="button" onClick={()=>onNavigate("TEAM")} className="min-h-11 rounded-lg bg-[#102b5c] px-3 text-xs font-bold text-white">Lengkapi</button><button type="button" onClick={()=>{setProfileGuideHidden(true);try{localStorage.setItem(profileGuideStorageKey,"1");}catch{/* Storage unavailable. */}}} className="min-h-11 rounded-lg px-2 text-xs font-semibold text-slate-600 hover:bg-white">Nanti saja</button></div></div><p className="mt-2 text-xs text-slate-600">{missingProfile.filter(item=>!item.complete).map(item=>item.label).join(" · ")} belum lengkap.</p></section>}
    {outstandingDeposits.length>0&&<a href="#sales-deposit-review" className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-amber-200 bg-white px-4 text-sm font-semibold text-amber-900"><span>{outstandingDeposits.length} setoran Sales menunggu pemeriksaan / perbaikan</span><span aria-hidden="true">↓</span></a>}
    {(Number(summary?.voided_today_count??0)>0||Number(summary?.price_changes_today_count??0)>0)&&<div className="grid gap-2 sm:grid-cols-2">
      {Number(summary?.voided_today_count??0)>0&&<button type="button" onClick={()=>onNavigate("AUDIT_VOIDED")} className="flex min-h-14 items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-left text-sm font-semibold text-amber-950 hover:bg-amber-100"><span>{summary!.voided_today_count} transaksi dibatalkan hari ini</span><span aria-hidden="true">›</span></button>}
      {Number(summary?.price_changes_today_count??0)>0&&<button type="button" onClick={()=>onNavigate("AUDIT")} className="flex min-h-14 items-center justify-between gap-3 rounded-xl border border-[#102b5c]/20 bg-[#102b5c]/5 px-4 py-3 text-left text-sm font-semibold text-[#0B1F44] hover:bg-[#102b5c]/10"><span>{summary!.price_changes_today_count} perubahan harga produk hari ini</span><span aria-hidden="true">›</span></button>}
    </div>}
    {showRenewal&&<section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4"><div><p className="font-bold text-amber-950">Status langganan: {labelSubscription(subscriptionStatus)}</p><p className="text-sm text-amber-900">{remainingDays==null?"Perpanjang masa aktif usaha Anda.":remainingDays<=0?"Masa aktif sudah berakhir.":"Sisa masa aktif "+remainingDays+" hari · Paket "+labelPlan(subscriptionPlan)}</p></div><button type="button" onClick={()=>onOpenSubscriptionPayment?onOpenSubscriptionPayment():openWhatsAppRenewal({businessName,ownerEmail,plan:labelPlan(subscriptionPlan),status:labelSubscription(subscriptionStatus),remainingDays,supportWhatsapp})} className="min-h-11 rounded-xl bg-[#102b5c] px-4 text-sm font-semibold text-white">Pilih Paket & Pembayaran</button></section>}</section>}



    {showQuickStart&&<section aria-labelledby="owner-quick-start-title" className="rounded-2xl border border-js-teal-ink/25 bg-white p-4 shadow-sm"><div><h2 id="owner-quick-start-title" className="text-sm font-bold text-[#102b5c]">Mulai di sini</h2><p className="mt-1 text-xs text-slate-600">Ikuti tiga langkah berikut agar usaha siap melayani penjualan.</p></div><div className="mt-3 grid gap-2 sm:grid-cols-3"><button type="button" onClick={()=>onNavigate("WH")} aria-current={quickStartProductsReady?"step":undefined} className={"min-h-16 rounded-xl border p-3 text-left "+(quickStartProductsReady?"border-emerald-200 bg-emerald-50/60":"border-slate-200")}><span className={"block text-xs font-semibold "+(quickStartProductsReady?"text-emerald-700":"text-slate-500")}>{quickStartProductsReady?"✓ Selesai":"1"}</span><b className="mt-1 block text-sm text-[#102b5c]">Tambah produk</b><span className="text-xs text-slate-500">Masukkan nama dan harga jual barang.</span></button><button type="button" onClick={()=>onNavigate("WH_INBOUND")} aria-current={quickStartStockReady?"step":undefined} className={"min-h-16 rounded-xl border p-3 text-left "+(quickStartStockReady?"border-emerald-200 bg-emerald-50/60":"border-slate-200")}><span className={"block text-xs font-semibold "+(quickStartStockReady?"text-emerald-700":"text-slate-500")}>{quickStartStockReady?"✓ Selesai":"2"}</span><b className="mt-1 block text-sm text-[#102b5c]">Isi stok</b><span className="text-xs text-slate-500">Catat stok awal di gudang atau toko.</span></button><button type="button" onClick={()=>onNavigate("POS")} aria-current={quickStartTransactionReady?"step":undefined} className={"min-h-16 rounded-xl border p-3 text-left "+(quickStartTransactionReady?"border-emerald-200 bg-emerald-50/60":"border-slate-200")}><span className={"block text-xs font-semibold "+(quickStartTransactionReady?"text-emerald-700":"text-slate-500")}>{quickStartTransactionReady?"✓ Selesai":"3"}</span><b className="mt-1 block text-sm text-[#102b5c]">Transaksi pertama</b><span className="text-xs text-slate-500">Mulai penjualan pertama melalui Kasir.</span></button></div></section>}

    <CashInAndDepositsSection summary={summary} payments={payments} displayMoney={displayMoney} showSalesFeatures={showSalesFeatures} outstandingDeposits={outstandingDeposits} pendingDeposits={pendingDeposits} correctionDeposits={correctionDeposits} reviewNotes={reviewNotes} setReviewNotes={setReviewNotes} reviewBusy={reviewBusy} reviewDeposit={reviewDeposit} />

    <SalesPerformanceSection showSalesFeatures={showSalesFeatures} salesPerformance={salesPerformance} displayMoney={displayMoney} periodLabel={periodLabel} />

    <div className="grid gap-3 lg:grid-cols-7">
      <TrendSevenDaysSection allTrendDaysEmpty={allTrendDaysEmpty} chartMax={chartMax} lastSevenDays={lastSevenDays} selectedTrendDay={selectedTrendDay} setSelectedTrendDay={setSelectedTrendDay} selectedTrend={selectedTrend} displayMoney={displayMoney} />
      <div className="flex flex-col gap-1 lg:col-span-3">
        {totalActiveProducts === 0 ? <button type="button" onClick={()=>onNavigate("WH")} className="flex min-h-36 w-full flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50 p-4 text-left shadow-sm hover:bg-slate-100"><span className="text-sm font-bold text-slate-800">Belum Ada Produk</span><span><span className="block text-2xl font-extrabold text-slate-800">0 produk</span><span className="text-xs text-slate-600">Tambahkan produk pertama melalui menu Stok.</span></span></button> : <button type="button" onClick={()=>onNavigate("WOPS_LOW_STOCK")} className={"flex min-h-36 w-full flex-col justify-between rounded-2xl border p-4 text-left shadow-sm " + (lowStockCount > 0 ? "border-amber-200 bg-amber-50 hover:bg-amber-100/70" : "border-emerald-200 bg-emerald-50/70 hover:bg-emerald-50")}>
          <span className="flex items-center justify-between gap-2"><span className={"text-sm font-bold " + (lowStockCount > 0 ? "text-amber-950" : "text-emerald-950")}>{lowStockCount > 0 ? "Perlu Perhatian" : "Stok Aman"}</span><span className={"rounded-full bg-white px-2.5 py-1 text-xs font-bold " + (lowStockCount > 0 ? "text-amber-900" : "text-emerald-800")}>{lowStockCount} produk</span></span>
          <span><span className={"block text-2xl font-extrabold tabular-nums " + (lowStockCount > 0 ? "text-amber-950" : "text-emerald-950")}>{lowStockCount}</span><span className={"text-xs " + (lowStockCount > 0 ? "text-amber-900" : "text-emerald-900")}>{lowStockCount > 0 ? "produk menipis · Buka Stok" : "Semua produk berada di atas batas minimal · Buka Stok"}</span></span>
        </button>}
        <p className="mt-1 text-xs text-slate-500">batas stok minimum (≤ 5 jika belum diatur)</p>
      </div>
    </div>

    <div className="grid gap-3 lg:grid-cols-2">
    <TopProductsSection summary={summary} totalActiveProducts={totalActiveProducts} maxProducts={maxProducts} displayMoney={displayMoney} onNavigate={onNavigate} />

    <RecentExpensesSection displayMoney={displayMoney} totalExpense={totalExpense} recentExpenses={recentExpenses} expenseOpen={expenseOpen} setExpenseOpen={setExpenseOpen} expenseEditingId={expenseEditingId} setExpenseEditingId={setExpenseEditingId} addExpense={addExpense} expenseDate={expenseDate} setExpenseDate={setExpenseDate} expenseCategory={expenseCategory} setExpenseCategory={setExpenseCategory} expenseAmount={expenseAmount} setExpenseAmount={setExpenseAmount} expenseDescription={expenseDescription} setExpenseDescription={setExpenseDescription} expensePayment={expensePayment} setExpensePayment={setExpensePayment} expenseBusy={expenseBusy} editExpense={editExpense} expenseDeleteTarget={expenseDeleteTarget} setExpenseDeleteTarget={setExpenseDeleteTarget} removeExpense={removeExpense} />

    </div>

    {summary?.cash_flow&&<Card className="space-y-3 p-4"><div><h2 className="font-bold text-slate-900">Arus Kas Operasional Sederhana</h2><p className="text-xs text-slate-500">Pergerakan kas masuk dan keluar pada periode terpilih.</p></div><div className="grid gap-3 sm:grid-cols-2"><div className="space-y-2"><div className="flex justify-between gap-2 text-sm"><span>Penjualan Lunas</span><b>{displayMoney(summary?.cash_flow?.sales_cash_in)}</b></div>{showSalesFeatures&&<div className="flex justify-between gap-2 text-sm"><span>Cicilan Piutang Masuk</span><b>{displayMoney(summary?.cash_flow?.receivable_payments_in)}</b></div>}</div><div className="space-y-2"><div className="flex justify-between gap-2 text-sm"><span>Beban Operasional</span><b>{displayMoney(summary?.cash_flow?.operating_expenses_out)}</b></div>{showSalesFeatures&&<div className="flex justify-between gap-2 text-sm"><span>Pembayaran Utang Supplier</span><b>{displayMoney(summary?.cash_flow?.payable_payments_out)}</b></div>}</div></div><div className="flex items-center justify-between border-t border-slate-200 pt-3"><span className="text-sm font-bold">Selisih Arus Kas</span><b className="text-lg font-bold tabular-nums tracking-tight text-[#102b5c]">{displayMoney(summary?.cash_flow?.net_cash_flow)}</b></div><p className="text-xs leading-5 text-slate-500">Belum termasuk pembelian stok tunai langsung (di luar Buku Utang), modal, pajak, dan penyusutan.</p></Card>}
    <div className="grid grid-cols-3 gap-2">
      <button type="button" onClick={()=>onNavigate("WOPS")} className="min-h-20 rounded-xl border border-slate-200 bg-white p-3 text-left hover:border-js-teal-ink"><span className="text-xs font-bold text-js-teal-ink">Stok</span><span className="mt-1 block text-sm font-bold text-slate-900">Semua Lokasi</span></button>
      <button type="button" onClick={()=>onNavigate("TX")} className="min-h-20 rounded-xl border border-slate-200 bg-white p-3 text-left hover:border-js-teal-ink"><span className="text-xs font-bold text-js-teal-ink">Laporan</span><span className="mt-1 block text-sm font-bold text-slate-900">Penjualan</span></button>
      <button type="button" onClick={()=>onNavigate("TEAM")} className="min-h-20 rounded-xl border border-slate-200 bg-white p-3 text-left hover:border-js-teal-ink"><span className="text-xs font-bold text-[#0D9488]">{subscriptionPlan==="STARTER"?"Kasir & Profil":showSalesFeatures?"Tim":"Profil & Logo"}</span><span className="mt-1 block text-sm font-bold text-slate-900">{subscriptionPlan==="STARTER"?"Kasir":showSalesFeatures?"Karyawan":"Identitas Usaha"}</span></button>
    </div>
  </section>;
}
