import { useState } from "react";
import { supabase } from "../lib/supabase";
import { API_URL } from "../lib/api";

interface RegisterResponse {
  success?: boolean;
  message?: string;
  session?: {
    access_token: string;
    refresh_token: string;
  } | null;
}

export default function AuthPage() {
  const [isReg, setIsReg] = useState(false);
  const [company, setCompany] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState("");
  const [isError, setIsError] = useState(false);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setMsg("");
    setIsError(false);

    try {
      if (!isReg) {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) {
          setIsError(true);
          setMsg(error.message);
        }
        return;
      }

      const res = await fetch(`${API_URL}/api/auth/register-tenant`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ company_name: company, full_name: name, email, password })
      });
      const json = await res.json().catch(() => ({})) as RegisterResponse;

      if (!res.ok) {
        setIsError(true);
        setMsg(json.message || "Pendaftaran akun usaha gagal. Silakan coba kembali.");
        return;
      }

      setIsReg(false);
      setMsg(json.message || "Akun usaha berhasil dibuat. Silakan masuk.");
    } catch {
      setIsError(true);
      setMsg("Tidak dapat terhubung ke server. Periksa koneksi internet lalu coba kembali.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <form onSubmit={handleSubmit} className="w-full max-w-sm bg-white p-6 rounded-xl shadow border space-y-3">
        <img src="/logo/jalurstok-logo-tagline.svg" alt="JalurStok — Satu Aplikasi untuk Usaha Anda" className="mx-auto mb-3 h-auto w-full max-w-[300px]" />
        <p className="text-xs text-slate-500">{isReg ? "Daftar Akun Usaha (Trial 14 Hari)" : "Masuk ke aplikasi usaha Anda"}</p>
        {isReg && <input required minLength={2} maxLength={120} placeholder="Nama Toko / Usaha" value={company} onChange={(e) => setCompany(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm" />}
        {isReg && <input required minLength={2} maxLength={120} placeholder="Nama Lengkap" value={name} onChange={(e) => setName(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm" />}
        <input required type="email" maxLength={254} placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm" />
        <input required type="password" minLength={8} maxLength={72} placeholder="Password (min 8 karakter)" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm" />
        {msg && <p role="status" aria-live="polite" className={`text-xs ${isError ? "text-red-600" : "text-green-700"}`}>{msg}</p>}
        <button disabled={loading} className="w-full bg-slate-900 text-white py-2 rounded-lg text-sm font-medium">{loading ? "Memproses..." : isReg ? "Daftar Sekarang" : "Masuk"}</button>
        <button type="button" disabled={loading} onClick={() => { setIsReg(!isReg); setMsg(""); setIsError(false); }} className="w-full text-xs text-slate-600 underline">{isReg ? "Sudah punya akun? Masuk" : "Belum punya akun? Daftar Trial Gratis"}</button>
      </form>
    </div>
  );
}
