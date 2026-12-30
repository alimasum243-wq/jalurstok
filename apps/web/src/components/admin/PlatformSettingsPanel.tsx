import { useEffect, useState, type FormEvent } from "react";
import { apiFetch } from "../../lib/api";
import QrisCodeSvg from "../QrisCodeSvg";
import { encodeQrCode } from "../../lib/qr-encode";

type PaymentAccount = {
  id: string;
  type: "BANK" | "EWALLET";
  provider: string;
  account_number: string;
  account_name: string;
  active: boolean;
};
type Settings = {
  brand_name: string;
  support_whatsapp: string | null;
  default_trial_days: number;
  maintenance_notice: string | null;
  allow_public_signup: boolean;
  payment_accounts: PaymentAccount[];
  payment_qris_payload: string | null;
  payment_note: string | null;
};
type R<T> = { success: boolean; data: T; message?: string };
const field = "min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900";
const emptySettings: Settings = {
  brand_name: "JalurStok",
  support_whatsapp: "6285777792792",
  default_trial_days: 14,
  maintenance_notice: "",
  allow_public_signup: true,
  payment_accounts: [],
  payment_qris_payload: "",
  payment_note: ""
};
function createAccount(): PaymentAccount {
  return {
    id: typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : "payment-" + Date.now().toString(36),
    type: "BANK",
    provider: "",
    account_number: "",
    account_name: "",
    active: true
  };
}
export default function PlatformSettingsPanel() {
  const [value, setValue] = useState<Settings>(emptySettings);
  const [initialValue, setInitialValue] = useState<Settings>(emptySettings);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let live = true;
    void apiFetch<R<Settings | null>>("/api/superadmin/settings").then(response => {
      if (!live) return;
      if (!response.ok) throw new Error(response.data.message || "Gagal memuat pengaturan.");
      if (response.data.data) {
        setValue({
          ...emptySettings,
          ...response.data.data,
          support_whatsapp: response.data.data.support_whatsapp ?? "",
          maintenance_notice: response.data.data.maintenance_notice ?? "",
          payment_accounts: Array.isArray(response.data.data.payment_accounts) ? response.data.data.payment_accounts : [],
          payment_qris_payload: response.data.data.payment_qris_payload ?? "",
          payment_note: response.data.data.payment_note ?? ""
        });
        setInitialValue({ ...emptySettings, ...response.data.data, support_whatsapp: response.data.data.support_whatsapp ?? "", maintenance_notice: response.data.data.maintenance_notice ?? "", payment_accounts: Array.isArray(response.data.data.payment_accounts) ? response.data.data.payment_accounts : [], payment_qris_payload: response.data.data.payment_qris_payload ?? "", payment_note: response.data.data.payment_note ?? "" });
      }
    }).catch(cause => {
      if (live) setError(cause instanceof Error ? cause.message : "Gagal memuat pengaturan.");
    }).finally(() => {
      if (live) setBusy(false);
    });
    return () => { live = false; };
  }, []);

  function updateAccount(id: string, patch: Partial<PaymentAccount>) {
    setValue(current => ({
      ...current,
      payment_accounts: current.payment_accounts.map(account => account.id === id ? { ...account, ...patch } : account)
    }));
  }

  async function save() {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await apiFetch<R<Settings>>("/api/superadmin/settings", {
        method: "PATCH",
        body: JSON.stringify({
          brand_name: value.brand_name.trim(),
          support_whatsapp: value.support_whatsapp?.trim() || null,
          default_trial_days: Number(value.default_trial_days),
          maintenance_notice: value.maintenance_notice?.trim() || null,
          allow_public_signup: value.allow_public_signup,
          payment_accounts: value.payment_accounts.map(account => ({
            id: account.id,
            type: account.type,
            provider: account.provider.trim(),
            account_number: account.account_number.trim(),
            account_name: account.account_name.trim(),
            active: account.active
          })),
          payment_qris_payload: value.payment_qris_payload?.trim() || null,
          payment_note: value.payment_note?.trim() || null
        })
      });
      if (!response.ok) throw new Error(response.data.message || "Gagal menyimpan pengaturan.");
      setValue({
        ...emptySettings,
        ...response.data.data,
        support_whatsapp: response.data.data.support_whatsapp ?? "",
        maintenance_notice: response.data.data.maintenance_notice ?? "",
        payment_accounts: response.data.data.payment_accounts ?? [],
        payment_qris_payload: response.data.data.payment_qris_payload ?? "",
        payment_note: response.data.data.payment_note ?? ""
      });
      setInitialValue({ ...emptySettings, ...response.data.data, support_whatsapp: response.data.data.support_whatsapp ?? "", maintenance_notice: response.data.data.maintenance_notice ?? "", payment_accounts: response.data.data.payment_accounts ?? [], payment_qris_payload: response.data.data.payment_qris_payload ?? "", payment_note: response.data.data.payment_note ?? "" });
      setConfirmOpen(false);
      setNotice("Pengaturan platform berhasil disimpan.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Gagal menyimpan pengaturan.");
    } finally {
      setSaving(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const paymentChanged = JSON.stringify(value.payment_accounts) !== JSON.stringify(initialValue.payment_accounts) || (value.payment_qris_payload ?? "") !== (initialValue.payment_qris_payload ?? "");
    const signupChanged = value.allow_public_signup !== initialValue.allow_public_signup;
    if (paymentChanged || signupChanged) { setConfirmOpen(true); return; }
    void save();
  }

  const qrisPayload = value.payment_qris_payload?.trim() ?? "";
  const validQris = qrisPayload.startsWith("000201") && qrisPayload.length <= 1000;
  let qrisRenderable = false;
  if (validQris) {
    try { encodeQrCode(qrisPayload); qrisRenderable = true; } catch { qrisRenderable = false; }
  }

  return <section className="space-y-4">
    <header>
      <p className="text-xs font-bold uppercase tracking-wide text-js-teal-ink">Konfigurasi global</p>
      <h2 className="text-xl font-bold text-js-navy">Platform Settings</h2>
      <p className="text-sm text-slate-600">Pengaturan brand, trial, bantuan, dan pendaftaran publik.</p>
    </header>
    {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    {notice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-700">{notice}</p>}
    <form onSubmit={submit} className="space-y-5 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[var(--shadow-js-card)] sm:p-6">
      <section className="space-y-3">
        <h3 className="font-bold text-js-navy">Identitas Platform</h3>
        <label className="block space-y-1 text-xs font-semibold text-slate-600">Nama brand
          <input required maxLength={100} className={field} value={value.brand_name} onChange={event => setValue({ ...value, brand_name: event.target.value })}/>
        </label>
        <label className="block space-y-1 text-xs font-semibold text-slate-600">WhatsApp dukungan
          <input maxLength={30} className={field} value={value.support_whatsapp ?? ""} onChange={event => setValue({ ...value, support_whatsapp: event.target.value })} placeholder="62812..."/>
        </label>
        </section>

      <section className="space-y-3 border-t border-slate-100 pt-5">
        <h3 className="font-bold text-js-navy">Pendaftaran & Trial</h3>
        <label className="block w-full max-w-xs space-y-1 text-xs font-semibold text-slate-600">Masa trial default (hari)
          <input required type="number" min={1} max={90} className={field} value={value.default_trial_days} onChange={event => setValue({ ...value, default_trial_days: Number(event.target.value) })}/>
        </label>
        <label className="block space-y-1 text-xs font-semibold text-slate-600">Pemberitahuan pemeliharaan
          <textarea rows={4} maxLength={2000} className={field + " py-2"} value={value.maintenance_notice ?? ""} onChange={event => setValue({ ...value, maintenance_notice: event.target.value })} placeholder="Kosongkan jika tidak ada pemberitahuan."/>
        </label>
        <label className="flex min-h-12 items-center justify-between gap-3 rounded-xl bg-slate-50 px-3 text-sm font-semibold text-slate-700">
          <span>Izinkan pendaftaran publik</span>
          <input type="checkbox" checked={value.allow_public_signup} onChange={event => setValue({ ...value, allow_public_signup: event.target.checked })} className="h-5 w-5 accent-js-teal-ink"/>
        </label>
      </section>

      <section className="space-y-3 border-t border-slate-100 pt-5">
        <div>
          <h3 className="font-bold text-js-navy">Pembayaran</h3>
          <p className="text-sm text-slate-600">Metode pembayaran langganan usaha.</p>
          <h3 className="mt-2 font-bold text-js-navy">Metode Pembayaran Langganan</h3>
          <p className="mt-1 text-xs leading-5 text-slate-500">Instruksi pembayaran manual untuk Owner. Tidak menggunakan payment gateway atau layanan berbayar.</p>
        </div>
        <div className="space-y-3">
          {value.payment_accounts.map((account, index) => <article key={account.id} className="space-y-3 rounded-xl border border-slate-200 p-3">
            <div className="flex items-center justify-between gap-2">
              <b className="text-sm text-slate-800">Rekening / E-Wallet {index + 1}</b>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                  <input type="checkbox" checked={account.active} onChange={event => updateAccount(account.id, { active: event.target.checked })} className="h-4 w-4 accent-js-teal-ink"/> Aktif
                </label>
                <button type="button" onClick={() => setValue(current => ({ ...current, payment_accounts: current.payment_accounts.filter(item => item.id !== account.id) }))} className="min-h-9 rounded-lg border border-rose-200 px-3 text-xs font-semibold text-rose-700">Hapus</button>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs font-semibold text-slate-600">Jenis
                <select className={field} value={account.type} onChange={event => updateAccount(account.id, { type: event.target.value as PaymentAccount["type"] })}>
                  <option value="BANK">Bank Transfer</option>
                  <option value="EWALLET">E-Wallet</option>
                </select>
              </label>
              <label className="space-y-1 text-xs font-semibold text-slate-600">Provider
                <input required minLength={1} maxLength={50} className={field} value={account.provider} onChange={event => updateAccount(account.id, { provider: event.target.value })} placeholder={account.type === "BANK" ? "BCA / BRI / Mandiri" : "DANA / GoPay / OVO / ShopeePay"}/>
              </label>
              <label className="space-y-1 text-xs font-semibold text-slate-600">Nomor rekening / HP
                <input required minLength={3} maxLength={50} className={field} value={account.account_number} onChange={event => updateAccount(account.id, { account_number: event.target.value })} placeholder="Nomor tujuan pembayaran"/>
              </label>
              <label className="space-y-1 text-xs font-semibold text-slate-600">Atas nama
                <input required minLength={1} maxLength={100} className={field} value={account.account_name} onChange={event => updateAccount(account.id, { account_name: event.target.value })} placeholder="Nama pemilik rekening"/>
              </label>
            </div>
          </article>)}
          {value.payment_accounts.length < 10 && <button type="button" onClick={() => setValue(current => ({ ...current, payment_accounts: [...current.payment_accounts, createAccount()] }))} className="min-h-11 rounded-xl border border-dashed border-[#0D9488] px-4 text-sm font-semibold text-js-teal-ink">+ Tambah Rekening / E-Wallet</button>}
          <p className="text-xs text-slate-500">{value.payment_accounts.length} / 10 metode rekening atau E-Wallet.</p>
        </div>

        <label className="block space-y-1 text-xs font-semibold text-slate-600">Payload QRIS statis (opsional)
          <textarea rows={4} maxLength={1000} className={field + " py-2 font-mono text-xs"} value={value.payment_qris_payload ?? ""} onChange={event => setValue({ ...value, payment_qris_payload: event.target.value })} placeholder="000201..."/>
          <span className="block text-xs font-normal text-slate-500">Payload harus diawali 000201 dan maksimal 1.000 karakter.</span>
        </label>
        {qrisPayload && (qrisRenderable ? <div className="flex flex-col items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <QrisCodeSvg payload={qrisPayload} label="Pratinjau QRIS pembayaran langganan" className="h-48 w-48"/>
          <span className="text-xs font-semibold text-emerald-700">Pratinjau QRIS siap</span>
        </div> : <p role="alert" className="text-xs text-rose-700">Payload QRIS belum valid atau tidak dapat diproses. Periksa awalan 000201, panjang maksimal 1.000 karakter, dan format payload.</p>)}
        <label className="block space-y-1 text-xs font-semibold text-slate-600">Catatan pembayaran (opsional)
          <textarea rows={3} maxLength={500} className={field + " py-2"} value={value.payment_note ?? ""} onChange={event => setValue({ ...value, payment_note: event.target.value })} placeholder="Contoh: Cantumkan nama usaha pada berita transfer."/>
        </label>
      </section>
      <button disabled={busy || saving || value.default_trial_days < 1 || value.default_trial_days > 90 || value.payment_accounts.length > 10 || value.payment_accounts.some(account => !account.provider.trim() || account.provider.trim().length > 50 || account.account_number.trim().length < 3 || account.account_number.trim().length > 50 || !account.account_name.trim() || account.account_name.trim().length > 100) || Boolean(qrisPayload && !qrisRenderable)} className="min-h-11 w-full rounded-xl bg-js-navy px-4 text-sm font-bold text-white disabled:opacity-50">
        {busy ? "Memuat..." : saving ? "Menyimpan..." : "Simpan pengaturan"}
      </button>
    </form>
    {confirmOpen && <div className="fixed inset-0 z-[80] grid place-items-center bg-slate-950/50 p-3"><section role="alertdialog" aria-modal="true" aria-labelledby="settings-confirm-title" className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl"><h3 id="settings-confirm-title" className="text-lg font-bold text-js-navy">Konfirmasi perubahan pengaturan</h3><p className="mt-2 text-sm leading-6 text-slate-600">{value.allow_public_signup !== initialValue.allow_public_signup ? "Status pendaftaran publik akan berubah. " : ""}{JSON.stringify(value.payment_accounts) !== JSON.stringify(initialValue.payment_accounts) ? "Informasi rekening bank/E-Wallet akan diperbarui. " : ""}{(value.payment_qris_payload ?? "") !== (initialValue.payment_qris_payload ?? "") ? "Payload QRIS akan diperbarui. " : ""}Periksa kembali informasi pembayaran sebelum menyimpan. Perubahan akan terlihat pada instruksi pembayaran pengguna.</p><div className="mt-5 flex justify-end gap-2"><button type="button" onClick={()=>setConfirmOpen(false)} className="min-h-11 rounded-xl border px-4 text-sm font-semibold">Batal</button><button type="button" disabled={saving} onClick={()=>void save()} className="min-h-11 rounded-xl bg-js-navy px-4 text-sm font-bold text-white disabled:opacity-50">Konfirmasi &amp; Simpan</button></div></section></div>}
  </section>;
}
