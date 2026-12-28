# UX Audit — Source Review

Audit ini adalah review statis atas source branch PR #162. Catatan di bawah membedakan pola yang memang terlihat di kode dari kualitas runtime yang hanya dapat dinilai saat aplikasi berjalan.

## Loading state

- Komponen lintas halaman menyediakan `SkeletonBlock` dengan `role="status"` dan label `Memuat`.
- `OwnerDashboard`, `OwnerAnalyticsView`, dan `ReconciliationView` menggunakan skeleton pada area pemuatan.
- `DataTable` memiliki state `loading` berupa overlay indikator; implementasi pemanggil tetap perlu menjaga status awal dan refresh secara konsisten.
- `App.tsx` menampilkan branded loader saat memeriksa sesi dan saat lazy-loaded view disiapkan.

## Empty dan error state

- `EmptyState` menyediakan pola judul, deskripsi, dan action opsional; digunakan antara lain pada rekonsiliasi.
- Error form dan request umumnya memakai `role="alert"`; status sukses memakai `role="status"` atau notifikasi toast.
- Audit statis menunjukkan beberapa halaman memiliki pesan kosong spesifik pada daftar tanpa data. Perlu pemeriksaan manual untuk memastikan setiap tabel/list punya empty state yang jelas, bukan hanya area kosong.
- Beberapa request sekunder dapat gagal terpisah dari request utama; UI sebaiknya menjelaskan kegagalan parsial dan menyediakan aksi muat ulang.

## Aksesibilitas

- Dialog `Modal` dan `Drawer` memakai `role="dialog"`, `aria-modal`, label, fokus awal, focus trap, Escape, dan pemulihan fokus.
- Navigasi desktop menggunakan `aria-label`; item aktif memakai `aria-current="page"`. Segmented tabs memakai `aria-pressed`.
- Form barcode menyediakan label tombol kamera; input pencarian tabel memiliki `aria-label`; header tabel menggunakan `scope="col"` dan `aria-sort`.
- Status error/sukses memakai live region melalui `role="alert"`, `role="status"`, atau `aria-live`.
- Perlu pengujian keyboard aktual untuk urutan fokus, kontras, nama accessible, dan interaksi drawer/modal di viewport sempit; keberadaan atribut saja tidak membuktikan aksesibilitas menyeluruh.

## Target sentuh dan layout

- Komponen dasar menggunakan `min-h-11` (44px) untuk tombol/input utama; CSS global menerapkan tinggi minimum 44px pada button di layar maksimum 640px.
- Tabel desktop memakai overflow horizontal dan dapat berubah menjadi kartu pada mobile.
- Modal berubah menjadi bottom sheet pada mobile; Drawer berubah menjadi panel sisi pada desktop.
- Tetap audit elemen kecil yang memiliki kelas khusus sendiri, ikon-only controls, chip filter, dan tombol dalam daftar karena tidak semua kontrol otomatis mengikuti tinggi global.

## Konsistensi label

- Pertahankan istilah **Dashboard**, **Pengguna**, dan **Dilakukan oleh** sesuai konteks; label aktor audit tidak boleh tertukar dengan label entitas pengguna.
- Pastikan label menu dan judul halaman konsisten, terutama Riwayat Aktivitas, Rekonsiliasi Kas, Stok & Setoran Sales, Buku Piutang, dan Buku Utang Supplier.
- Periksa konsistensi istilah HPP/Harga Modal dan penjelasan aksesnya pada form produk serta koreksi HPP.

## Pengujian runtime di Staging

Pemeriksaan source code tidak dapat membuktikan hasil visual, perilaku scroll, overflow saat runtime, kecepatan halaman, maupun pelanggaran aksesibilitas pada DOM aktual. Pengujian tersebut dijalankan melalui workflow manual:

`.github/workflows/ui-audit-staging.yml`

Workflow menjalankan Playwright untuk viewport desktop/mobile, audit aksesibilitas dengan `axe-core`, serta Lighthouse untuk metrik performance, accessibility, dan best practices pada target **Staging**. Workflow ini memiliki guard untuk mencegah target Production; hasil audit aktual harus dibaca dari artifact/run yang dihasilkan. Dokumen ini tidak menyatakan bahwa audit Staging telah dijalankan atau lulus hanya berdasarkan review source.
