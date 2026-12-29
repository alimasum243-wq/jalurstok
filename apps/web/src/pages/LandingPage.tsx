import { useEffect, useState } from "react";
import { ArrowRight, Barcode, Check, FileText, Package, RefreshCw, ShoppingCart, Truck, Zap } from "lucide-react";
import { apiFetch } from "../lib/api";
import InstallAppGuide from "../components/InstallAppGuide";

interface LandingPageProps {
  onLogin: () => void;
  onRegister: (planId?: "STARTER" | "SALES_PRO" | "WHOLESALE") => void;
}

const features = [
  {
    icon: FileText,
    title: "Nota PDF & Struk 80mm",
    description: "Catat pembayaran Tunai dan Non-Tunai dengan perhitungan harga grosir otomatis.",
    accent: "bg-blue-50 text-[#1a3f7a]",
  },
  {
    icon: RefreshCw,
    title: "Sinkronisasi Operasional Real-Time",
    description: "Kasir, gudang, dan tim Sales bekerja dengan data stok terbaru melalui satu alur online yang terhubung.",
    accent: "bg-emerald-50 text-[#0D9488]",
  },
  {
    icon: Truck,
    title: "Gudang Utama, Toko & Stok Sales Terpadu",
    description: "Pantau stok di setiap lokasi dan kelola perpindahan barang antar toko maupun tim Sales.",
    accent: "bg-cyan-50 text-cyan-800",
  },
  {
    icon: Zap,
    title: "Ringan & Hemat Kuota",
    description: "Katalog berbasis teks dan barcode membantu menghemat kuota serta tetap nyaman di HP spek standar.",
    accent: "bg-teal-50 text-[#0D9488]",
  },
];

const fallbackPlans = [
  {
    id: "STARTER" as const,
    name: "Starter Toko",
    priceMonthly: 99000,
    priceYearly: 960000,
    description: "Kelola sendiri",
    points: ["Pemilik + 1 akun Kasir (peran lain terkunci)", "1 gudang, 1 toko", "S.d. 500 produk"],
    featured: false,
  },
  {
    id: "SALES_PRO" as const,
    name: "Bisnis & Sales Kanvas",
    priceMonthly: 229000,
    priceYearly: 2280000,
    description: "Mulai punya tim. Sales Kanvas adalah tim Sales yang membawa Stok Sales sendiri.",
    points: ["Hingga 8 staf (Kasir, Gudang, Sales)", "1 gudang, 3 toko/Sales", "Transfer stok, s.d. 2.500 produk"],
    featured: true,
  },
  {
    id: "WHOLESALE" as const,
    name: "Grosir Multi-Gudang",
    priceMonthly: 449000,
    priceYearly: 4440000,
    description: "Distributor & banyak cabang",
    points: ["Hingga 25 staf", "3 gudang, 10 toko/Sales", "S.d. 10.000 produk"],
    featured: false,
  },
];

type PublicPlan = { id: "STARTER" | "SALES_PRO" | "WHOLESALE"; name: string; price_monthly: number; price_yearly: number; max_warehouses: number; max_sales_or_stores: number; max_staff?: number; max_products?: number; allow_stock_transfer: boolean };
type LandingPlan = (typeof fallbackPlans)[number];
const formatRupiah = (value: number) => "Rp" + Math.round(value).toLocaleString("id-ID");
type PublicPlansResponse = { success: boolean; data: PublicPlan[]; message?: string };

