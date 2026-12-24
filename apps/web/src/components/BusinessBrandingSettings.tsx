import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../lib/api";
import ActionFeedback from "./ActionFeedback";
import { parseQris } from "../lib/qris-emv";
import { detectQrisFromFile, isQrCameraScanSupported } from "../lib/qris-reader";
import BarcodeScanner from "./BarcodeScanner";


interface ApiResponse<T> { message?: string; data?: T; }\ntype PaymentAccount = { id: string; type: "BANK" | "EWALLET"; provider: string; account_number: string; account_name: string; active: boolean };

export default function BusinessBrandingSettings({ businessName, logoUrl, phone, address, onNameSaved, onLogoSaved, onContactSaved, qrisImageUrl, qrisPayload, onQrisSaved, paymentAccounts, paymentNote, onPaymentInfoSaved }: {
  businessName: string;
  logoUrl: string | null;
  phone: string | null;
  address: string | null;
  qrisImageUrl: string | null;
  qrisPayload: string | null;\n  paymentAccounts: PaymentAccount[];\n  paymentNote: string | null;\n  onPaymentInfoSaved: (value: { payment_accounts: PaymentAccount[]; payment_note: string | null }) => void;
  onQrisSaved: (qris: { qris_image_url: string | null; qris_payload: string | null }) => void;
  onNameSaved: (name: string) => void;
  onLogoSaved: (url: string | null) => void;
  onContactSaved: (contact: { phone: string | null; address: string | null }) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const qrisInputRef = useRef<HTMLInputElement>(null);
  const [qrisPreview, setQrisPreview] = useState<string | null>(null);
  const [qrisText, setQrisText] = useState(qrisPayload ?? "");
  const [qrisScanOpen, setQrisScanOpen] = useState(false);
  const [qrisDetectionMessage, setQrisDetectionMessage] = useState("");
  const qrisParsed = qrisText.trim() ? parseQris(qrisText.trim()) : null;
  const showManualQrisInput = !isQrCameraScanSupported() || Boolean(qrisDetectionMessage && !qrisParsed?.valid);
  const [name, setName] = useState(businessName);
  const [shopPhone, setShopPhone] = useState(phone ?? "");
  const [shopAddress, setShopAddress] = useState(address ?? "");
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");\n  const [accounts, setAccounts] = useState<PaymentAccount[]>(paymentAccounts);\n  const [paymentNoteText, setPaymentNoteText] = useState(paymentNote ?? "");\n  useEffect(() => setAccounts(paymentAccounts), [paymentAccounts]);\n  useEffect(() => setPaymentNoteText(paymentNote ?? ""), [paymentNote]);

  useEffect(() => setName(businessName), [businessName]);
  useEffect(() => setQrisText(qrisPayload ?? ""), [qrisPayload]);
  useEffect(() => { if (!qrisPreview) return; return () => URL.revokeObjectURL(qrisPreview); }, [qrisPreview]);
  useEffect(() => { setShopPhone(phone ?? ""); setShopAddress(address ?? ""); }, [phone, address]);
  useEffect(() => {
    if (!preview) return;
    return () => URL.revokeObjectURL(preview);
  }, [preview]);

  async function savePaymentInfo() {
    if (accounts.length > 10) { setMessage("Maksimal 10 rekening atau e-wallet."); return; }
    setBusy(true); setMessage("");
    try {
      const payload = { payment_accounts: accounts.map(account => ({ ...account, provider: account.provider.trim(), account_number: account.account_number.trim(), account_name: account.account_name.trim() })), payment_note: paymentNoteText.trim() || null };
      const result = await apiFetch<ApiResponse<typeof payload>>("/api/business-profile/payment-info", { method: "PATCH", body: JSON.stringify(payload) });
      if (!result.ok || !result.data.data) throw new Error(result.data.message || "Gagal menyimpan informasi pembayaran.");
      onPaymentInfoSaved(result.data.data);
      setMessage("Informasi pembayaran toko berhasil disimpan.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Gagal menyimpan informasi pembayaran."); }
    finally { setBusy(false); }
  }

  async function saveBusinessName() {
    const normalizedName = name.trim();
    if (normalizedName.length < 2 || normalizedName.length > 120) {
      setMessage("Nama usaha harus terdiri dari 2–120 karakter.");
      return;
    }
    if (normalizedName === businessName) {
      setMessage("Nama usaha belum berubah.");
      return;
    }

    setBusy(true);
    setMessage("");
    try {
      const result = await apiFetch<ApiResponse<{ business_name: string }>>("/api/business-profile/name", {
        method: "PATCH",
        body: JSON.stringify({ business_name: normalizedName })
      });
      if (!result.ok || !result.data.data?.business_name) {
        throw new Error(result.data.message || "Gagal menyimpan nama usaha.");
      }
      setName(result.data.data.business_name);
      onNameSaved(result.data.data.business_name);
      setMessage("Nama usaha berhasil diperbarui.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Gagal menyimpan nama usaha.");
    } finally {
      setBusy(false);
    }
  }

  async function saveContact() {
    if (shopPhone.trim().length > 30 || shopAddress.trim().length > 240) {
      setMessage("Nomor telepon maksimal 30 karakter dan alamat maksimal 240 karakter.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const result = await apiFetch<ApiResponse<{ phone: string | null; address: string | null }>>("/api/business-profile/contact", {
        method: "PATCH",
        body: JSON.stringify({ phone: shopPhone.trim(), address: shopAddress.trim() })
      });
      if (!result.ok || !result.data.data) throw new Error(result.data.message || "Gagal menyimpan kontak usaha.");
      const savedPhone = result.data.data.phone?.trim() || null;
      const savedAddress = result.data.data.address?.trim() || null;
      onContactSaved({ phone: savedPhone, address: savedAddress });
      const missingContact = [!savedPhone ? "nomor telepon" : "", !savedAddress ? "alamat usaha" : ""].filter(Boolean);
      setMessage(missingContact.length
        ? "Data kontak disimpan, tetapi " + missingContact.join(" dan ") + " masih kosong. Isi data tersebut agar checklist profil usaha tercentang."
        : "Alamat dan nomor telepon toko berhasil disimpan.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Gagal menyimpan kontak usaha.");
    } finally {
      setBusy(false);
    }
  }

  async function upload(file?: File) {
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setMessage("Format logo harus PNG, JPG, atau WebP.");
      return;
    }
    if (file.size < 1 || file.size > 1024 * 1024) {
      setMessage("Ukuran logo harus lebih dari 0 dan maksimal 1 MB.");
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
      onLogoSaved(result.data.data.logo_url);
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
      onLogoSaved(null);
      setPreview(null);
      if (inputRef.current) inputRef.current.value = "";
      setMessage("Logo usaha berhasil dihapus.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Gagal menghapus logo.");
    } finally {
      setBusy(false);
    }
  }


  async function uploadQris(file?: File) {
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) { setMessage("Format foto QRIS harus PNG, JPG, atau WebP."); return; }
    if (file.size < 1 || file.size > 1024 * 1024) { setMessage("Ukuran foto QRIS harus lebih dari 0 dan maksimal 1 MB."); return; }
    setBusy(true); setMessage("");
    setQrisDetectionMessage("");
    void detectQrisFromFile(file).then(result => {
      if (result.status === "found") {
        setQrisText(result.payload);
        setQrisDetectionMessage("Teks QRIS terbaca otomatis dari foto — periksa nama toko di bawah lalu klik Simpan QRIS.");
      } else if (result.status === "unsupported") {
        setQrisDetectionMessage("Browser ini belum mendukung baca QR otomatis. Foto QRIS statis tetap tersimpan. Untuk QRIS Dinamis, scan dengan Google Lens atau Kamera iPhone lalu tempel teksnya di kolom bawah.");
      } else if (result.status === "invalid") {
        setQrisDetectionMessage(result.error + " Coba foto yang lebih jelas/utuh atau tempel teks 000201... secara manual.");
      } else {
        setQrisDetectionMessage("QRIS belum ditemukan. Coba foto yang lebih jelas dan utuh, atau tempel teks 000201... secara manual.");
      }
    }).catch(() => setQrisDetectionMessage("Pembacaan otomatis gagal. Foto QRIS statis tetap dapat disimpan; tempel teks 000201... secara manual bila diperlukan."));
    const form = new FormData(); form.append("qris_image", file);
    try {
      const result = await apiFetch<ApiResponse<{ qris_image_url: string }>>("/api/business-profile/qris-image", { method: "POST", body: form });
      if (!result.ok || !result.data.data?.qris_image_url) throw new Error(result.data.message || "Gagal menyimpan foto QRIS.");
      onQrisSaved({ qris_image_url: result.data.data.qris_image_url, qris_payload: qrisPayload });
      setQrisPreview(null); if (qrisInputRef.current) qrisInputRef.current.value = "";
      setMessage("Foto QRIS berhasil disimpan.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Gagal menyimpan foto QRIS."); }
    finally { setBusy(false); }
  }
  async function removeQrisImage() {
    setBusy(true); setMessage("");
    try {
      const result = await apiFetch<ApiResponse<{ qris_image_url: null }>>("/api/business-profile/qris-image", { method: "DELETE" });
      if (!result.ok) throw new Error(result.data.message || "Gagal menghapus foto QRIS.");
      onQrisSaved({ qris_image_url: null, qris_payload: qrisPayload }); setQrisPreview(null);
      if (qrisInputRef.current) qrisInputRef.current.value = "";
      setMessage("Foto QRIS berhasil dihapus.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Gagal menghapus foto QRIS."); }
    finally { setBusy(false); }
  }
  async function saveQrisPayload(next: string | null) {
    setBusy(true); setMessage("");
    try {
      const result = await apiFetch<ApiResponse<{ qris_payload: string | null; merchant_name: string | null; merchant_city: string | null }>>("/api/business-profile/qris-payload", {
        method: "PATCH", body: JSON.stringify({ qris_payload: next })
      });
      if (!result.ok || !result.data.data) throw new Error(result.data.message || "Gagal menyimpan payload QRIS.");
      setQrisText(result.data.data.qris_payload ?? "");
      onQrisSaved({ qris_image_url: qrisImageUrl, qris_payload: result.data.data.qris_payload });
      setMessage(next ? "Payload QRIS valid berhasil disimpan." : "Payload QRIS berhasil dihapus.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Gagal menyimpan payload QRIS."); }
    finally { setBusy(false); }
  }
  return <details className="rounded-2xl border border-slate-200 bg-white shadow-sm">
    <summary className="cursor-pointer list-none px-4 py-3 text-sm font-bold text-slate-900">
      Profil & identitas usaha
      <span className="ml-2 text-xs font-normal text-slate-500">Khusus Pemilik</span>
    </summary>
    <div className="space-y-4 border-t border-slate-100 p-4">
      <section className="space-y-2">
        <label htmlFor="business-profile-name" className="block text-sm font-semibold text-slate-800">Nama usaha</label>
        <p className="text-xs text-slate-600">Nama ini tampil di dashboard dan struk. Nama akun pemilik tidak ikut berubah.</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="business-profile-name"
            type="text"
            required
            minLength={2}
            maxLength={120}
            autoComplete="organization"
            value={name}
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:border-[#102b5c] focus:outline-none focus:ring-2 focus:ring-blue-100 disabled:opacity-60"
          />
          <button type="button" disabled={busy || name.trim() === businessName} onClick={() => void saveBusinessName()} className="min-h-11 rounded-xl bg-[#102b5c] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#183c78] disabled:opacity-50">
            {busy ? "Menyimpan..." : "Simpan nama"}
          </button>
        </div>
      </section>
      <section className="space-y-3 border-t border-slate-100 pt-4">
        <h3 className="text-sm font-semibold text-slate-800">Identitas kontak toko</h3>
        <label className="block space-y-1"><span className="text-sm font-semibold text-slate-800">Nomor WA / Telepon Toko</span><input type="tel" maxLength={30} autoComplete="tel" value={shopPhone} disabled={busy} onChange={event=>setShopPhone(event.target.value)} placeholder="08xxxxxxxxxx" className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900"/></label>
        <label className="block space-y-1"><span className="text-sm font-semibold text-slate-800">Alamat Toko</span><textarea maxLength={240} rows={2} autoComplete="street-address" value={shopAddress} disabled={busy} onChange={event=>setShopAddress(event.target.value)} placeholder="Alamat lengkap toko" className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900"/></label>
        <button type="button" disabled={busy || (shopPhone.trim()===(phone??"") && shopAddress.trim()===(address??""))} onClick={()=>void saveContact()} className="min-h-11 rounded-xl border border-[#102b5c] px-4 py-2.5 text-sm font-semibold text-[#102b5c] disabled:opacity-50">{busy?"Menyimpan...":"Simpan kontak toko"}</button>
      </section>
      <section className="space-y-3 border-t border-slate-100 pt-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-800">Logo pada struk</h3>
          <p className="mt-1 text-xs text-slate-600">Logo dicetak di bagian atas struk transaksi. Gunakan PNG, JPG, atau WebP maksimal 1 MB.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {(preview || logoUrl) ? <img src={preview || logoUrl || undefined} alt="Pratinjau logo usaha" className="h-16 max-w-40 rounded-lg border border-slate-200 bg-white p-2 object-contain" /> : <div className="grid h-16 w-28 place-items-center rounded-lg border border-dashed border-slate-300 text-xs text-slate-400">Belum ada logo</div>}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => inputRef.current?.click()} className="min-h-11 rounded-xl bg-[#102b5c] px-3 py-2 text-sm font-semibold text-white hover:bg-[#183c78] disabled:opacity-50">Pilih logo</button>
            {preview && <><button type="button" disabled={busy} onClick={() => { setPreview(null); if (inputRef.current) inputRef.current.value = ""; setMessage(""); }} className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Batal</button><button type="button" disabled={busy} onClick={() => void upload(inputRef.current?.files?.[0])} className="min-h-11 rounded-xl bg-[#102b5c] px-4 py-2 text-sm font-semibold text-white hover:bg-[#183c78] disabled:opacity-50">{busy ? "Menyimpan..." : "Simpan logo"}</button></>}
            {logoUrl && !preview && <button type="button" disabled={busy} onClick={() => void removeLogo()} className="rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 disabled:opacity-50">Hapus logo</button>}
          </div>
        </div>
        <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label="Pilih file logo usaha" onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (!file) { setPreview(null); return; }
          if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size < 1 || file.size > 1024 * 1024) {
            setPreview(null);
            setMessage(file.size > 1024 * 1024 ? "Ukuran logo maksimal 1 MB." : "Format logo harus PNG, JPG, atau WebP.");
            event.currentTarget.value = "";
            return;
          }
          setMessage("");
          setPreview(URL.createObjectURL(file));
        }} />
      </section>
      {message && (message.includes("berhasil") || message.includes("tersimpan") ? <ActionFeedback title="Profil usaha tersimpan" description={message} onClose={()=>setMessage("")}/> : <p role="status" aria-live="polite" className="text-xs text-slate-600">{message}</p>)}

      <section className="space-y-3 border-t border-slate-100 pt-4"><div><h3 className="text-sm font-semibold text-slate-800">QRIS Toko (Pembayaran Non-Tunai)</h3><p className="mt-1 text-xs leading-5 text-slate-600">Unggah foto QRIS toko Anda — kode QRIS terbaca otomatis di Android Chrome, Edge, dan Chrome Desktop (kecuali Safari iOS & Firefox).</p></div><div className="flex flex-wrap items-center gap-3">{qrisPreview||qrisImageUrl?<img src={qrisPreview||qrisImageUrl||undefined} alt="Foto QRIS toko" referrerPolicy="no-referrer" className="max-h-48 max-w-full rounded-xl border border-slate-200 bg-white p-2 object-contain"/>:<div className="grid h-28 w-40 place-items-center rounded-xl border border-dashed border-slate-300 text-xs text-slate-400">Belum ada foto QRIS</div>}<div className="flex flex-wrap gap-2"><input ref={qrisInputRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={event=>{const file=event.target.files?.[0];if(!file)return;if(!["image/png","image/jpeg","image/webp"].includes(file.type)||file.size<1||file.size>1024*1024){setMessage(file.size>1024*1024?"Ukuran foto QRIS maksimal 1 MB.":"Format foto QRIS harus PNG, JPG, atau WebP.");event.currentTarget.value="";return;}if(qrisPreview)URL.revokeObjectURL(qrisPreview);setQrisPreview(URL.createObjectURL(file));void uploadQris(file);}}/><button type="button" disabled={busy} onClick={()=>qrisInputRef.current?.click()} className="min-h-11 rounded-xl bg-[#102b5c] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">Unggah foto QRIS</button><button type="button" disabled={busy} onClick={()=>{if(!isQrCameraScanSupported()){setQrisDetectionMessage("Browser belum mendukung pemindaian QR otomatis. Tempel teks QRIS secara manual.");return;}setQrisScanOpen(true);}} className="min-h-11 rounded-xl border border-[#102b5c] px-3 py-2 text-sm font-semibold text-[#102b5c] disabled:opacity-50">Scan QRIS via Kamera</button>{qrisImageUrl&&<button type="button" disabled={busy} onClick={()=>void removeQrisImage()} className="min-h-11 rounded-xl border border-rose-300 px-3 py-2 text-sm font-semibold text-rose-700 disabled:opacity-50">Hapus foto</button>}</div></div>{qrisDetectionMessage&&<p role="status" aria-live="polite" className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs leading-5 text-sky-900">{qrisDetectionMessage}</p>}{qrisParsed?.valid&&<div className="space-y-2 rounded-xl border border-teal-200 bg-teal-50 p-3"><p className="text-sm font-bold text-teal-950">✓ QRIS Dinamis siap dipakai di kasir</p><p className="text-sm text-slate-800">Merchant: <strong>{qrisParsed.merchantName||"Tidak tercantum"}</strong> · Kota: <strong>{qrisParsed.merchantCity||"Tidak tercantum"}</strong></p><p className="text-xs leading-5 text-slate-600">Nama & kota merchant mengikuti akun QRIS Anda (tidak harus sama persis dengan nama nota toko). Pastikan akun ini benar milik Anda.</p></div>}{showManualQrisInput&&<label className="block space-y-1"><span className="text-sm font-semibold text-slate-800">Teks QRIS manual (EMVCo)</span><textarea rows={4} maxLength={1000} value={qrisText} disabled={busy} onChange={event=>setQrisText(event.target.value)} placeholder="000201..." className="w-full rounded-lg border border-slate-300 px-3 py-2.5 font-mono text-xs text-slate-900"/></label>}{qrisText.trim()&&!qrisParsed?.valid&&<p role="alert" className="text-xs text-rose-700">{qrisParsed?.error||"Payload QRIS tidak valid."}</p>}<div className="flex flex-wrap gap-2"><button type="button" disabled={busy||!qrisParsed?.valid} onClick={()=>void saveQrisPayload(qrisText.trim())} className="min-h-11 rounded-xl bg-[#102b5c] px-4 text-sm font-semibold text-white disabled:opacity-50">Simpan QRIS</button>{qrisPayload&&<button type="button" disabled={busy} onClick={()=>{setQrisText("");void saveQrisPayload(null);}} className="min-h-11 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-700 disabled:opacity-50">Hapus QRIS</button>}</div></section>
      <section className="space-y-3 border-t border-slate-100 pt-4">
        <div><h3 className="text-sm font-semibold text-slate-800">Rekening &amp; E-Wallet Toko (Untuk Tagihan Pelanggan)</h3><p className="text-xs text-slate-600">Informasi ini disertakan pada pengingat WhatsApp Buku Piutang. Maksimal 10 akun.</p></div>
        {accounts.map((account,index)=><div key={account.id} className="grid gap-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs font-semibold">Jenis<select className="w-full rounded-lg border border-slate-300 p-2 text-sm" value={account.type} disabled={busy} onChange={e=>setAccounts(items=>items.map((item,i)=>i===index?{...item,type:e.target.value as PaymentAccount["type"]}:item))}><option value="BANK">Bank</option><option value="EWALLET">E-Wallet</option></select></label>
          <label className="space-y-1 text-xs font-semibold">Provider<input required maxLength={50} className="w-full rounded-lg border border-slate-300 p-2 text-sm" value={account.provider} disabled={busy} onChange={e=>setAccounts(items=>items.map((item,i)=>i===index?{...item,provider:e.target.value}:item))}/></label>
          <label className="space-y-1 text-xs font-semibold">Nomor rekening / akun<input required minLength={3} maxLength={50} className="w-full rounded-lg border border-slate-300 p-2 text-sm" value={account.account_number} disabled={busy} onChange={e=>setAccounts(items=>items.map((item,i)=>i===index?{...item,account_number:e.target.value}:item))}/></label>
          <label className="space-y-1 text-xs font-semibold">Atas nama<input required maxLength={100} className="w-full rounded-lg border border-slate-300 p-2 text-sm" value={account.account_name} disabled={busy} onChange={e=>setAccounts(items=>items.map((item,i)=>i===index?{...item,account_name:e.target.value}:item))}/></label>
          <div className="flex items-center justify-between sm:col-span-2"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={account.active} disabled={busy} onChange={e=>setAccounts(items=>items.map((item,i)=>i===index?{...item,active:e.target.checked}:item))}/>Aktif</label><button type="button" disabled={busy} onClick={()=>setAccounts(items=>items.filter((_,i)=>i!==index))} className="text-sm font-semibold text-rose-700">Hapus</button></div>
        </div>)}
        <button type="button" disabled={busy||accounts.length>=10} onClick={()=>setAccounts(items=>[...items,{id:crypto.randomUUID(),type:"BANK",provider:"",account_number:"",account_name:"",active:true}])} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold disabled:opacity-50">+ Tambah rekening / e-wallet</button>
        <label className="block space-y-1"><span className="text-sm font-semibold text-slate-800">Catatan pembayaran (opsional)</span><textarea rows={3} maxLength={500} value={paymentNoteText} disabled={busy} onChange={e=>setPaymentNoteText(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" placeholder="Contoh: Cantumkan nomor nota pada berita transfer."/></label>
        <button type="button" disabled={busy} onClick={()=>void savePaymentInfo()} className="min-h-11 rounded-xl bg-[#102b5c] px-4 text-sm font-semibold text-white disabled:opacity-50">{busy?"Menyimpan...":"Simpan informasi pembayaran"}</button>
      </section>
      <BarcodeScanner open={qrisScanOpen} onClose={()=>setQrisScanOpen(false)} formats={["qr_code"]} title="Scan QRIS via Kamera" hint="Arahkan kamera ke QRIS sampai seluruh kode terlihat." onDetected={value=>{const normalized=value.trim();const parsed=parseQris(normalized);if(normalized.startsWith("000201")&&parsed.valid){setQrisText(normalized);setQrisDetectionMessage("QRIS terbaca dari kamera — periksa nama toko di bawah lalu klik Simpan QRIS.");}else{setQrisDetectionMessage(parsed.error||"QR terbaca, tetapi bukan payload QRIS EMVCo yang valid. Scan QRIS yang benar atau tempel teks 000201... secara manual.");}}}/>
    </div>
  </details>;
}
