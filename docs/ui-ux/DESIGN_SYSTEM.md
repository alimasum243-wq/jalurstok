# Design System

Referensi implementasi utama: `apps/web/src/index.css` dan `apps/web/src/components/ui.tsx`. Token di bawah adalah nilai yang ditemukan pada source, bukan spesifikasi desain eksternal.

## Warna dan tema

| Token / penggunaan | Nilai |
| --- | --- |
| `--color-js-navy` | `#102B5C` |
| `--color-js-navy-deep` | `#0B1F44` |
| `--color-js-teal` | `#0D9488` |
| `--color-js-emerald` | `#10B981` |
| `--color-js-canvas` | `#f3f6fa` |
| Latar flow surface | `#f8fbfd` |
| Teks / border netral | Tailwind `slate` |
| Status | Tailwind `emerald`, `amber`, `rose`, `sky` |

Root menetapkan `color-scheme: light only`; tidak ada tema gelap. Warna brand digunakan pada navigasi aktif, judul, tombol primer, dan fokus input. Warna status membedakan sukses, peringatan, bahaya, dan informasi.

## Tipografi dan angka

- Font utama: `"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif`.
- Judul halaman menggunakan bobot tebal dan warna navy; label/eyebrow memakai ukuran kecil dan tracking lebar.
- Konten tabel dan nilai finansial menggunakan ukuran ringkas; nilai kuantitatif sebaiknya memakai `tabular-nums`.
- Format mata uang dan angka menggunakan locale `id-ID`; tanggal operasional yang dihitung di dashboard menggunakan zona waktu `Asia/Jakarta`.

## Utility CSS dan motion

- Tailwind CSS dimuat dari `@import "tailwindcss"`; token brand diekspos melalui `@theme`.
- `.js-flow-surface` memberi latar halus berupa radial gradient teal dan pola diagonal.
- `.js-success-enter`, `.js-check-pop`, `.js-logo-breathe`, dan `.js-loader-runner` menangani animasi sukses/brand/loader.
- Semua animasi tersebut dinonaktifkan pada `prefers-reduced-motion: reduce`.
- Pada breakpoint maksimum 640px, elemen `button` diberi `min-height: 44px`.

## Inventaris komponen dasar

Sumber: `apps/web/src/components/ui.tsx`.

| Komponen / API | Peran |
| --- | --- |
| `fieldClass` | Kelas standar input: lebar penuh, tinggi minimum, border, fokus, disabled. |
| `Button` | Tombol varian primary, accent, secondary, danger, ghost. |
| `Field`, `Input`, `Select`, `Textarea` | Label, hint, dan kontrol formulir konsisten. |
| `Card` | Kontainer konten dengan border dan shadow ringan. |
| `Modal` | Dialog portal; fokus awal, focus trap, Escape, pemulihan fokus, dan scroll lock. |
| `Drawer` | Dialog panel bawah pada mobile dan panel samping pada desktop; memakai pola aksesibilitas dialog. |
| `SegmentedTabs` | Navigasi pilihan horizontal dengan `aria-pressed` dan label mobile opsional. |
| `PageHeader` | Eyebrow, judul, deskripsi, dan actions responsif. |
| `SkeletonBlock` | Placeholder loading dengan `role="status"` dan label Memuat. |
| `EmptyState` | Tampilan kosong dengan judul, deskripsi, dan action opsional. |
| `Badge` | Status netral, brand, success, warning, danger, info. |
| `StatCard` | Kartu metrik, opsional clickable, angka tabular. |
| `FilterToolbar` | Search, filter, chip aktif, reset. |
| `DataTable` | Sort, pagination, search, hideable columns, mobile card layout, empty/loading. |
| `ToastProvider`, `useToast` | Notifikasi status; error menggunakan `role="alert"`. |

## Pola responsif

- Navigasi desktop menggunakan `DesktopSidebar` mulai breakpoint `lg`; navigasi mobile disediakan oleh shell aplikasi.
- Header, filter, dan action memakai susunan kolom pada layar kecil lalu menjadi baris pada layar lebih lebar.
- Tabel desktop berada di kontainer `overflow-x-auto`; `DataTable` dapat merender kartu mobile melalui `renderMobileCard`.
- Modal pada mobile menjadi bottom sheet (`items-end`, sudut atas membulat); pada desktop menjadi dialog terpusat.
- Drawer pada mobile muncul dari bawah; pada desktop muncul dari sisi kanan.
- Form control dan tombol penting memakai tinggi minimum sekitar 44px (`min-h-11`); target interaksi harus nyaman disentuh dan tidak bergantung pada hover.

## Aturan istilah UI

- Gunakan **Dashboard** secara konsisten untuk layar ringkasan utama; hindari variasi seperti “Dasbor” dalam menu yang sama.
- Gunakan **Pengguna** untuk istilah umum akun/personel di konteks administrasi. Gunakan **Dilakukan oleh** sebagai label kolom aktor pada riwayat aktivitas/audit, bukan “Pengguna” bila yang dimaksud adalah pelaku suatu aksi.
- Gunakan istilah bisnis Indonesia yang konsisten: **Gudang**, **Stok Masuk**, **Transfer Stok**, **Rekonsiliasi Kas**, **Piutang**, **Utang**, dan **Riwayat Aktivitas**.
- Label teknis seperti HPP sebaiknya dijelaskan sebagai Harga Pokok Penjualan bila konteksnya membutuhkan; jangan menampilkan data biaya pada role yang tidak berhak.
