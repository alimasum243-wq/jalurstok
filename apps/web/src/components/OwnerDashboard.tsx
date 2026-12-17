import { useCallback, useEffect, useState, type FormEvent } from "react";
import { apiFetch } from "../lib/api";

type Summary = {
  revenue: number;
  cogs: number;
  gross_profit: number;
  operating_expenses: number;
  operating_profit: number;
  operating_expense_count: number;
  transaction_count: number;
  net_profit: number | null;
  net_profit_available: boolean;
};
type Expense = {
  id: string;
  expense_date: string;
  category: string;
  description: string;
  amount: number;
  payment_method: string;
};
type Deposit = {
  id: string;
  deposit_date: string;
  sales_total: number;
  cash_received: number;
  non_cash_received: number;
  deposit_amount: number;
  status: string;
  notes: string | null;
  review_note: string | null;
  sales_user?: { name: string };
  location?: { name: string };
};
const money = (value: number | null | undefined) => value == null ? "—" : "Rp" + Number(value).toLocaleString("id-ID");
const categoryLabels: Record<string, string> = {
  RENT: "Sewa tempat",
  SALARY: "Gaji",
  UTILITIES: "Listrik, air, internet",
  TRANSPORT: "Transportasi",
  PACKAGING: "Kemasan",
  MARKETING: "Promosi",
  MAINTENANCE: "Perawatan",
  OTHER: "Lainnya"
};
const paymentLabels: Record<string, string> = { CASH: "Tunai", TRANSFER: "Transfer", QRIS: "QRIS", OTHER: "Lainnya" };

