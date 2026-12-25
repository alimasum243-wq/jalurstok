# JalurStok

<p align="center">
  <strong>POS & Manajemen Stok untuk Bisnis Retail Indonesia</strong>
  <br />
  Kelola penjualan, persediaan, dan operasional toko dalam satu platform.
  <br /><br />
  <a href="https://jalurstok.my.id">Website</a> ·
  <a href="https://jalurstok.my.id/admin">Superadmin</a> ·
  <a href="https://github.com/alimasum243-wq/jalurstok/issues">Laporkan masalah</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/React-18-149ECA?logo=react&logoColor=white" alt="React 18" />
  <img src="https://img.shields.io/badge/TypeScript-5%2B-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Supabase-Backend-3FCF8E?logo=supabase&logoColor=white" alt="Supabase" />
  <img src="https://img.shields.io/badge/Cloudflare-Workers%20%26%20Pages-F38020?logo=cloudflare&logoColor=white" alt="Cloudflare" />
</p>

---

## Tentang JalurStok

**JalurStok** adalah aplikasi SaaS untuk membantu pemilik toko dan tim operasional mengelola aktivitas retail sehari-hari. Fokus produk mencakup transaksi kasir, pengelolaan persediaan, dan operasional bisnis dengan dukungan arsitektur multi-tenant.

🌐 **Akses aplikasi:** [jalurstok.my.id](https://jalurstok.my.id)

## Fitur utama

| Modul | Kegunaan |
| --- | --- |
| **Kasir / POS** | Mencatat transaksi penjualan toko. |
| **Persediaan** | Mengelola data barang dan aktivitas stok. |
| **Sales Canvas** | Mendukung alur kerja penjualan oleh tim sales. |
| **Akun & akses** | Memisahkan akses pengguna dan administrator platform. |
| **Multi-tenant** | Menyiapkan isolasi data antar bisnis. |
| **Sinkronisasi online** | Kasir, gudang, dan Sales menggunakan data operasional terbaru melalui API terpusat. |

> Ketersediaan fitur dapat berbeda sesuai tahap pengembangan dan konfigurasi akun.

## Teknologi

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS.
- **Backend API:** Hono, TypeScript, Cloudflare Workers.
- **Database & Auth:** Supabase (PostgreSQL dan Supabase Auth).
- **Model operasional:** Online-only; transaksi dan perubahan stok diproses melalui API.
- **Deployment:** Cloudflare Pages dan Cloudflare Workers.
- **Quality checks:** TypeScript typecheck dan Node.js test runner.

## Struktur repository

```text
jalurstok/
├── apps/
│   ├── api/              # Backend API berbasis Cloudflare Workers
│   └── web/              # Aplikasi web React
├── docs/
│   └── SUPERADMIN.md     # Panduan akses platform superadmin
├── supabase/
│   └── migrations/       # Skema dan perubahan database
├── package.json          # Workspace dan perintah utama
└── package-lock.json
```

## Menjalankan secara lokal

### Persyaratan

- Node.js 20 atau lebih baru
- npm
- Project Supabase untuk konfigurasi backend dan autentikasi
- Akun Cloudflare untuk menjalankan API melalui Wrangler

### Instalasi

```bash
git clone https://github.com/alimasum243-wq/jalurstok.git
cd jalurstok
npm install
```

### Menjalankan aplikasi web

```bash
npm run dev:web
```

### Menjalankan API

```bash
npm run dev:api
```

Konfigurasikan environment variables dan binding lokal sesuai kebutuhan aplikasi sebelum menjalankan layanan. **Jangan commit file `.env`, access token, service-role key, atau kredensial produksi.**

## Pemeriksaan kualitas

Jalankan dari root repository:

```bash
npm run typecheck:web
npm run typecheck:api
npm test
npm run build:web
```

## Dokumentasi

- [Dokumentasi](docs/README.md)
- [Panduan Platform Superadmin](docs/SUPERADMIN.md)
- [Website JalurStok](https://jalurstok.my.id)
- [Issues & pelaporan bug](https://github.com/alimasum243-wq/jalurstok/issues)

## Keamanan

Jika menemukan kerentanan keamanan, jangan publikasikan detail eksploitasi di issue terbuka. Laporkan secara privat kepada maintainer repository.

## Status proyek

JalurStok sedang dalam pengembangan aktif. Struktur, fitur, dan konfigurasi dapat berubah mengikuti rilis berikutnya.


## Self-Hosting

JalurStok dapat dijalankan dengan biaya infrastruktur **$0/bulan** pada kuota gratis Cloudflare Workers/Pages dan Supabase Free. Batas kuota, kebijakan penggunaan, dan biaya layanan pihak ketiga tetap mengikuti ketentuan penyedia.

**Stack:** React + Vite di Cloudflare Pages, Hono API di Cloudflare Workers, serta PostgreSQL/Auth dari Supabase.

1. Fork repository dan siapkan project Supabase baru khusus development/demo.
2. Isi environment variables berdasarkan konfigurasi frontend, API, Wrangler, dan workflow CI. Simpan nilainya hanya di dashboard Cloudflare/Supabase atau file lokal yang diabaikan Git.
3. Terapkan migrasi berurutan hanya pada project milik sendiri setelah meninjau setiap file.
4. Jalankan npm ci, npm run dev:web, dan npm run dev:api untuk pengembangan lokal.
5. Gunakan supabase/seed-demo.sql hanya pada database lokal/demo yang dapat dibuang; jangan jalankan pada Production.

Jangan commit SUPABASE_SERVICE_ROLE_KEY, token Cloudflare, access token, atau kredensial lain ke repository, frontend, issue, maupun log.

---

<p align="center">
  <strong>JalurStok</strong><br />
  Operasional toko lebih tertata.
</p>