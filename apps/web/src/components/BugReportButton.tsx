import { useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { MessageSquarePlus, X } from "lucide-react";
import { apiFetch } from "../lib/api";

interface ApiResponse<T> { success: boolean; data: T; message?: string; }

export default function BugReportButton({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<"SUGGESTION" | "ISSUE" | "UI_UX" | "OTHER">("SUGGESTION");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setSuccess(false);
    try {
      const result = await apiFetch<ApiResponse<{ id: string }>>("/api/support/reports", {
        method: "POST",
        body: JSON.stringify({ category, title, description, page_path: window.location.pathname })
      });
      if (!result.ok) throw new Error(result.data.message || "Masukan belum berhasil dikirim.");
      setSuccess(true);
      setTitle("");
      setDescription("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Masukan belum berhasil dikirim.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button type="button" onClick={() => { setOpen(true); setError(""); setSuccess(false); }}
      className={compact
        ? "inline-flex min-h-11 max-w-full items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-left text-xs font-semibold text-[#102b5c] hover:bg-slate-50"
        : "inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-[#102b5c] shadow-sm hover:bg-slate-50"}>
      <MessageSquarePlus size={17} /><span>Kirim Masukan & Saran</span>
    </button>
    {open && typeof document !== "undefined" && createPortal(<div className="fixed inset-0 z-[80] grid place-items-end bg-slate-950/40 p-0 sm:place-items-center sm:p-4" onMouseDown={event => { if (event.target === event.currentTarget) setOpen(false); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="feedback-title" className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-slate-200 bg-white p-5 shadow-2xl sm:rounded-2xl">
        <header className="mb-4 flex items-start justify-between gap-3">
          <div><p className="text-xs font-bold uppercase tracking-wide text-[#0D9488]">Suara pengguna JalurStok</p><h2 id="feedback-title" className="mt-1 text-xl font-bold text-[#102b5c]">Kirim Masukan & Saran</h2><p className="mt-1 text-sm text-slate-600">Bantu kami menyempurnakan pengalaman operasional Anda.</p></div>
          <button type="button" aria-label="Tutup formulir" onClick={() => setOpen(false)} className="grid min-h-10 min-w-10 place-items-center rounded-xl border border-slate-200"><X size={18}/></button>
        </header>
        {success ? <div role="status" className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
          <p className="font-bold text-emerald-900">Masukan berhasil dikirim. Terima kasih!</p>
          <p className="text-sm leading-6 text-emerald-800">Masukan Anda sudah masuk langsung ke tim pengelola di Control Panel JalurStok. Tim kami akan meninjaunya.</p>
          <button type="button" onClick={() => setOpen(false)} className="min-h-11 rounded-xl bg-[#102b5c] px-4 text-sm font-semibold text-white">Selesai</button>
        </div> : <form onSubmit={submit} className="space-y-3">
          <label className="block space-y-1"><span className="text-sm font-semibold text-slate-700">Kategori</span>
            <select value={category} onChange={event => setCategory(event.target.value as typeof category)} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm">
              <option value="SUGGESTION">Saran Fitur</option><option value="ISSUE">Kendala / Masalah</option><option value="UI_UX">Masukan Tampilan</option><option value="OTHER">Lainnya</option>
            </select>
          </label>
          <label className="block space-y-1"><span className="text-sm font-semibold text-slate-700">Judul</span><input required minLength={4} maxLength={160} value={title} onChange={event => setTitle(event.target.value)} placeholder="Ringkas inti masukan Anda" className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm"/></label>
          <label className="block space-y-1"><span className="text-sm font-semibold text-slate-700">Isi Masukan / Saran</span><textarea required minLength={10} maxLength={5000} rows={5} value={description} onChange={event => setDescription(event.target.value)} placeholder="Ceritakan kebutuhan, kendala, atau ide perbaikan Anda..." className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"/></label>
          {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
          <button disabled={busy} className="min-h-11 w-full rounded-xl bg-[#102b5c] px-4 text-sm font-semibold text-white hover:bg-[#183c78] disabled:opacity-50">{busy ? "Mengirim masukan..." : "Kirim Masukan"}</button>
        </form>}
      </section>
    </div>, document.body)}
  </>;
}