export default function OwnerDashboard({ onNavigate }: { onNavigate: (tab: "WOPS" | "TX" | "TEAM") => void }) {
  const today = new Date();
  const localDate = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const [from, setFrom] = useState(localDate);
  const [to, setTo] = useState(localDate);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [deposits, setDeposits] = useState<Deposit[]>([]);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [expenseDate, setExpenseDate] = useState(localDate);
  const [expenseCategory, setExpenseCategory] = useState("OTHER");
  const [expenseDescription, setExpenseDescription] = useState("");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [expensePayment, setExpensePayment] = useState("CASH");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [expenseBusy, setExpenseBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const start = new Date(from + "T00:00:00+07:00").toISOString();
      const end = new Date(to + "T23:59:59.999+07:00").toISOString();
      const query = new URLSearchParams({ from, to });
      const [summaryResponse, expenseResponse, depositResponse] = await Promise.all([
        apiFetch<{ data: Summary; message?: string }>(`/api/operations/owner/summary?from=${encodeURIComponent(start)}&to=${encodeURIComponent(end)}`),
        apiFetch<{ data: Expense[]; message?: string }>(`/api/operations/owner/expenses?${query.toString()}`),
        apiFetch<{ data: Deposit[] }>("/api/operations/sales-deposits")
      ]);
      if (!summaryResponse.ok) throw new Error(summaryResponse.data.message || "Ringkasan keuangan gagal dimuat.");
      if (!expenseResponse.ok) throw new Error(expenseResponse.data.message || "Catatan pengeluaran gagal dimuat.");
      setSummary(summaryResponse.data.data);
      setExpenses(expenseResponse.data.data ?? []);
      if (depositResponse.ok) setDeposits(depositResponse.data.data ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat dasbor.");
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => { void load(); }, [load]);

  async function addExpense(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setExpenseBusy(true);
    setError("");
    try {
      const response = await apiFetch<{ data: Expense; message?: string }>("/api/operations/owner/expenses", {
        method: "POST",
        body: JSON.stringify({
          expense_date: expenseDate,
          category: expenseCategory,
          description: expenseDescription.trim(),
          amount: Number(expenseAmount),
          payment_method: expensePayment
        })
      });
      if (!response.ok) throw new Error(response.data.message || "Gagal menyimpan pengeluaran.");
      setExpenseDescription("");
      setExpenseAmount("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal menyimpan pengeluaran.");
    } finally {
      setExpenseBusy(false);
    }
  }

  async function reviewDeposit(id: string, status: "ACCEPTED" | "NEEDS_CORRECTION") {
    setReviewBusy(true);
    setError("");
    try {
      const response = await apiFetch<{ message?: string }>(`/api/operations/sales-deposits/${id}/review`, {
        method: "PATCH",
        body: JSON.stringify({ status, review_note: reviewNotes[id] || null })
      });
      if (!response.ok) throw new Error(response.data.message || "Gagal memeriksa setoran.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memeriksa setoran.");
    } finally {
      setReviewBusy(false);
    }
  }

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-blue-800">Ringkasan usaha</p>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">Dasbor Laba Rugi</h1>
          <p className="max-w-2xl text-sm leading-6 text-slate-600">Pantau hasil penjualan, biaya, dan aktivitas usaha dalam periode yang dipilih.</p>
        </div>
        <button onClick={() => void load()} disabled={loading} className="min-h-11 rounded-xl border bg-white px-4 py-2 text-sm font-semibold disabled:opacity-50">
          {loading ? "Memuat..." : "Muat ulang"}
        </button>
      </div>

      <div className="grid gap-3 rounded-2xl border bg-white p-4 shadow-sm sm:grid-cols-2">
        <label className="space-y-2 text-sm font-semibold text-slate-700">Dari tanggal
          <input type="date" value={from} max={to} onChange={event => setFrom(event.target.value)} className="block min-h-12 w-full rounded-xl border px-3 py-3 text-base text-slate-900" />
        </label>
        <label className="space-y-2 text-sm font-semibold text-slate-700">Sampai tanggal
          <input type="date" value={to} min={from} onChange={event => setTo(event.target.value)} className="block w-full rounded-lg border px-3 py-2 text-sm text-slate-900" />
        </label>
      </div>

      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <div className="grid gap-3 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,2fr)]">
        <article className="flex min-h-44 flex-col justify-between rounded-2xl border border-[#102b5c] bg-[#102b5c] p-5 text-white shadow-sm">
          <div><p className="text-sm font-semibold text-blue-100">Laba usaha setelah beban tercatat</p><p className="mt-3 break-words text-2xl font-bold tracking-tight sm:text-3xl">{money(summary?.operating_profit)}</p></div>
          <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2 border-t border-white/20 pt-3 text-xs text-blue-100"><span>{summary?.transaction_count ?? 0} transaksi</span><span>{summary?.operating_expense_count ?? 0} catatan beban</span></div>
        </article>
        <div className="grid gap-3 sm:grid-cols-2">
          <article className="min-w-0 rounded-2xl border bg-white p-4 shadow-sm"><p className="text-sm text-slate-600">Omzet penjualan</p><p className="mt-2 break-words text-lg font-bold text-slate-950 sm:text-xl">{money(summary?.revenue)}</p></article>
          <article className="min-w-0 rounded-2xl border bg-white p-4 shadow-sm"><p className="text-sm text-slate-600">Harga Pokok Penjualan</p><p className="mt-2 break-words text-lg font-bold text-slate-950 sm:text-xl">{money(summary?.cogs)}</p></article>
          <article className="min-w-0 rounded-2xl border bg-white p-4 shadow-sm"><p className="text-sm text-slate-600">Laba kotor</p><p className="mt-2 break-words text-lg font-bold text-emerald-700 sm:text-xl">{money(summary?.gross_profit)}</p></article>
          <article className="min-w-0 rounded-2xl border bg-white p-4 shadow-sm"><p className="text-sm text-slate-600">Beban operasional tercatat</p><p className="mt-2 break-words text-lg font-bold text-slate-950 sm:text-xl">{money(summary?.operating_expenses)}</p><p className="mt-1 text-xs text-slate-500">{summary?.operating_expense_count ?? 0} catatan</p></article>
        </div>
      </div>

      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
        <h2 className="font-semibold text-amber-950">Catatan akurasi laporan</h2>
        <p className="mt-1 text-sm text-amber-900">Laba usaha dihitung dari omzet dikurangi HPP dan beban operasional yang dicatat. Ini belum merupakan laba bersih akuntansi karena pendapatan lain, bunga, pajak, penyusutan, dan penyesuaian jurnal belum dicatat.</p>
      </div>

      <section className="rounded-xl border bg-white p-4">
        <div className="mb-3"><h2 className="font-bold">Catat pengeluaran usaha</h2><p className="text-xs text-slate-500">Catatan hanya memengaruhi laporan pada tanggal pengeluaran.</p></div>
        <form onSubmit={addExpense} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <label className="space-y-1 text-xs font-semibold text-slate-600">Tanggal
            <input required type="date" value={expenseDate} onChange={event => setExpenseDate(event.target.value)} className="block w-full rounded-lg border px-3 py-2 text-sm text-slate-900" />
          </label>
          <label className="space-y-1 text-xs font-semibold text-slate-600">Kategori
            <select value={expenseCategory} onChange={event => setExpenseCategory(event.target.value)} className="block w-full rounded-lg border px-3 py-2 text-sm text-slate-900">
              {Object.entries(categoryLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-xs font-semibold text-slate-600">Nominal (Rp)
            <input required type="number" min="0.01" max="1000000000000" step="0.01" inputMode="decimal" value={expenseAmount} onChange={event => setExpenseAmount(event.target.value)} placeholder="Contoh: 250000" className="block w-full rounded-lg border px-3 py-2 text-sm text-slate-900" />
          </label>
          <label className="space-y-1 text-xs font-semibold text-slate-600">Keterangan
            <input required minLength={1} maxLength={160} value={expenseDescription} onChange={event => setExpenseDescription(event.target.value)} placeholder="Contoh: Bayar listrik toko" className="block w-full rounded-lg border px-3 py-2 text-sm text-slate-900" />
          </label>
          <label className="space-y-1 text-xs font-semibold text-slate-600">Pembayaran
            <select value={expensePayment} onChange={event => setExpensePayment(event.target.value)} className="block w-full rounded-lg border px-3 py-2 text-sm text-slate-900">
              <option value="CASH">Tunai</option><option value="TRANSFER">Transfer</option><option value="QRIS">QRIS</option><option value="OTHER">Lainnya</option>
            </select>
          </label>
          <div className="flex items-end"><button disabled={expenseBusy} className="w-full rounded-lg bg-[#102b5c] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{expenseBusy ? "Menyimpan..." : "Simpan Pengeluaran"}</button></div>
        </form>
      </section>

      <section className="rounded-xl border bg-white p-4">
        <h2 className="mb-3 font-bold">Pengeluaran periode ini</h2>
        <div className="space-y-2">
          {expenses.map(expense => (
            <article key={expense.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
              <div className="min-w-0"><p className="font-semibold text-slate-900">{expense.description}</p><p className="text-xs text-slate-500">{expense.expense_date} · {categoryLabels[expense.category] ?? "Lainnya"} · {paymentLabels[expense.payment_method] ?? expense.payment_method}</p></div>
              <strong className="shrink-0 text-slate-900">{money(expense.amount)}</strong>
            </article>
          ))}
          {expenses.length === 0 && <p className="text-sm text-slate-500">Belum ada pengeluaran pada periode ini.</p>}
        </div>
      </section>

      <section className="rounded-xl border bg-white p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div><h2 className="font-bold">Setoran Sales</h2><p className="text-xs text-slate-500">Verifikasi setoran yang dikirim tim Sales.</p></div>
          <span className="rounded-full bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-800">{deposits.filter(deposit => deposit.status === "PENDING").length} menunggu</span>
        </div>
        <div className="space-y-2">
          {deposits.filter(deposit => deposit.status === "PENDING" || deposit.status === "NEEDS_CORRECTION").map(deposit => (
            <article key={deposit.id} className="rounded-lg border p-3">
              <div className="flex flex-wrap justify-between gap-2"><b>{deposit.sales_user?.name ?? "Sales"} · {deposit.location?.name ?? "Lokasi"}</b><span className="text-xs">{deposit.deposit_date}</span></div>
              <p className="mt-1 text-sm">Omzet {money(deposit.sales_total)} · Tunai {money(deposit.cash_received)} · Non-tunai {money(deposit.non_cash_received)}</p>
              <p className="text-sm">Setoran diajukan: <b>{money(deposit.deposit_amount)}</b></p>
              {deposit.notes && <p className="text-xs text-slate-500">{deposit.notes}</p>}
              <label className="mt-2 block text-xs font-medium">Catatan pemeriksaan
                <textarea value={reviewNotes[deposit.id] ?? ""} onChange={event => setReviewNotes(current => ({ ...current, [deposit.id]: event.target.value }))} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm" />
              </label>
              <div className="mt-2 flex flex-wrap gap-2">
                <button disabled={reviewBusy} onClick={() => void reviewDeposit(deposit.id, "ACCEPTED")} className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">Terima Setoran</button>
                <button disabled={reviewBusy} onClick={() => void reviewDeposit(deposit.id, "NEEDS_CORRECTION")} className="rounded-lg border border-amber-300 px-3 py-2 text-xs font-semibold text-amber-800 disabled:opacity-50">Minta Perbaikan</button>
              </div>
            </article>
          ))}
          {!deposits.some(deposit => deposit.status === "PENDING" || deposit.status === "NEEDS_CORRECTION") && <p className="text-sm text-slate-500">Tidak ada setoran yang menunggu pemeriksaan.</p>}
        </div>
      </section>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <button onClick={() => onNavigate("WOPS")} className="rounded-xl border bg-white p-4 text-left hover:border-blue-300"><span className="text-sm font-semibold text-blue-800">01 · Semua Stok</span><h2 className="mt-1 text-lg font-bold">Gudang + Toko + Sales</h2><p className="mt-1 text-sm text-slate-600">Lihat total dan rincian stok setiap lokasi.</p></button>
        <button onClick={() => onNavigate("TX")} className="rounded-xl border bg-white p-4 text-left hover:border-blue-300"><span className="text-sm font-semibold text-blue-800">02 · Laporan Penjualan</span><h2 className="mt-1 text-lg font-bold">Riwayat dan omzet</h2><p className="mt-1 text-sm text-slate-600">Telusuri transaksi dan metode pembayaran.</p></button>
        <button onClick={() => onNavigate("TEAM")} className="rounded-xl border bg-white p-4 text-left hover:border-blue-300"><span className="text-sm font-semibold text-blue-800">03 · Kelola User</span><h2 className="mt-1 text-lg font-bold">Tim dan lokasi</h2><p className="mt-1 text-sm text-slate-600">Atur peran, akun, dan lokasi penugasan.</p></button>
      </div>
    </section>
  );
}

