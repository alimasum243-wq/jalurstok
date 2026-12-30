import { useEffect, useMemo, useState } from "react";
import { Check, Copy, CreditCard, QrCode, Wallet } from "lucide-react";
import { apiFetch } from "../lib/api";
import { buildWhatsAppContactUrl } from "../lib/whatsapp";
import { Button, Modal } from "./ui";
import QrisCodeSvg from "./QrisCodeSvg";
import { encodeQrCode } from "../lib/qr-encode";

type PlanId = "STARTER" | "SALES_PRO" | "WHOLESALE";
type BillingCycle = "MONTHLY" | "YEARLY";
type PaymentAccount = {
  id: string;
  type: "BANK" | "EWALLET";
  provider: string;
  account_number: string;
  account_name: string;
  active: boolean;
};
type PublicPlan = { id: PlanId; name: string; price_monthly: number; price_yearly: number };
type PublicMeta = {
  support_whatsapp?: string | null;
  payment_accounts?: PaymentAccount[];
  payment_qris_payload?: string | null;
  payment_note?: string | null;
};
type ApiResponse<T> = { success: boolean; data: T; message?: string };
type Props = {
  open: boolean;
  onClose: () => void;
  businessName: string;
  ownerEmail: string;
  initialPlan?: PlanId;
};

const money = (amount: number) => "Rp" + Number(amount || 0).toLocaleString("id-ID");

