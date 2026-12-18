import {
  ArrowRight,
  Barcode,
  Check,
  ClipboardList,
  Package,
  ShoppingCart,
  Truck,
  Wifi,
  Zap,
} from "lucide-react";

interface LandingPageProps {
  onLogin: () => void;
  onRegister: () => void;
}

const benefits = [
  {
    icon: ShoppingCart,
    title: "Penjualan lebih praktis",
    description:
      "Catat transaksi kasir dengan alur yang sederhana dan informasi harga yang lebih tertata.",
    accent: "bg-blue-50 text-[#1a3f7a]",
  },
  {
    icon: Package,
    title: "Stok lebih terpantau",
    description:
      "Kelola produk dan pantau persediaan berdasarkan gudang atau lokasi usaha.",
    accent: "bg-emerald-50 text-[#0D9488]",
  },
  {
    icon: Truck,
    title: "Aktivitas Sales lebih jelas",
    description:
      "Hubungkan aktivitas penjualan Sales Kanvas dengan pengelolaan stok usaha.",
    accent: "bg-cyan-50 text-cyan-800",
  },
];

const features = [
  {
    icon: ShoppingCart,
    title: "Kasir & transaksi",
    description:
      "Catat penjualan tunai, transfer, dan QRIS. Kelola harga pelanggan dengan lebih teratur.",
    accent: "bg-blue-50 text-[#1a3f7a]",
  },
  {
    icon: Barcode,
    title: "Produk & barcode",
    description:
      "Temukan produk melalui katalog dan barcode untuk membantu mempercepat pekerjaan.",
    accent: "bg-emerald-50 text-[#0D9488]",
  },
  {
    icon: Package,
    title: "Gudang & persediaan",
    description:
      "Pantau stok di setiap lokasi dan kelola perpindahan barang antar lokasi usaha.",
    accent: "bg-cyan-50 text-cyan-800",
  },
  {
    icon: ClipboardList,
    title: "Sales Kanvas",
    description:
      "Bantu tim Sales mencatat aktivitas penjualan dan mengelola barang yang dibawa.",
    accent: "bg-teal-50 text-[#0D9488]",
  },
];

const steps = [
  {
    number: "01",
    icon: ClipboardList,
    title: "Daftarkan usaha",
    description: "Buat akun usaha dan lengkapi informasi dasar.",
  },
  {
    number: "02",
    icon: Package,
    title: "Masukkan produk",
    description: "Mulai susun katalog dan data persediaan usaha.",
  },
  {
    number: "03",
    icon: Zap,
    title: "Mulai operasional",
    description: "Gunakan kasir, gudang, dan fitur Sales sesuai kebutuhan.",
  },
];

const plans = [
  {
    name: "Starter Toko",
    price: "Rp99.000",
    period: "/ bulan",
    description: "Untuk toko yang ingin kasir dan stok lebih tertata.",
    points: ["1 gudang atau toko", "Kasir dan transaksi", "Pengelolaan stok dasar"],
    featured: false,
  },
  {
    name: "Bisnis & Sales Kanvas",
    price: "Rp229.000",
    period: "/ bulan",
    description: "Untuk usaha dengan tim Sales dan beberapa titik penjualan.",
    points: ["Hingga 3 toko atau Sales", "Transfer stok antar tim", "Pemantauan aktivitas Sales"],
    featured: true,
  },
  {
    name: "Grosir Multi-Gudang",
    price: "Rp449.000",
    period: "/ bulan",
    description: "Untuk grosir dengan kebutuhan banyak gudang dan lokasi.",
    points: ["Hingga 3 gudang", "Hingga 10 toko atau Sales", "Transfer stok antar lokasi"],
    featured: false,
  },
];