export default function LandingPage({ onLogin, onRegister }: LandingPageProps) {
  const [plans, setPlans] = useState<LandingPlan[]>(fallbackPlans);
  const [billingPeriod, setBillingPeriod] = useState<"yearly" | "monthly">("yearly");
  useEffect(() => {
    let active = true;
    void apiFetch<PublicPlansResponse>("/api/public/plans").then(result => {
      if (!active || !result.ok || !Array.isArray(result.data.data) || result.data.data.length === 0) return;
      const dynamic = result.data.data.flatMap(plan => {
        const fallback = fallbackPlans.find(item => item.id === plan.id);
        if (!fallback) return [];
        const staff = plan.max_staff ?? ({ STARTER: 1, SALES_PRO: 8, WHOLESALE: 25 }[plan.id]);
        const products = plan.max_products ?? ({ STARTER: 500, SALES_PRO: 2500, WHOLESALE: 10000 }[plan.id]);
        const details: Record<PublicPlan["id"], { description: string; points: string[] }> = {
          STARTER: { description: "Pemilik + 1 akun Kasir", points: ["Pemilik + 1 akun Kasir (peran lain terkunci)", "1 gudang, 1 toko", "S.d. " + products.toLocaleString("id-ID") + " produk"] },
          SALES_PRO: { description: "Mulai punya tim", points: ["Hingga " + staff + " staf (Kasir, Gudang, Sales)", "1 gudang, 3 toko/Sales", "Transfer stok, s.d. " + products.toLocaleString("id-ID") + " produk"] },
          WHOLESALE: { description: "Distributor & banyak cabang", points: ["Hingga " + staff + " staf", "3 gudang, 10 toko/Sales", "S.d. " + products.toLocaleString("id-ID") + " produk"] }
        };
        return [{ ...fallback, name: plan.name, priceMonthly: Number(plan.price_monthly), priceYearly: Number(plan.price_yearly ?? fallback.priceYearly),
          description: details[plan.id].description, points: details[plan.id].points }];
      });
      if (active && dynamic.length) setPlans(dynamic);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  return (
    <div className="min-h-screen overflow-hidden bg-white text-slate-800">
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur">
        <nav aria-label="Navigasi utama" className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
          <a href="/" aria-label="JalurStok, beranda" className="shrink-0">
            <img src="/logo/jalurstok-logo.svg" alt="JalurStok" width={478} height={95} className="h-7 w-auto max-w-[140px] object-contain sm:h-8 sm:max-w-[165px]" />
          </a>
          <div className="flex items-center gap-2 sm:gap-3">
            <button type="button" onClick={onLogin} className="rounded-xl px-3 py-2.5 text-sm font-semibold text-[#102b5c] transition hover:bg-slate-100 sm:px-4">Masuk</button>
            <button type="button" onClick={() => onRegister()} className="min-h-10 rounded-xl bg-[#102b5c] px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#1a3f7a] sm:px-5 sm:text-sm"><span className="sm:hidden">Daftar Trial</span><span className="hidden sm:inline">Daftar Trial 14 Hari</span></button>
          </div>
        </nav>
      </header>

      <main>
        <section className="relative isolate overflow-hidden bg-gradient-to-br from-slate-50 via-white to-blue-50">
          <div className="pointer-events-none absolute -right-24 -top-28 -z-10 h-80 w-80 rounded-full bg-emerald-100/60 blur-3xl" />
          <div className="mx-auto grid max-w-7xl items-center gap-10 px-6 py-10 sm:px-6 sm:py-20 lg:grid-cols-[1.1fr_.9fr] lg:gap-14 lg:px-8 lg:py-24">
            <div className="max-w-2xl">
              <p className="mb-4 text-xs font-semibold tracking-wide text-[#0F766E]">Satu aplikasi untuk operasional usaha</p>
              <h1 className="text-[2rem] font-extrabold leading-[1.15] tracking-tight text-balance text-[#102b5c] sm:text-5xl lg:text-6xl">
                Kasir, Gudang, dan Sales Kanvas <span className="text-[#0F766E]">dalam Satu Alur.</span>
              </h1>
              <p className="mt-6 max-w-xl text-[15px] leading-7 text-slate-600 sm:text-lg sm:leading-8">
                Kelola penjualan dan stok tanpa aplikasi yang berat. JalurStok dirancang tetap ringan dan hemat kuota di HP standar dengan koneksi internet aktif.
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <button type="button" onClick={() => onRegister()} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#0F766E] px-6 py-3 text-sm font-bold text-white shadow-lg shadow-emerald-900/10 transition hover:bg-[#115E59]">
                  Mulai Trial Gratis 14 Hari <ArrowRight size={18} />
                </button>
                <button type="button" onClick={onLogin} className="inline-flex min-h-12 items-center justify-center rounded-xl border border-slate-300 bg-white px-6 py-3 text-sm font-bold text-[#102b5c] transition hover:border-[#102b5c] hover:bg-slate-50">
                  Masuk ke Akun
                </button>
              </div>
              <InstallAppGuide />
              <p className="mt-3 text-sm font-medium text-slate-600">Saat mendaftar, Anda dapat memilih paket awal. Rekomendasi: Bisnis &amp; Sales Kanvas.</p>
              <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm font-medium text-slate-600">
                <span className="inline-flex items-center gap-1.5"><Check size={15} className="text-[#0D9488]" /> Gratis 14 hari penuh</span>
                <span className="inline-flex items-center gap-1.5"><Check size={15} className="text-[#0D9488]" /> Tanpa kartu kredit</span>
                <span className="inline-flex items-center gap-1.5"><Check size={15} className="text-[#0D9488]" /> Siap untuk HP standar</span>
              </div>
            </div>

            <div className="relative mx-auto w-full max-w-lg">
              <div className="absolute -inset-5 rounded-[2rem] bg-gradient-to-br from-blue-100 to-emerald-100 opacity-80 blur-2xl" />
              <div className="relative rounded-[1.75rem] border border-slate-200 bg-white p-4 shadow-2xl shadow-[#102b5c]/10 sm:p-6">
                <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                  <div><p className="text-xs font-semibold text-slate-500">Ringkasan operasional</p><p className="mt-1 text-lg font-extrabold text-[#102b5c]">Usaha terkendali</p></div>
                  <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">● Sinkron</span>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-3">
                  <div className="rounded-2xl bg-blue-50 p-4"><ShoppingCart className="text-[#1a3f7a]" size={21}/><p className="mt-4 text-xs font-medium text-slate-500">Kasir & penjualan</p><p className="mt-1 font-bold text-[#102b5c]">Lebih praktis</p></div>
                  <div className="rounded-2xl bg-emerald-50 p-4"><Package className="text-[#0D9488]" size={21}/><p className="mt-4 text-xs font-medium text-slate-500">Stok per lokasi</p><p className="mt-1 font-bold text-[#102b5c]">Lebih terpantau</p></div>
                  <div className="rounded-2xl bg-cyan-50 p-4"><Barcode className="text-cyan-800" size={21}/><p className="mt-4 text-xs font-medium text-slate-500">Katalog barcode</p><p className="mt-1 font-bold text-[#102b5c]">Hemat kuota</p></div>
                  <div className="rounded-2xl bg-teal-50 p-4"><FileText className="text-[#0D9488]" size={21}/><p className="mt-4 text-xs font-medium text-slate-500">Struk 80mm & Faktur A4</p><p className="mt-1 font-bold text-[#102b5c]">Cetak &amp; kirim WA</p></div>
                </div>
                <div className="mt-4 flex items-center justify-between rounded-xl bg-[#102b5c] px-4 py-3 text-white"><span className="text-xs font-medium text-blue-100">Operasional toko lebih ringkas</span><span className="text-xs font-bold text-emerald-300">JalurStok</span></div>
              </div>
            </div>
          </div>
        </section>

        <section id="fitur" className="mx-auto max-w-7xl scroll-mt-24 px-6 py-16 sm:px-6 sm:py-20 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-xs font-extrabold uppercase tracking-[.18em] text-[#0F766E]">Fitur utama</p>
            <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-[#102b5c] sm:text-4xl">Semua yang dibutuhkan toko, tanpa kerumitan.</h2>
            <p className="mt-4 text-sm leading-7 text-slate-600 sm:text-base">Alur kerja yang saling terhubung untuk kasir, pengelola gudang, Pemilik, dan tim Sales.</p>
          </div>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {features.map(({icon:Icon,title,description,accent})=><article key={title} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:-translate-y-1 hover:shadow-lg sm:p-6"><div className={`flex h-12 w-12 items-center justify-center rounded-xl ${accent}`}><Icon size={23}/></div><h3 className="mt-5 text-base font-extrabold leading-6 text-[#102b5c]">{title}</h3><p className="mt-3 text-sm leading-6 text-slate-600">{description}</p></article>)}
          </div>
        </section>

        <section id="paket" className="scroll-mt-24 bg-slate-50 px-6 py-16 sm:px-6 sm:py-20 lg:px-8">
          <div className="mx-auto max-w-7xl">
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-xs font-extrabold uppercase tracking-[.18em] text-[#0F766E]">Paket berlangganan</p>
              <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-[#102b5c] sm:text-4xl">Mulai dari kebutuhan usaha Anda.</h2>
              <p className="mt-4 text-sm leading-7 text-slate-600 sm:text-base">Pilih paket awal saat mendaftar, lalu gunakan seluruh fitur paket tersebut selama 14 hari gratis.</p>
            </div>
            <div className="mx-auto mt-6 max-w-3xl text-center">
              <p className="text-sm font-semibold leading-6 text-[#102b5c]">Harga Pelopor untuk pengguna awal · flat per usaha, bukan per cabang.</p>
              <p className="mt-1 text-sm leading-6 text-slate-600">Selama Trial, dokumen menampilkan watermark POWERED BY JalurStok. Watermark otomatis hilang setelah berlangganan paket berbayar.</p>
              <div className="mt-5 inline-flex w-full max-w-xs rounded-xl border border-slate-200 bg-white p-1 shadow-sm" role="group" aria-label="Periode tagihan">
                <button type="button" aria-pressed={billingPeriod === "yearly"} onClick={() => setBillingPeriod("yearly")} className={`min-h-10 flex-1 rounded-lg px-3 py-2 text-sm font-bold transition ${billingPeriod === "yearly" ? "bg-[#102b5c] text-white shadow-sm" : "text-slate-600 hover:bg-slate-50"}`}>Tahunan</button>
                <button type="button" aria-pressed={billingPeriod === "monthly"} onClick={() => setBillingPeriod("monthly")} className={`min-h-10 flex-1 rounded-lg px-3 py-2 text-sm font-bold transition ${billingPeriod === "monthly" ? "bg-[#102b5c] text-white shadow-sm" : "text-slate-600 hover:bg-slate-50"}`}>Bulanan</button>
              </div>
              <p className="mt-2 text-xs text-slate-500">Harga sudah bersih, tanpa biaya tersembunyi.</p>
            </div>
            <div className="mt-8 grid items-stretch gap-5 lg:grid-cols-3">
              {plans.map(plan=><article key={plan.name} className={`relative flex flex-col rounded-2xl border bg-white p-6 shadow-sm ${plan.featured?"border-[#0D9488] ring-2 ring-[#0D9488]/15":"border-slate-200"}`}>
                {plan.featured&&<span className="absolute -top-3 left-6 rounded-full bg-[#0F766E] px-3 py-1 text-xs font-extrabold text-white">Untuk tim Sales</span>}
                <h3 className="text-lg font-extrabold text-[#102b5c]">{plan.name}</h3>
                <p className="mt-2 min-h-10 text-sm leading-5 text-slate-500">{plan.description}</p>
                <div className="mt-5 lg:min-h-[94px]">
                  {billingPeriod === "yearly" ? <>
                    <p className="text-sm font-semibold text-slate-400 line-through tabular-nums">{formatRupiah(plan.priceMonthly)}</p>
                    <p className="flex flex-wrap items-baseline gap-x-1"><span className="text-3xl font-extrabold tracking-tight text-[#102b5c] tabular-nums">{formatRupiah(Math.round(plan.priceYearly / 12))}</span><span className="text-xs text-slate-500">/ bln</span></p>
                    <p className="mt-1 text-sm text-slate-600">Bayar tahunan {formatRupiah(plan.priceYearly)}</p>
                    {plan.priceMonthly * 12 - plan.priceYearly > 0 && <span className="mt-2 inline-flex rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700">Hemat {formatRupiah(plan.priceMonthly * 12 - plan.priceYearly)}</span>}
                  </> : <>
                    <p className="flex flex-wrap items-baseline gap-x-1"><span className="text-3xl font-extrabold tracking-tight text-[#102b5c] tabular-nums">{formatRupiah(plan.priceMonthly)}</span><span className="text-xs text-slate-500">/ bulan</span></p>
                    <p className="mt-1 text-sm text-slate-600">Tagihan bulanan</p>
                  </>}
                </div>
                {billingPeriod === "yearly" && (plan.id === "SALES_PRO" || plan.id === "WHOLESALE") && <p className="mt-3 rounded-xl bg-emerald-50 px-3 py-2.5 text-xs font-semibold leading-5 text-emerald-800">Gratis bantu impor Excel produk &amp; panduan setup printer</p>}
                <ul className="mt-6 flex-1 space-y-3 border-t border-slate-100 pt-5">{plan.points.map(point=><li key={point} className="flex items-start gap-2 text-sm text-slate-600"><Check size={17} className="mt-0.5 shrink-0 text-[#0D9488]"/>{point}</li>)}</ul>
                <button type="button" onClick={() => onRegister(plan.id)} className={`mt-7 min-h-11 w-full rounded-xl px-4 py-3 text-sm font-bold transition ${plan.featured?"bg-[#102b5c] text-white hover:bg-[#1a3f7a]":"border border-slate-300 text-[#102b5c] hover:bg-slate-50"}`}>Mulai Trial 14 Hari</button>
              </article>)}
            </div>
            <div className="mt-8 rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-5 text-center">
              <p className="text-base font-extrabold text-[#065f46]">14 hari gratis penuh. Tanpa kartu kredit.</p>
              <p className="mt-1 text-sm text-emerald-800">Daftar dan kenali alur JalurStok sebelum menentukan paket berlangganan.</p>
              <button type="button" onClick={() => onRegister()} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#0F766E] px-5 py-3 text-sm font-bold text-white hover:bg-[#115E59]">Daftar Trial Gratis <ArrowRight size={17}/></button>
            </div>
          </div>
        </section>
        <section id="faq" className="mx-auto max-w-5xl scroll-mt-24 px-4 py-16 sm:px-6 sm:py-20">
          <div className="text-center"><p className="text-xs font-extrabold uppercase tracking-[.18em] text-[#0F766E]">Pertanyaan umum</p><h2 className="mt-3 text-3xl font-extrabold text-[#102b5c]">FAQ JalurStok</h2></div>
          <div className="mt-8 space-y-3">
            <details className="group rounded-2xl border border-slate-200 bg-white p-4"><summary className="cursor-pointer list-none font-bold text-[#102b5c]">Apakah trial 14 hari bisa memilih paket?</summary><p className="mt-3 text-sm leading-6 text-slate-600">Ya. Saat mendaftar, Anda dapat memilih Starter Toko, Bisnis & Sales Kanvas, atau Grosir Multi-Gudang.</p></details>
            <details className="group rounded-2xl border border-slate-200 bg-white p-4"><summary className="cursor-pointer list-none font-bold text-[#102b5c]">Apakah bisa mencetak struk 80mm dan PDF?</summary><p className="mt-3 text-sm leading-6 text-slate-600">Bisa. JalurStok mendukung cetak struk thermal 80mm serta pembuatan nota PDF untuk dibagikan.</p></details>
            <details className="group rounded-2xl border border-slate-200 bg-white p-4"><summary className="cursor-pointer list-none font-bold text-[#102b5c]">Apakah perlu instal aplikasi?</summary><p className="mt-3 text-sm leading-6 text-slate-600">Tidak perlu. JalurStok berjalan melalui browser dan dapat dipasang ke layar utama sebagai PWA pada perangkat yang mendukung.</p></details>
            <details className="group rounded-2xl border border-slate-200 bg-white p-4"><summary className="cursor-pointer list-none font-bold text-[#102b5c]">Bagaimana keamanan dan pemisahan data usaha?</summary><p className="mt-3 text-sm leading-6 text-slate-600">Akses dibatasi berdasarkan peran dan data setiap usaha dipisahkan pada sisi server. Gunakan kata sandi kuat dan jangan membagikan akun.</p></details>
            <details className="group rounded-2xl border border-slate-200 bg-white p-4"><summary className="cursor-pointer list-none font-bold text-[#102b5c]">Apa yang terjadi saat masa aktif habis?</summary><p className="mt-3 text-sm leading-6 text-slate-600">Akun beralih ke mode hanya-baca sehingga data tetap dapat dilihat, sementara aktivitas perubahan memerlukan perpanjangan masa aktif.</p></details>
          </div>
        </section>
      </main>

      <footer className="bg-[#102b5c] px-4 py-8 text-white sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-7xl flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div><img src="/logo/jalurstok-logo-tagline-dark.svg" alt="JalurStok — Stok Terlacak, Usaha Tenang." width={541} height={175} className="h-9 w-auto max-w-[160px] object-contain"/><p className="mt-2 text-xs text-blue-100">jalurstok.my.id · © {new Date().getFullYear()} JalurStok. Hak cipta dilindungi.</p></div>
          <nav aria-label="Tautan footer" className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm font-semibold text-blue-100 [&>a]:py-2 [&>button]:py-2 sm:flex sm:flex-wrap sm:items-center sm:gap-x-5"><button type="button" onClick={onLogin} className="hover:text-white">Masuk</button><button type="button" onClick={() => onRegister()} className="hover:text-white">Daftar Trial</button><a href="#fitur" className="hover:text-white">Fitur</a><a href="#paket" className="hover:text-white">Paket</a><a href="/privasi" className="hover:text-white">Kebijakan Privasi</a><a href="/ketentuan" className="hover:text-white">Syarat &amp; Ketentuan</a><a href="https://wa.me/6285777792792" target="_blank" rel="noopener noreferrer" className="hover:text-white">WhatsApp Bantuan</a></nav>
        </div>
      </footer>
    </div>
  );
}