export default function SubscriptionPaymentModal({
  open,
  onClose,
  businessName,
  ownerEmail,
  initialPlan = "STARTER"
}: Props) {
  const [plans, setPlans] = useState<PublicPlan[]>([]);
  const [meta, setMeta] = useState<PublicMeta>({});
  const [planId, setPlanId] = useState<PlanId>(initialPlan);
  const [cycle, setCycle] = useState<BillingCycle>("MONTHLY");
  const [tab, setTab] = useState<"BANK" | "EWALLET" | "QRIS">("BANK");
  const [selectedAccountId, setSelectedAccountId] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [copiedId, setCopiedId] = useState("");
  const [copyError, setCopyError] = useState("");

  useEffect(() => {
    if (!open) return;
    let active = true;
    setPlanId(initialPlan);
    setError("");
    setLoading(true);
    void Promise.all([
      apiFetch<ApiResponse<PublicPlan[]>>("/api/public/plans"),
      apiFetch<ApiResponse<PublicMeta>>("/api/public/platform-meta")
    ]).then(([plansResponse, metaResponse]) => {
      if (!active) return;
      if (!plansResponse.ok) throw new Error(plansResponse.data.message || "Harga paket belum dapat dimuat.");
      if (!metaResponse.ok) throw new Error(metaResponse.data.message || "Metode pembayaran belum dapat dimuat.");
      const availablePlans = Array.isArray(plansResponse.data.data) ? plansResponse.data.data : [];
      setPlans(availablePlans);
      setMeta(metaResponse.data.data ?? {});
      setPlanId(current => availablePlans.some(plan => plan.id === current) ? current : availablePlans[0]?.id ?? initialPlan);
      const activeAccounts = (metaResponse.data.data?.payment_accounts ?? []).filter(account => account.active !== false);
      setSelectedAccountId(activeAccounts[0]?.id ?? "");
    }).catch(cause => {
      if (active) setError(cause instanceof Error ? cause.message : "Informasi pembayaran gagal dimuat.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [open, initialPlan]);

  const selectedPlan = plans.find(plan => plan.id === planId);
  const amount = selectedPlan ? Number(cycle === "MONTHLY" ? selectedPlan.price_monthly : selectedPlan.price_yearly) : 0;
  const accounts = useMemo(
    () => (meta.payment_accounts ?? []).filter(account => account.active !== false && account.type === tab),
    [meta.payment_accounts, tab]
  );
  const selectedAccount = accounts.find(account => account.id === selectedAccountId) ?? accounts[0] ?? null;
  const qrisPayload = meta.payment_qris_payload?.trim() ?? "";
  let qrisRenderable = false;
  if (qrisPayload.startsWith("000201") && qrisPayload.length <= 1000) {
    try { encodeQrCode(qrisPayload); qrisRenderable = true; } catch { qrisRenderable = false; }
  }
  const activeAccounts = (meta.payment_accounts ?? []).filter(account => account.active !== false);
  const hasBankAccount = activeAccounts.some(account => account.type === "BANK");
  const hasEwalletAccount = activeAccounts.some(account => account.type === "EWALLET");
  const hasPaymentInstruction = activeAccounts.length > 0 || qrisRenderable;

  useEffect(() => {
    if (tab === "QRIS" && !qrisRenderable) {
      setTab(hasBankAccount ? "BANK" : hasEwalletAccount ? "EWALLET" : "BANK");
    }
  }, [tab, qrisRenderable, hasBankAccount, hasEwalletAccount]);

  async function copyAccount(account: PaymentAccount) {
    setCopyError("");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(account.account_number);
      setCopiedId(account.id);
    } catch {
      setCopyError("Clipboard tidak tersedia. Silakan salin nomor secara manual.");
    }
  }

  function confirmPayment() {
    const paymentMethod = tab === "QRIS" && qrisRenderable
      ? "QRIS"
      : selectedAccount && tab !== "QRIS"
        ? (tab === "BANK" ? "Transfer Bank " : "E-Wallet ") + selectedAccount.provider + " (" + selectedAccount.account_number + ")"
        : "Belum ditentukan — mohon arahan admin";
    const message = [
      "Halo JalurStok, saya ingin konfirmasi pembayaran langganan.",
      "Nama usaha: " + (businessName.trim() || "-"),
      "Email pemilik: " + (ownerEmail.trim() || "-"),
      "Paket: " + (selectedPlan?.name ?? planId) + " (" + planId + ")",
      "Siklus: " + (cycle === "YEARLY" ? "Tahunan" : "Bulanan"),
      "Nominal: " + money(amount),
      "Metode pembayaran: " + paymentMethod,
      "",
      "Mohon verifikasi pembayaran dan aktifkan/perpanjang langganan saya."
    ].join("\n");
    const url = buildWhatsAppContactUrl(meta.support_whatsapp ?? "6285777792792", message);
    const fallbackUrl = url ?? buildWhatsAppContactUrl("6285777792792", message);
    if (fallbackUrl) window.open(fallbackUrl, "_blank", "noopener,noreferrer");
  }

  return <Modal open={open} onClose={onClose} title="Pembayaran Langganan" className="max-w-xl">
    <div className="space-y-4">
      <p className="text-sm leading-6 text-slate-600">Pilih paket dan siklus pembayaran. Pembayaran dilakukan manual; konfirmasi dan aktivasi dibantu melalui WhatsApp.</p>
      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm font-semibold text-slate-600">Paket
          <select className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900 sm:text-sm" value={planId} onChange={event => setPlanId(event.target.value as PlanId)} disabled={loading}>
            {plans.map(plan => <option key={plan.id} value={plan.id}>{plan.name}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-sm font-semibold text-slate-600">Siklus
          <select className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900 sm:text-sm" value={cycle} onChange={event => setCycle(event.target.value as BillingCycle)}>
            <option value="MONTHLY">Bulanan</option>
            <option value="YEARLY">Tahunan</option>
          </select>
        </label>
      </div>
      <div className="rounded-xl bg-js-navy p-4 text-white">
        <p className="text-xs font-medium text-blue-100">Total pembayaran {cycle === "YEARLY" ? "tahunan" : "bulanan"}</p>
        <p className="mt-1 text-2xl font-extrabold tabular-nums">{selectedPlan ? money(amount) : loading ? "Memuat harga..." : "Harga belum tersedia"}</p>
        <p className="mt-1 text-xs text-blue-100">{selectedPlan?.name ?? "Paket belum dipilih"}</p>
      </div>

      <section className="space-y-3">
        <h3 className="font-bold text-slate-900">Pilih metode pembayaran</h3>
        <div className={"grid gap-2 " + (qrisRenderable ? "grid-cols-3" : "grid-cols-2")} role="tablist" aria-label="Metode pembayaran">
          <button type="button" role="tab" aria-selected={tab === "BANK"} onClick={() => setTab("BANK")} className={"flex min-h-11 items-center justify-center gap-1 rounded-xl border px-2 text-xs font-semibold " + (tab === "BANK" ? "border-js-navy bg-blue-50 text-js-navy" : "border-slate-200 text-slate-600")}><CreditCard size={15}/> Bank</button>
          <button type="button" role="tab" aria-selected={tab === "EWALLET"} onClick={() => setTab("EWALLET")} className={"flex min-h-11 items-center justify-center gap-1 rounded-xl border px-2 text-xs font-semibold " + (tab === "EWALLET" ? "border-js-navy bg-blue-50 text-js-navy" : "border-slate-200 text-slate-600")}><Wallet size={15}/> E-Wallet</button>
          {qrisRenderable && <button type="button" role="tab" aria-selected={tab === "QRIS"} onClick={() => setTab("QRIS")} className={"flex min-h-11 items-center justify-center gap-1 rounded-xl border px-2 text-xs font-semibold " + (tab === "QRIS" ? "border-js-navy bg-blue-50 text-js-navy" : "border-slate-200 text-slate-600")}><QrCode size={15}/> QRIS</button>}
        </div>

        {tab !== "QRIS" && accounts.length > 0 && <div className="space-y-2">
          {accounts.map(account => <article key={account.id} className={"rounded-xl border p-3 " + (selectedAccountId === account.id ? "border-js-teal-ink bg-slate-50" : "border-slate-200 bg-white")}>
            <div className="flex items-start gap-2">
              <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2">
                <input type="radio" name="subscription-payment-account" checked={selectedAccount?.id === account.id} onChange={() => setSelectedAccountId(account.id)} className="mt-1 accent-js-teal-ink"/>
                <span className="min-w-0 flex-1">
                  <b className="block text-sm text-slate-900">{account.provider}</b>
                  <span className="mt-1 block break-all text-sm font-semibold tabular-nums text-slate-700">{account.account_number}</span>
                  <span className="block text-xs text-slate-500">Atas nama {account.account_name}</span>
                </span>
              </label>
              <button type="button" onClick={() => void copyAccount(account)} className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700"><Copy size={13}/>{copiedId === account.id ? "Tersalin" : "Salin Nomor"}</button>
            </div>
            {copiedId === account.id && <p role="status" className="mt-2 flex items-center gap-1 text-xs font-semibold text-emerald-700"><Check size={13}/> Nomor berhasil disalin.</p>}
          </article>)}
        </div>}
        {tab === "QRIS" && qrisRenderable ? <div className="flex flex-col items-center gap-2 rounded-xl border border-slate-200 bg-white p-3">
          <QrisCodeSvg payload={qrisPayload} label="Kode QRIS pembayaran langganan" className="h-52 w-52"/>
          <p className="text-xs text-slate-600">Pindai QRIS menggunakan aplikasi pembayaran Anda.</p>
        </div> : tab === "QRIS" ? null : accounts.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 text-sm text-slate-600">Belum ada rekening atau E-Wallet aktif untuk metode ini. Silakan konfirmasi melalui WhatsApp.</p> : null}
      </section>

      {meta.payment_note?.trim() && <p className="rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-900">{meta.payment_note}</p>}
      {copyError && <p role="alert" className="text-xs text-rose-700">{copyError}</p>}
      {!hasPaymentInstruction && <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">Admin belum mengatur rekening, E-Wallet, atau QRIS. Hubungi dukungan melalui WhatsApp untuk meminta instruksi pembayaran.</p>}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="secondary" onClick={onClose}>Tutup</Button>
        <Button type="button" variant="accent" onClick={confirmPayment} disabled={loading || !selectedPlan}>Konfirmasi Sudah Bayar via WhatsApp</Button>
      </div>
      <p className="text-center text-xs leading-5 text-slate-500">Pembayaran diverifikasi manual oleh admin. Jangan membagikan PIN atau OTP kepada siapa pun.</p>
    </div>
  </Modal>;
}
