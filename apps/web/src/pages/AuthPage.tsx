import { useState } from "react";
import { supabase } from "../lib/supabase";
import { API_URL } from "../lib/api";

export default function AuthPage() {
  const [isReg, setIsReg] = useState(false);
  const [company, setCompany] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setMsg("");
    if (!isReg) {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) setMsg(error.message);
      setLoading(false);
      return;
    }
    const res = await fetch(`${API_URL}/api/auth/register-tenant`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ company_name: company, full_name: name, email, password })
    });
    const json = await res.json();
    if (!res.ok) setMsg(json.message || "Registrasi gagal");
    else { setMsg("Berhasil! Silakan masuk."); setIsReg(false); }
    setLoading(false);
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <form onSubmit={handleSubmit} className="w-full max-w-sm bg-white p-6 rounded-xl shadow border space-y-3">
        <h1 className="text-xl font-bold">JalurStok</h1>
        <p className="text-xs text-slate-500">{isReg ? "Daftar Akun Usaha (Trial 14 Hari)" : "Masuk ke Kasir & Gudang"}</p>
        {isReg && <input required placeholder="Nama Toko / Usaha" value={company} onChange={(e) => setCompany(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm" />}
        {isReg && <input required placeholder="Nama Lengkap" value={name} onChange={(e) => setName(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm" />}
        <input required type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm" />
        <input required type="password" placeholder="Password (min 8 karakter)" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm" />
        {msg && <p className="text-xs text-red-600">{msg}</p>}
        <button disabled={loading} className="w-full bg-slate-900 text-white py-2 rounded-lg text-sm font-medium">{loading ? "Memproses..." : isReg ? "Daftar Sekarang" : "Masuk"}</button>
        <button type="button" onClick={() => setIsReg(!isReg)} className="w-full text-xs text-slate-600 underline">{isReg ? "Sudah punya akun? Masuk" : "Belum punya akun? Daftar Trial Gratis"}</button>
      </form>
    </div>
  );
}
