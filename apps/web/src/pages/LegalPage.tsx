import { ArrowLeft } from "lucide-react";

type LegalPageProps = { type: "privacy" | "terms"; onBack: () => void };
const supportUrl = "https://wa.me/6285777792792";
function MessageCircleIcon({ size = 16 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg>;
}


export default function LegalPage({ type, onBack }: LegalPageProps) {
  const privacy = type === "privacy";
  return <main className="min-h-screen bg-slate-50 px-3 py-5 sm:px-4 sm:py-8 text-slate-800 sm:py-12">
    <article className="mx-auto max-w-3xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 p-5 sm:p-7">
        <img src="/logo/jalurstok-logo-tagline.svg" alt="JalurStok — Stok Terlacak, Usaha Tenang." className="h-auto w-44 max-w-full"/>
        <button type="button" onClick={onBack} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-js-navy"><ArrowLeft size={16}/>Kembali ke Beranda</button>
      </header>
      <div className="space-y-5 p-4 sm:space-y-6 sm:p-8">
        <div><p className="text-xs font-bold uppercase tracking-widest text-js-teal-ink">JalurStok</p><h1 className="mt-2 text-2xl font-extrabold text-js-navy sm:text-3xl">{privacy ? "Kebijakan Privasi" : "Syarat & Ketentuan"}</h1><p className="mt-2 text-sm text-slate-500">Berlaku sejak 21 Desember 2026 · Terakhir diperbarui 21 Desember 2026</p></div>
        {privacy ? <>
          <section className="space-y-2"><h2 className="text-lg font-bold text-js-navy">1. Informasi yang diproses</h2><p className="text-sm leading-7 text-slate-600">JalurStok memproses informasi akun (nama, email, dan nomor kontak), profil usaha, data persediaan, transaksi, serta aktivitas penggunaan yang diperlukan untuk menyediakan layanan. Informasi perangkat terakhir dicatat secara ringkas sebagai HP, Tablet, atau PC beserta waktu aktivitas.</p></section>
          <section className="space-y-2"><h2 className="text-lg font-bold text-js-navy">2. Tujuan penggunaan</h2><p className="text-sm leading-7 text-slate-600">Data digunakan untuk menjalankan fitur kasir dan stok, mengelola akun dan langganan, menjaga keamanan, membantu pemulihan akun, serta menyediakan dukungan teknis. Data tidak dijual kepada pihak lain.</p></section>
          <section className="space-y-2"><h2 className="text-lg font-bold text-js-navy">3. Penyimpanan dan keamanan</h2><p className="text-sm leading-7 text-slate-600">JalurStok menerapkan pembatasan akses berdasarkan peran, isolasi data antar-usaha, koneksi terenkripsi, dan pencatatan aktivitas keamanan. Pengguna bertanggung jawab menjaga kerahasiaan kredensial dan perangkat yang digunakan.</p></section>
          <section className="space-y-2"><h2 className="text-lg font-bold text-js-navy">4. Akses administrator platform</h2><p className="text-sm leading-7 text-slate-600">Untuk dukungan pelanggan, penagihan, dan pemeliharaan layanan, administrator platform dapat mengakses ringkasan operasional usaha, termasuk jumlah usaha, status langganan, serta ringkasan omzet dan laba. Akses ini dibatasi sesuai kebutuhan operasional dan dicatat dalam log audit agar aktivitas administrator dapat ditelusuri. Administrator tidak memerlukan akses rutin ke rincian transaksi individual untuk melihat ringkasan tersebut.</p></section>
          <section className="space-y-2"><h2 className="text-lg font-bold text-js-navy">5. Hak dan permintaan pengguna</h2><p className="text-sm leading-7 text-slate-600">Pemilik usaha dapat meminta koreksi informasi akun atau mengajukan pertanyaan mengenai pemrosesan data melalui kanal bantuan resmi. Data tertentu dapat dipertahankan selama diperlukan untuk kewajiban operasional, keamanan, atau hukum.</p></section>
        </> : <>
          <section className="space-y-2"><h2 className="text-lg font-bold text-js-navy">1. Penggunaan layanan</h2><p className="text-sm leading-7 text-slate-600">JalurStok menyediakan perangkat lunak berbasis web untuk membantu pengelolaan kasir, persediaan, gudang, dan aktivitas penjualan. Pengguna wajib memberikan informasi pendaftaran yang benar dan menggunakan layanan sesuai hukum yang berlaku.</p></section>
          <section className="space-y-2"><h2 className="text-lg font-bold text-js-navy">2. Trial dan paket</h2><p className="text-sm leading-7 text-slate-600">Masa uji coba berlangsung 14 hari. Paket dan harga yang ditampilkan pada halaman publik menjadi acuan penawaran saat pendaftaran; fitur dan batas penggunaan mengikuti paket yang dipilih. Perubahan paket atau masa aktif dilakukan melalui kanal resmi.</p></section>
          <section className="space-y-2"><h2 className="text-lg font-bold text-js-navy">3. Tanggung jawab pengguna</h2><p className="text-sm leading-7 text-slate-600">Pengguna bertanggung jawab atas ketepatan data yang dimasukkan, pengaturan hak akses staf, keamanan kata sandi, serta pencadangan informasi bisnis penting. Jangan membagikan akses akun kepada pihak yang tidak berwenang.</p></section>
          <section className="space-y-2"><h2 className="text-lg font-bold text-js-navy">4. Masa aktif dan pembatasan akses</h2><p className="text-sm leading-7 text-slate-600">Jika masa aktif berakhir, akun dapat beralih ke mode hanya-baca sampai langganan diperpanjang atau diaktifkan kembali. JalurStok dapat membatasi akses apabila ditemukan penyalahgunaan, risiko keamanan, atau pelanggaran ketentuan.</p></section>
          <section className="space-y-2"><h2 className="text-lg font-bold text-js-navy">5. Ketersediaan layanan</h2><p className="text-sm leading-7 text-slate-600">Layanan membutuhkan koneksi internet dan dapat mengalami pemeliharaan atau gangguan dari penyedia infrastruktur. JalurStok berupaya menjaga ketersediaan dan keamanan layanan secara wajar.</p></section>
        </>}
        <section className="rounded-2xl bg-slate-50 p-4"><h2 className="font-bold text-js-navy">Kontak bantuan resmi</h2><p className="mt-1 text-sm text-slate-600">WhatsApp: 085777792792</p><a href={supportUrl} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl bg-js-teal-ink px-4 text-sm font-bold text-white hover:bg-js-teal-ink/90"><MessageCircleIcon size={17}/>WhatsApp Bantuan</a></section>
      </div>
    </article>
  </main>;
}
