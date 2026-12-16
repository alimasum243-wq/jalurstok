import { useRef, useState } from "react";
import { apiFetch } from "../lib/api";

interface ApiResponse<T> { message?: string; data?: T; }

export default function BusinessBrandingSettings({ logoUrl, onSaved }: {
  logoUrl: string | null;
  onSaved: (url: string | null) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function upload(file?: File) {
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setMessage("Format logo harus PNG, JPG, atau WebP.");
      return;
    }
    if (file.size > 1024 * 1024) {
      setMessage("Ukuran logo maksimal 1 MB.");
      return;
    }

    setBusy(true);
    setMessage("");
    const form = new FormData();
    form.append("logo", file);
    try {
      const result = await apiFetch<ApiResponse<{ logo_url: string }>>("/api/business-profile/logo", {
        method: "POST",
        body: form
      });
      if (!result.ok || !result.data.data?.logo_url) throw new Error(result.data.message || "Gagal menyimpan logo.");
      onSaved(result.data.data.logo_url);
      setPreview(null);
      setMessage("Logo usaha berhasil disimpan.");
      if (inputRef.current) inputRef.current.value = "";
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Gagal menyimpan logo.");
    } finally {
      setBusy(false);
    }
  }

  async function removeLogo() {
    setBusy(true);
    setMessage("");
    try {
      const result = await apiFetch<ApiResponse<{ logo_url: null }>>("/api/business-profile/logo", { method: "DELETE" });
      if (!result.ok) throw new Error(result.data.message || "Gagal menghapus logo.");
      onSaved(null);
      setPreview(null);
      if (inputRef.current) inputRef.current.value = "";
      setMessage("Logo usaha berhasil dihapus.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Gagal menghapus logo.");
    } finally {
      setBusy(false);
    }
  }

  return <details className="rounded-2xl border border-slate-200 bg-white shadow-sm">
    <summary className="cursor-pointer list-none px-4 py-3 text-sm font-bold text-slate-900">
      Pengaturan logo struk
      <span className="ml-2 text-xs font-normal text-slate-500">Khusus pemilik usaha</span>
    </summary>
    <div className="space-y-3 border-t border-slate-100 p-4">
      <p className="text-sm text-slate-600">Logo ini akan dicetak di bagian atas struk transaksi. Gunakan PNG, JPG, atau WebP maksimal 1 MB.</p>
      <div className="flex flex-wrap items-center gap-3">
        {(preview || logoUrl) ? <img src={preview || logoUrl || undefined} alt="Pratinjau logo usaha" className="h-16 max-w-40 rounded-lg border border-slate-200 bg-white p-2 object-contain" /> : <div className="grid h-16 w-28 place-items-center rounded-lg border border-dashed border-slate-300 text-xs text-slate-400">Belum ada logo</div>}
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => inputRef.current?.click()} className="rounded-lg bg-[#102b5c] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">Pilih logo</button>
          {preview && <button type="button" disabled={busy} onClick={() => void upload(inputRef.current?.files?.[0])} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{busy ? "Menyimpan..." : "Simpan logo"}</button>}
          {logoUrl && !preview && <button type="button" disabled={busy} onClick={() => void removeLogo()} className="rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 disabled:opacity-50">Hapus logo</button>}
        </div>
      </div>
      <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label="Pilih file logo usaha" onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        if (!file) { setPreview(null); return; }
        if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 1024 * 1024) {
          setPreview(null);
          setMessage(file.size > 1024 * 1024 ? "Ukuran logo maksimal 1 MB." : "Format logo harus PNG, JPG, atau WebP.");
          event.currentTarget.value = "";
          return;
        }
        setMessage("");
        setPreview(URL.createObjectURL(file));
      }} />
      {message && <p role="status" aria-live="polite" className="text-xs text-slate-600">{message}</p>}
    </div>
  </details>;
}
