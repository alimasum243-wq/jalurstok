import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { fieldClass as field } from "../components/ui";
import { Eye, EyeOff, Mail } from "lucide-react";
import { supabase } from "../lib/supabase";
import { API_URL } from "../lib/api";
import { normalizeIndonesiaWhatsApp } from "../lib/whatsapp";
import { TURNSTILE_REQUIRED, TURNSTILE_SITE_KEY, TurnstileWidget } from "../components/TurnstileWidget";

interface RegisterResponse {
  success?: boolean;
  message?: string;
  session?: { access_token?: string; refresh_token?: string } | null;
}

type PlanId = "STARTER" | "SALES_PRO" | "WHOLESALE";
interface AuthPageProps { initialMode?: "login" | "register"; initialPlan?: PlanId; onBack?: () => void; }

const registerPlans: Array<{ id: PlanId; name: string; price: string; recommended?: boolean }> = [
  { id: "STARTER", name: "Starter Toko", price: "Gratis 14 hari, lalu Rp99.000/bulan" },
  { id: "SALES_PRO", name: "Bisnis & Sales Kanvas", price: "Gratis 14 hari, lalu Rp229.000/bulan", recommended: true },
  { id: "WHOLESALE", name: "Grosir Multi-Gudang", price: "Gratis 14 hari, lalu Rp449.000/bulan" }
];

