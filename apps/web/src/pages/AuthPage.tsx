import { useState, type FormEvent } from "react";
import { fieldClass as field } from "../components/ui";
import { Eye, EyeOff } from "lucide-react";
import { supabase } from "../lib/supabase";
import { API_URL } from "../lib/api";
import { normalizeIndonesiaWhatsApp } from "../lib/whatsapp";
import { TURNSTILE_SITE_KEY, TurnstileWidget } from "../components/TurnstileWidget";

interface RegisterResponse { success?: boolean; message?: string; }

interface AuthPageProps { initialMode?: "login" | "register"; onBack?: () => void; }

export default function AuthPage({ initialMode = "login", onBack }: AuthPageProps) {
  const [isReg,setIsReg]=useState(initialMode==="register");
  const [forgot,setForgot]=useState(false);
  const [company,setCompany]=useState("");
  const [name,setName]=useState("");
  const [phone,setPhone]=useState("");
  const [email,setEmail]=useState("");
  const [password,setPassword]=useState("");
  const [showPassword,setShowPassword]=useState(false);
  const [msg,setMsg]=useState("");
  const [isError,setIsError]=useState(false);
  const [loading,setLoading]=useState(false);
  const [captchaToken,setCaptchaToken]=useState("");
  const [captchaKey,setCaptchaKey]=useState(0);

  async function handleResetRequest() {
    if(TURNSTILE_SITE_KEY&&!captchaToken){setIsError(true);setMsg("Selesaikan verifikasi keamanan terlebih dahulu.");return;}
    const token=captchaToken;setCaptchaToken("");setCaptchaKey(value=>value+1);
    setLoading(true);setMsg("");setIsError(false);
    try { const {error}=await supabase.auth.resetPasswordForEmail(email.trim(),{redirectTo:`${window.location.origin}/`,captchaToken:token||undefined}); if(error) throw error; setMsg("Jika email terdaftar, tautan reset kata sandi akan dikirim. Periksa kotak masuk dan folder spam."); }
    catch(error){setIsError(true);setMsg(error instanceof Error?`Gagal mengirim tautan reset: ${error.message}`:"Gagal mengirim tautan reset.");}
    finally{setLoading(false);}
  }

  async function handleSubmit(event:FormEvent) {
    event.preventDefault();
    if(TURNSTILE_SITE_KEY&&!captchaToken){setIsError(true);setMsg("Selesaikan verifikasi keamanan terlebih dahulu.");return;}
    const token=captchaToken;setCaptchaToken("");setCaptchaKey(value=>value+1);
    setLoading(true);setMsg("");setIsError(false);
    try {
      if(!isReg) {
        const {error}=await supabase.auth.signInWithPassword({email,password,options:{captchaToken:token||undefined}});
        if(error) {
          const lower=error.message.toLowerCase();
          setIsError(true);
          setMsg(lower.includes("invalid login credentials")?"Email atau kata sandi salah.":lower.includes("email not confirmed")?"Email belum diverifikasi. Silakan cek kotak masuk Anda.":"Tidak dapat masuk. Periksa email dan kata sandi Anda.");
        }
        return;
      }
      const normalizedPhone=normalizeIndonesiaWhatsApp(phone);
      if(!normalizedPhone||!normalizedPhone.startsWith("62")){setIsError(true);setMsg("Nomor Telepon / WhatsApp harus berupa nomor Indonesia yang valid (9–15 digit).");return;}
      const response=await fetch(`${API_URL}/api/auth/register-tenant`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({company_name:company,full_name:name,email,password,phone:normalizedPhone,captchaToken:token})});
      const json=await response.json().catch(()=>({})) as RegisterResponse;
      if(!response.ok){setIsError(true);setMsg(json.message||"Pendaftaran gagal. Periksa data dan coba kembali.");return;}
      setIsReg(false);setPassword("");setMsg(json.message||"Akun usaha berhasil dibuat. Silakan masuk.");
    } catch {setIsError(true);setMsg("Tidak dapat terhubung ke server. Periksa koneksi internet.");}
    finally {setLoading(false);}
  }
  return <main className="grid min-h-screen place-items-center bg-gradient-to-br from-slate-50 via-white to-blue-50 p-4">
    <form onSubmit={forgot?(event)=>{event.preventDefault();void handleResetRequest();}:handleSubmit} className="w-full max-w-md space-y-5 rounded-3xl border border-slate-200 bg-white p-6 shadow-xl shadow-slate-200/60 sm:p-8">
      {onBack&&!forgot&&<button type="button" onClick={onBack} className="mb-1 text-sm font-semibold text-[#102b5c] underline-offset-4 hover:underline">← Kembali ke Beranda</button>}
      <img src="/logo/jalurstok-logo-tagline.svg" alt="JalurStok — Stok Terlacak, Usaha Tenang." className="mx-auto h-auto w-full max-w-[300px]"/>
      {!forgot&&<div className="grid grid-cols-2 rounded-xl bg-slate-100 p-1"><button type="button" onClick={()=>{setIsReg(false);setCaptchaToken("");setCaptchaKey(value=>value+1);setMsg("");}} className={`rounded-lg py-2.5 text-sm font-semibold ${!isReg?"bg-white text-[#102b5c] shadow":"text-slate-500"}`}>Masuk</button><button type="button" onClick={()=>{setIsReg(true);setCaptchaToken("");setCaptchaKey(value=>value+1);setMsg("");}} className={`rounded-lg py-2.5 text-sm font-semibold ${isReg?"bg-white text-[#102b5c] shadow":"text-slate-500"}`}>Daftar Trial 14 Hari</button></div>}
      <div><h1 className="text-xl font-bold text-slate-900">{forgot?"Atur ulang kata sandi":isReg?"Mulai kelola usaha Anda":"Selamat datang kembali"}</h1><p className="mt-1 text-sm text-slate-500">{forgot?"Masukkan email akun Anda untuk menerima tautan pengaturan kata sandi baru.":isReg?"Buat akun usaha dan coba JalurStok selama 14 hari.":"Masuk untuk melanjutkan ke kasir dan gudang."}</p></div>
      {!forgot&&isReg&&<label className="block space-y-1.5"><span className="text-sm font-semibold text-slate-700">Nama Usaha</span><input required minLength={2} maxLength={120} value={company} onChange={e=>setCompany(e.target.value)} className={field}/></label>}
      {!forgot&&isReg&&<label className="block space-y-1.5"><span className="text-sm font-semibold text-slate-700">Nomor Telepon / WhatsApp</span><input required type="tel" inputMode="tel" autoComplete="tel" minLength={9} maxLength={20} placeholder="08xxxxxxxxxx" value={phone} onChange={e=>setPhone(e.target.value)} className={field}/><span className="text-xs text-slate-500">Gunakan nomor aktif untuk kontak usaha dan nota.</span></label>}
      {isReg&&<label className="block space-y-1.5"><span className="text-sm font-semibold text-slate-700">Nama Lengkap</span><input required minLength={2} maxLength={120} value={name} onChange={e=>setName(e.target.value)} className={field}/></label>}
      <label className="block space-y-1.5"><span className="text-sm font-semibold text-slate-700">Email</span><input required type="email" maxLength={254} autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} className={field}/></label>
      {!forgot&&<label className="block space-y-1.5"><span className="text-sm font-semibold text-slate-700">Kata Sandi</span><span className="relative block"><input required type={showPassword?"text":"password"} minLength={6} maxLength={72} autoComplete={isReg?"new-password":"current-password"} value={password} onChange={e=>setPassword(e.target.value)} className={field+" pr-12"}/><button type="button" aria-label={showPassword?"Sembunyikan kata sandi":"Tampilkan kata sandi"} onClick={()=>setShowPassword(v=>!v)} className="absolute inset-y-0 right-3 text-slate-500">{showPassword?<EyeOff size={19}/>:<Eye size={19}/>}</button></span></label>}
      {!isReg&&!forgot&&<button type="button" onClick={()=>{setForgot(true);setCaptchaToken("");setCaptchaKey(value=>value+1);setMsg("");setIsError(false);}} className="text-sm font-semibold text-[#102b5c] underline">Lupa kata sandi?</button>}
      {TURNSTILE_SITE_KEY&&<TurnstileWidget key={captchaKey} onToken={setCaptchaToken}/>}
      {msg&&<p role="status" aria-live="polite" className={`rounded-xl p-3 text-sm ${isError?"bg-red-50 text-red-700":"bg-emerald-50 text-emerald-800"}`}>{msg}</p>}
      <button disabled={loading} className="w-full rounded-xl bg-[#102b5c] py-3 text-sm font-bold text-white shadow-sm hover:bg-[#183c78] disabled:opacity-50">{loading?"Memproses...":forgot?"Kirim tautan reset":isReg?"Buat Akun Trial":"Masuk ke JalurStok"}</button>
    {forgot&&<button type="button" onClick={()=>{setForgot(false);setMsg("");}} className="w-full text-sm text-slate-600 underline">Kembali ke halaman masuk</button>}
    </form>
  </main>;
}