export default function LandingPage({ onLogin, onRegister }: LandingPageProps) {
  return (
    <div className="min-h-screen overflow-hidden bg-white text-slate-800">
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur">
        <nav
          aria-label="Navigasi utama"
          className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8"
        >
          <a href="/" aria-label="JalurStok, beranda" className="shrink-0">
            <img
              src="/logo/jalurstok-logo-tagline.svg"
              alt="JalurStok — Satu Aplikasi untuk Usaha Anda"
              className="h-10 w-auto max-w-[190px] object-contain sm:h-12"
            />
          </a>
          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={onLogin}
              className="rounded-xl px-3 py-2.5 text-sm font-semibold text-[#102b5c] transition hover:bg-slate-100 sm:px-4"
            >
              Masuk
            </button>
            <button
              type="button"
              onClick={onRegister}
              className="rounded-xl bg-[#102b5c] px-3 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-[#1a3f7a] sm:px-5 sm:text-sm"
            >
              Daftar Trial 14 Hari
            </button>
          </div>
        </nav>
      </header>

      <main>
        <section className="relative isolate overflow-hidden bg-gradient-to-br from-slate-50 via-white to-emerald-50">
          <div className="pointer-events-none absolute -right-24 -top-28 -z-10 h-80 w-80 rounded-full bg-emerald-100/60 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-32 -left-24 -z-10 h-80 w-80 rounded-full bg-blue-100/50 blur-3xl" />
          <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 py-14 sm:px-6 sm:py-20 lg:grid-cols-[1.05fr_.95fr] lg:gap-14 lg:px-8 lg:py-24">
            <div className="max-w-2xl">
              <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-white px-3 py-2 text-xs font-bold text-[#0D9488] shadow-sm sm:text-sm">
                <span className="h-2 w-2 rounded-full bg-[#10B981]" />
                Satu aplikasi untuk operasional usaha
              </div>
              <h1 className="text-4xl font-extrabold leading-[1.12] tracking-tight text-[#102b5c] sm:text-5xl lg:text-6xl">
                Kasir, Gudang, dan Sales Kanvas{" "}
                <span className="text-[#0D9488]">dalam Satu Alur.</span>
              </h1>
              <p className="mt-5 text-lg font-bold leading-8 text-[#0D9488] sm:text-xl">
                Usaha lebih tertata. Stok lebih terpantau. Penjualan lebih mudah dikelola.
              </p>
              <p className="mt-3 max-w-xl text-base leading-8 text-slate-600 sm:text-lg">
                Kelola produk, transaksi, persediaan, dan aktivitas penjualan dari satu tempat.
                JalurStok dirancang sederhana, ringan, dan nyaman digunakan melalui HP maupun
                laptop.
              </p>
              <p className="mt-3 inline-flex items-start gap-2 text-sm leading-6 text-slate-500">
                <Wifi size={17} className="mt-0.5 shrink-0 text-[#0D9488]" />
                JalurStok bekerja secara online. Pastikan perangkat terhubung ke internet saat
                menggunakannya.
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <button
                  type="button"
                  onClick={onRegister}
                  className="inline-flex min-h-14 items-center justify-center gap-2 rounded-xl bg-[#0D9488] px-6 py-3 text-base font-bold text-white shadow-lg shadow-emerald-900/15 transition duration-200 hover:-translate-y-0.5 hover:bg-[#0f766e] hover:shadow-xl focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200"
                >
                  Mulai Gratis 14 Hari <ArrowRight size={19} />
                </button>
                <button
                  type="button"
                  onClick={onLogin}
                  className="inline-flex min-h-14 items-center justify-center rounded-xl border border-slate-300 bg-white px-6 py-3 text-base font-bold text-[#102b5c] transition hover:border-[#102b5c] hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-100"
                >
                  Masuk ke Akun
                </button>
              </div>
              <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm font-medium text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <Check size={16} className="text-[#0D9488]" /> Gratis 14 hari
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Check size={16} className="text-[#0D9488]" /> Tanpa kartu kredit
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Check size={16} className="text-[#0D9488]" /> HP dan laptop
                </span>
              </div>
            </div>

            <div className="relative mx-auto w-full max-w-xl">
              <div className="absolute -inset-5 rounded-[2rem] bg-gradient-to-br from-blue-100 to-emerald-100 opacity-80 blur-2xl" />
              <div className="relative overflow-hidden rounded-[1.75rem] border border-slate-200 bg-white shadow-2xl shadow-[#102b5c]/10">
                <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4 sm:px-6">
                  <div className="flex items-center gap-3">
                    <img src="/logo/jalurstok-icon.svg" alt="" className="h-9 w-9" />
                    <div>
                      <p className="text-xs font-semibold text-slate-500">Ringkasan operasional</p>
                      <p className="mt-0.5 text-base font-extrabold text-[#102b5c] sm:text-lg">
                        Gambaran usaha Anda
                      </p>
                    </div>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700">
                    <span className="h-2 w-2 rounded-full bg-emerald-500" />
                    Online
                  </span>
                </div>
                <div className="space-y-4 bg-gradient-to-b from-slate-50/80 to-white p-4 sm:p-6">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-2xl border border-blue-100 bg-white p-4 shadow-sm">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-[#1a3f7a]">
                        <ShoppingCart size={21} />
                      </div>
                      <p className="mt-4 text-xs font-medium text-slate-500">Kasir & penjualan</p>
                      <p className="mt-1 text-sm font-extrabold text-[#102b5c] sm:text-base">
                        Transaksi tertata
                      </p>
                    </div>
                    <div className="rounded-2xl border border-emerald-100 bg-white p-4 shadow-sm">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-[#0D9488]">
                        <Package size={21} />
                      </div>
                      <p className="mt-4 text-xs font-medium text-slate-500">Stok per lokasi</p>
                      <p className="mt-1 text-sm font-extrabold text-[#102b5c] sm:text-base">
                        Mudah dipantau
                      </p>
                    </div>
                    <div className="rounded-2xl border border-cyan-100 bg-white p-4 shadow-sm">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-50 text-cyan-800">
                        <Barcode size={21} />
                      </div>
                      <p className="mt-4 text-xs font-medium text-slate-500">Katalog produk</p>
                      <p className="mt-1 text-sm font-extrabold text-[#102b5c] sm:text-base">
                        Cari lebih mudah
                      </p>
                    </div>
                    <div className="rounded-2xl border border-teal-100 bg-white p-4 shadow-sm">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-[#0D9488]">
                        <Truck size={21} />
                      </div>
                      <p className="mt-4 text-xs font-medium text-slate-500">Sales Kanvas</p>
                      <p className="mt-1 text-sm font-extrabold text-[#102b5c] sm:text-base">
                        Aktivitas terarah
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-3 rounded-xl bg-[#102b5c] px-4 py-3 text-white">
                    <span className="text-xs font-medium text-blue-100 sm:text-sm">
                      Satu alur untuk operasional usaha
                    </span>
                    <span className="shrink-0 text-xs font-bold text-emerald-300">JalurStok</span>
                  </div>
                  <p className="text-center text-[11px] font-medium text-slate-400">
                    Ilustrasi fitur JalurStok
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-xs font-extrabold uppercase tracking-[.18em] text-[#0D9488]">
              Manfaat untuk usaha
            </p>
            <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-[#102b5c] sm:text-4xl">
              Lebih mudah mengelola kegiatan harian.
            </h2>
            <p className="mt-4 text-sm leading-7 text-slate-600 sm:text-base">
              Informasi penting usaha tersusun dalam satu aplikasi, sehingga pekerjaan harian
              terasa lebih terarah.
            </p>
          </div>
          <div className="mt-10 grid gap-4 md:grid-cols-3">
            {benefits.map(({ icon: Icon, title, description, accent }) => (
              <article
                key={title}
                className="group rounded-2xl border border-slate-200 bg-white p-6 shadow-sm transition duration-200 hover:-translate-y-1 hover:border-emerald-200 hover:shadow-lg"
              >
                <div className={`flex h-12 w-12 items-center justify-center rounded-2xl ${accent} transition duration-200 group-hover:scale-105`}>
                  <Icon size={23} />
                </div>
                <h3 className="mt-5 text-lg font-extrabold text-[#102b5c]">{title}</h3>
                <p className="mt-3 text-sm leading-7 text-slate-600">{description}</p>
              </article>
            ))}
          </div>
        </section>

        <section id="fitur" className="scroll-mt-24 bg-slate-50 px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
          <div className="mx-auto max-w-7xl">
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-xs font-extrabold uppercase tracking-[.18em] text-[#0D9488]">
                Fitur utama
              </p>
              <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-[#102b5c] sm:text-4xl">
                Semua yang dibutuhkan toko, tanpa kerumitan.
              </h2>
              <p className="mt-4 text-sm leading-7 text-slate-600 sm:text-base">
                Alur kerja yang saling terhubung untuk kasir, pengelola gudang, pemilik usaha,
                dan tim Sales.
              </p>
            </div>
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {features.map(({ icon: Icon, title, description, accent }) => (
                <article
                  key={title}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition duration-200 hover:-translate-y-1 hover:shadow-lg sm:p-6"
                >
                  <div className={`flex h-12 w-12 items-center justify-center rounded-xl ${accent}`}>
                    <Icon size={23} />
                  </div>
                  <h3 className="mt-5 text-base font-extrabold leading-6 text-[#102b5c]">{title}</h3>
                  <p className="mt-3 text-sm leading-6 text-slate-600">{description}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-xs font-extrabold uppercase tracking-[.18em] text-[#0D9488]">
              Mulai dengan mudah
            </p>
            <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-[#102b5c] sm:text-4xl">
              Tiga langkah untuk mulai lebih tertata.
            </h2>
            <p className="mt-4 text-sm leading-7 text-slate-600 sm:text-base">
              Tidak perlu memulai semuanya sekaligus. Siapkan data usaha, lalu gunakan fitur
              sesuai kebutuhan.
            </p>
          </div>
          <ol className="mt-10 grid gap-4 md:grid-cols-3">
            {steps.map(({ number, icon: Icon, title, description }) => (
              <li
                key={number}
                className="relative rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-extrabold tracking-widest text-[#0D9488]">
                    LANGKAH {number}
                  </span>
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-[#0D9488]">
                    <Icon size={22} />
                  </div>
                </div>
                <h3 className="mt-5 text-lg font-extrabold text-[#102b5c]">{title}</h3>
                <p className="mt-2 text-sm leading-7 text-slate-600">{description}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="paket" className="scroll-mt-24 bg-slate-50 px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
          <div className="mx-auto max-w-7xl">
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-xs font-extrabold uppercase tracking-[.18em] text-[#0D9488]">
                Paket berlangganan
              </p>
              <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-[#102b5c] sm:text-4xl">
                Mulai dari kebutuhan usaha Anda.
              </h2>
              <p className="mt-4 text-sm leading-7 text-slate-600 sm:text-base">
                Coba kebutuhan utama selama 14 hari penuh sebelum memilih paket.
              </p>
            </div>
            <div className="mt-10 grid items-stretch gap-5 lg:grid-cols-3">
              {plans.map((plan) => (
                <article
                  key={plan.name}
                  className={`relative flex flex-col rounded-2xl border bg-white p-6 shadow-sm ${plan.featured ? "border-[#0D9488] ring-2 ring-[#0D9488]/15" : "border-slate-200"}`}
                >
                  {plan.featured && (
                    <span className="absolute -top-3 left-6 rounded-full bg-[#0D9488] px-3 py-1 text-[11px] font-extrabold text-white">
                      Untuk tim Sales
                    </span>
                  )}
                  <h3 className="text-lg font-extrabold text-[#102b5c]">{plan.name}</h3>
                  <p className="mt-2 min-h-10 text-sm leading-5 text-slate-500">{plan.description}</p>
                  <p className="mt-5">
                    <span className="text-3xl font-extrabold tracking-tight text-[#102b5c] tabular-nums">
                      {plan.price}
                    </span>
                    <span className="text-xs text-slate-500"> {plan.period}</span>
                  </p>
                  <ul className="mt-6 flex-1 space-y-3 border-t border-slate-100 pt-5">
                    {plan.points.map((point) => (
                      <li key={point} className="flex items-start gap-2 text-sm text-slate-600">
                        <Check size={17} className="mt-0.5 shrink-0 text-[#0D9488]" />
                        {point}
                      </li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    onClick={onRegister}
                    className={`mt-7 min-h-11 w-full rounded-xl px-4 py-3 text-sm font-bold transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-100 ${plan.featured ? "bg-[#102b5c] text-white hover:bg-[#1a3f7a]" : "border border-slate-300 text-[#102b5c] hover:bg-slate-50"}`}
                  >
                    Mulai Trial 14 Hari
                  </button>
                </article>
              ))}
            </div>
            <div className="mt-8 rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-6 text-center">
              <p className="text-base font-extrabold text-[#065f46]">
                14 hari gratis penuh. Tanpa kartu kredit.
              </p>
              <p className="mt-1 text-sm leading-6 text-emerald-800">
                Daftar dan kenali alur JalurStok sebelum menentukan paket berlangganan.
              </p>
              <button
                type="button"
                onClick={onRegister}
                className="mt-4 inline-flex min-h-12 items-center gap-2 rounded-xl bg-[#0D9488] px-5 py-3 text-sm font-bold text-white transition hover:-translate-y-0.5 hover:bg-[#0f766e]"
              >
                Daftar Trial Gratis <ArrowRight size={17} />
              </button>
            </div>
          </div>
        </section>
      </main>

      <footer className="bg-[#102b5c] px-4 py-8 text-white sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-7xl flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <img
              src="/logo/jalurstok-logo-tagline.svg"
              alt="JalurStok — Satu Aplikasi untuk Usaha Anda"
              className="h-10 w-auto max-w-[180px] brightness-0 invert"
            />
            <p className="mt-2 text-xs text-blue-100">
              jalurstok.my.id · © {new Date().getFullYear()} JalurStok. Hak cipta dilindungi.
            </p>
          </div>
          <nav
            aria-label="Tautan footer"
            className="flex flex-wrap gap-x-5 gap-y-2 text-sm font-semibold text-blue-100"
          >
            <button type="button" onClick={onLogin} className="hover:text-white">
              Masuk
            </button>
            <button type="button" onClick={onRegister} className="hover:text-white">
              Daftar Trial
            </button>
            <a href="#fitur" className="hover:text-white">
              Fitur
            </a>
            <a href="#paket" className="hover:text-white">
              Paket
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