export default function AuthPage({ initialMode = "login", initialPlan = "SALES_PRO", onBack }: AuthPageProps) {
  const [isReg, setIsReg] = useState(initialMode === "register");
  const [planId, setPlanId] = useState<PlanId>(initialPlan);
  const [forgot, setForgot] = useState(false);
  const [verificationPending, setVerificationPending] = useState(false);
  const [company, setCompany] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [msg, setMsg] = useState("");
  const msgRef = useRef(msg);
  msgRef.current = msg;
  const [isError, setIsError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [captchaToken, setCaptchaToken] = useState("");
  const [captchaKey, setCaptchaKey] = useState(0);
  const [resendCooldown, setResendCooldown] = useState(0);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown(current => Math.max(0, current - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown > 0]);

  function resetCaptcha() {
    setCaptchaToken("");
    setCaptchaKey(value => value + 1);
  }

  function requireCaptchaToken(): boolean {
    if (!TURNSTILE_REQUIRED) return true;
    if (!TURNSTILE_SITE_KEY) {
      setIsError(true);
      setMsg("Verifikasi keamanan belum dikonfigurasi pada deployment ini. Hubungi administrator; login tidak dikirim.");
      return false;
    }
    if (!captchaToken) {
      setIsError(true);
      setMsg("Selesaikan verifikasi keamanan terlebih dahulu.");
      return false;
    }
    return true;
  }

  const handleCaptchaToken = useCallback((token: string) => {
    setCaptchaToken(token);
    if (token && msgRef.current === "Selesaikan verifikasi keamanan terlebih dahulu.") {
      setMsg("");
      setIsError(false);
    }
  }, []);

  async function handleResendVerification() {
    const normalizedEmail = email.trim();
    if (!normalizedEmail) {
      setIsError(true);
      setMsg("Masukkan alamat email terlebih dahulu.");
      return;
    }
    if (!requireCaptchaToken()) return;

    const token = captchaToken;
    setLoading(true);
    setMsg("");
    setIsError(false);
    try {
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: normalizedEmail,
        options: {
          emailRedirectTo: window.location.origin + "/",
          captchaToken: token || undefined
        }
      });
      if (error) {
        const lower = `${error.code ?? ""} ${error.message}`.toLowerCase();
        setIsError(true);
        setMsg(lower.includes("rate limit") || lower.includes("over_email_send_rate_limit")
          ? "Terlalu banyak permintaan email verifikasi. Coba lagi beberapa menit lagi."
          : lower.includes("captcha")
            ? "Verifikasi keamanan gagal. Muat ulang halaman lalu coba kembali."
            : "Email verifikasi belum dapat dikirim. Periksa alamat email dan coba kembali.");
        return;
      }
      setResendCooldown(60);
      setMsg("Email verifikasi berhasil diminta ulang. Periksa kotak masuk, folder Spam, atau Promosi.");
    } catch {
      setIsError(true);
      setMsg("Tidak dapat mengirim email verifikasi. Periksa koneksi internet lalu coba kembali.");
    } finally {
      resetCaptcha();
      setLoading(false);
    }
  }

  async function handleResetRequest() {
    if (!requireCaptchaToken()) return;
    const token = captchaToken;
    resetCaptcha();
    setLoading(true);
    setMsg("");
    setIsError(false);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/`,
        captchaToken: token || undefined
      });
      if (error) throw error;
      setMsg("Jika email terdaftar, tautan reset kata sandi akan dikirim. Periksa kotak masuk dan folder spam.");
    } catch {
      setIsError(true);
      setMsg("Gagal mengirim tautan reset kata sandi. Periksa email dan coba kembali.");
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!requireCaptchaToken()) return;
    const token = captchaToken;
    resetCaptcha();
    setLoading(true);
    setMsg("");
    setIsError(false);
    try {
      if (!isReg) {
        const { error } = await supabase.auth.signInWithPassword({email:email.trim(),password,options:{captchaToken:token||undefined}});
        if (error) {
          const lower = `${error.code ?? ""} ${error.message}`.toLowerCase();
          setIsError(true);
          if (lower.includes("email not confirmed")) {
            setVerificationPending(true);
            setMsg("Email Anda belum diverifikasi. Kirim ulang tautan verifikasi untuk melanjutkan.");
          } else {
            setMsg(lower.includes("captcha")
              ? "Verifikasi keamanan ditolak atau kedaluwarsa. Selesaikan CAPTCHA lalu coba kembali."
              : lower.includes("invalid login credentials")
                ? "Email atau kata sandi salah."
                : "Tidak dapat masuk saat ini. Periksa koneksi internet lalu coba lagi.");
          }
        }
        return;
      }

      const normalizedPhone = normalizeIndonesiaWhatsApp(phone);
      if (!normalizedPhone || !normalizedPhone.startsWith("62")) {
        setIsError(true);
        setMsg("Nomor Telepon / WhatsApp harus berupa nomor Indonesia yang valid (9–15 digit).");
        return;
      }
      const response = await fetch(`${API_URL}/api/auth/register-tenant`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({company_name:company,full_name:name,email:email.trim(),password,phone:normalizedPhone,plan_id:planId,captchaToken:token})
      });
      const json = await response.json().catch(() => ({})) as RegisterResponse;
      if (!response.ok) {
        setIsError(true);
        setMsg(json.message || "Pendaftaran gagal. Periksa data dan coba kembali.");
        return;
      }
      setPassword("");
      if (!json.session) {
        setIsReg(false);
        setVerificationPending(true);
        setResendCooldown(60);
        setMsg("");
      } else {
        setIsReg(false);
        setMsg(json.message || "Akun usaha berhasil dibuat. Silakan masuk.");
      }
    } catch {
      setIsError(true);
      setMsg("Tidak dapat terhubung ke server. Periksa koneksi internet.");
    } finally {
      setLoading(false);
    }
  }

  return <main className="grid min-h-[100svh] items-center justify-items-center bg-gradient-to-br from-slate-50 via-white to-blue-50 px-4 py-6 sm:p-4">
    <form onSubmit={forgot ? (event) => { event.preventDefault(); void handleResetRequest(); } : handleSubmit} className="w-full max-w-md space-y-3.5 rounded-3xl border border-slate-200 bg-white p-5 shadow-xl shadow-slate-200/60 sm:space-y-5 sm:p-8">
      {onBack && !forgot && !verificationPending && <button type="button" onClick={onBack} className="mb-3 block text-sm font-semibold text-js-navy underline-offset-4 hover:underline">← Kembali ke Beranda</button>}
      <img src="/logo/jalurstok-logo-tagline.svg" alt="JalurStok — Stok Terlacak, Usaha Tenang." width={541} height={175} className="mx-auto h-auto w-full max-w-[165px] sm:max-w-[220px]" />

      {verificationPending ? <>
        <div className="space-y-2 text-center">
          <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-blue-50 text-blue-700"><Mail size={24} aria-hidden="true" /></div>
          <h1 className="text-xl font-bold text-slate-900">Cek Email Anda</h1>
          <p className="text-sm text-slate-600">Tautan verifikasi dikirim ke:</p>
          <p className="break-all font-semibold text-js-navy">{email}</p>
        </div>
        <p className="text-sm leading-relaxed text-slate-600">Buka tautan verifikasi di kotak masuk email Anda. Jika belum terlihat, periksa folder Spam atau Promosi. Setelah terverifikasi, kembali ke sini untuk masuk.</p>
        {TURNSTILE_REQUIRED && <TurnstileWidget key={captchaKey} onToken={handleCaptchaToken} />}
        {msg && <p role={isError ? "alert" : "status"} aria-live="polite" className={`rounded-xl p-3 text-sm ${isError ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-800"}`}>{msg}</p>}
        <button type="button" disabled={loading || resendCooldown > 0} aria-busy={loading} onClick={() => void handleResendVerification()} className="w-full rounded-xl border border-js-navy py-3 text-sm font-bold text-js-navy hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50">
          {loading ? "Mengirim..." : resendCooldown > 0 ? `Kirim ulang tersedia dalam ${resendCooldown} detik` : "Kirim ulang email verifikasi"}
        </button>
        <button type="button" onClick={() => { setVerificationPending(false); setIsReg(false); setForgot(false); setPassword(""); setMsg(""); setIsError(false); resetCaptcha(); }} className="w-full rounded-xl bg-js-navy py-3 text-sm font-bold text-white hover:bg-[#1a3f7a]">Sudah verifikasi? Masuk</button>
      </> : <>
        {!forgot && <div className="grid grid-cols-2 rounded-xl bg-slate-100 p-1">
          <button type="button" onClick={() => { setIsReg(false); resetCaptcha(); setMsg(""); setIsError(false); }} className={`min-h-11 rounded-lg py-2.5 text-sm font-semibold ${!isReg ? "bg-white text-js-navy shadow" : "text-slate-500"}`}>Masuk</button>
          <button type="button" onClick={() => { setIsReg(true); resetCaptcha(); setMsg(""); setIsError(false); }} className={`min-h-11 rounded-lg py-2.5 text-sm font-semibold ${isReg ? "bg-white text-js-navy shadow" : "text-slate-500"}`}>Daftar Trial 14 Hari</button>
        </div>}
        <div>
          <h1 className="text-xl font-bold text-js-navy">{forgot ? "Atur ulang kata sandi" : isReg ? "Mulai kelola usaha Anda" : "Selamat datang kembali"}</h1>
          <p className="mt-1 text-sm text-slate-500">{forgot ? "Masukkan email akun Anda untuk menerima tautan pengaturan kata sandi baru." : isReg ? "Buat akun usaha dan coba JalurStok selama 14 hari." : "Masuk untuk melanjutkan ke kasir dan gudang."}</p>
        </div>
        {!forgot && isReg && <fieldset className="space-y-2"><legend className="text-sm font-semibold text-slate-700">Pilih paket awal</legend><div className="grid gap-2">{registerPlans.map(plan=><button key={plan.id} type="button" aria-pressed={planId===plan.id} onClick={()=>setPlanId(plan.id)} className={"relative flex min-h-16 items-center justify-between gap-3 rounded-xl border p-3 text-left "+(planId===plan.id?"border-js-teal-ink bg-teal-50 ring-1 ring-js-teal-ink":"border-slate-200 bg-white")}><span className="min-w-0"><span className="block text-sm font-bold text-js-navy">{plan.name}</span><span className="text-xs text-slate-500">{plan.price}</span></span>{plan.recommended&&<span className="shrink-0 rounded-full bg-teal-700 px-2 py-1 text-xs font-bold text-white">Rekomendasi</span>}</button>)}</div></fieldset>}
        {!forgot && isReg && <label className="block space-y-1.5"><span className="text-sm font-semibold text-slate-700">Nama Usaha</span><input required minLength={2} maxLength={120} value={company} onChange={event => setCompany(event.target.value)} className={field + " text-base sm:text-sm"} /></label>}
        {!forgot && isReg && <label className="block space-y-1.5"><span className="text-sm font-semibold text-slate-700">Nomor Telepon / WhatsApp</span><input required type="tel" inputMode="tel" autoComplete="tel" minLength={9} maxLength={20} placeholder="08xxxxxxxxxx" value={phone} onChange={event => setPhone(event.target.value)} className={field + " text-base sm:text-sm"} /><span className="text-xs text-slate-500">Gunakan nomor aktif untuk kontak usaha dan nota.</span></label>}
        {!forgot && isReg && <label className="block space-y-1.5"><span className="text-sm font-semibold text-slate-700">Nama Lengkap</span><input required minLength={2} maxLength={120} value={name} onChange={event => setName(event.target.value)} className={field + " text-base sm:text-sm"} /></label>}
        <label className="block space-y-1.5"><span className="text-sm font-semibold text-slate-700">Email</span><input required type="email" maxLength={254} autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} className={field + " text-base sm:text-sm"} /></label>
        {!forgot && <label className="block space-y-1.5"><span className="flex items-center justify-between gap-3 text-sm font-semibold text-slate-700"><span>Kata Sandi</span>{!isReg && <button type="button" onClick={() => { setForgot(true); resetCaptcha(); setMsg(""); setIsError(false); }} className="shrink-0 text-sm font-semibold text-js-navy underline">Lupa kata sandi?</button>}</span><span className="relative block">{isReg ? <input required type={showPassword ? "text" : "password"} minLength={8} maxLength={72} autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} className={field + " pr-12 text-base sm:text-sm"} /> : <input required type={showPassword ? "text" : "password"} maxLength={72} autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} className={field + " pr-12 text-base sm:text-sm"} />}<button type="button" aria-label={showPassword ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"} aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)} className="absolute inset-y-0 right-3 rounded-md px-1 text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#102b5c]/40">{showPassword ? <EyeOff size={19} /> : <Eye size={19} />}</button></span>{isReg && <span className="text-xs text-slate-500">Minimal 8 karakter.</span>}</label>}
        {TURNSTILE_REQUIRED && <TurnstileWidget key={captchaKey} onToken={handleCaptchaToken} />}
        {msg && <div className={`rounded-xl p-3 text-sm ${isError ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-800"}`} role={isError ? "alert" : "status"} aria-live="polite">
          <p>{msg}</p>
          {isError && !isReg && !forgot && msg.toLowerCase().includes("belum diverifikasi") && <button type="button" onClick={() => { setVerificationPending(true); setMsg("Email belum diverifikasi. Anda dapat meminta tautan verifikasi baru di sini."); resetCaptcha(); }} className="mt-2 font-semibold underline">Kirim ulang email verifikasi</button>}
        </div>}
        <button disabled={loading} aria-busy={loading} className="w-full rounded-xl bg-js-navy py-3 text-sm font-bold text-white shadow-sm hover:bg-[#1a3f7a] disabled:opacity-50">{loading ? "Memproses..." : forgot ? "Kirim tautan reset" : isReg ? "Buat Akun Trial" : "Masuk ke JalurStok"}</button>
        {!forgot && isReg && <p className="text-center text-xs leading-5 text-slate-600">Dengan mendaftar, Anda menyetujui <a href="/ketentuan" className="font-semibold text-js-navy underline">Syarat &amp; Ketentuan</a> dan <a href="/privasi" className="font-semibold text-js-navy underline">Kebijakan Privasi</a>.</p> }
        {forgot && <button type="button" onClick={() => { setForgot(false); setMsg(""); setIsError(false); }} className="w-full text-sm text-slate-600 underline">Kembali ke halaman masuk</button>}
      </>}
    </form>
  </main>;
}
