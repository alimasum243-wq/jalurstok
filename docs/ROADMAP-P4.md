# Roadmap P4 — JalurStok

## Prinsip utama

Roadmap P4 adalah backlog bersyarat (*demand-driven*), bukan komitmen bahwa seluruh fitur akan dibangun. Pengembangan hanya dimulai ketika ada kebutuhan nyata dan permintaan eksplisit dari pengguna atau klien berbayar.

JalurStok harus tetap menjadi aplikasi operasional toko yang ringan, mudah dipahami dengan bahasa sehari-hari, nyaman digunakan di HP, dan tidak berkembang menjadi ERP penuh seperti Odoo. Prioritas utama tetap kestabilan alur operasional harian.

Tidak ada fitur P4 yang diaktifkan atau dibangun hanya karena tercantum dalam dokumen ini.

## Prioritas P4 dan pemicu implementasi

| Prioritas | Fitur | Pemicu implementasi |
|---|---|---|
| P4.1 | Pencarian dan pagination server-side di Kasir | Katalog toko mencapai sekitar 1.000–3.000 SKU dan pengguna mengalami pencarian atau pemuatan katalog yang lambat. |
| P4.2 | Cetak label harga / barcode produk (PDF ukuran stiker) | Pengguna berbayar membutuhkan label harga atau barcode untuk produk dan rak toko. |
| P4.3 | Ekspor PDF Laporan Laba Usaha Bulanan | Pengguna berbayar membutuhkan laporan bulanan yang rapi, siap dicetak, atau dibagikan selain format CSV. |
| P4.4 | Parkir / draft keranjang sementara di browser | Kasir perlu menunda sementara keranjang yang belum menjadi transaksi, lalu melanjutkannya kembali. |
| P4.5 | Modul bisnis opsional terpisah: konsinyasi toko mitra, Hutang Supplier (AP), atau Piutang Pelanggan (Kasbon) | Hanya jika ada permintaan eksplisit dari klien berbayar untuk kebutuhan tersebut dan entitlement paket terpisah telah ditentukan. Ketiganya bukan bagian dari alur inti maupun backlog default. |

## Batasan implementasi

### P4.1 — Pencarian dan pagination server-side di Kasir

- Pencarian katalog dan pagination dilakukan di server; browser tidak perlu memuat seluruh katalog sekaligus.
- Gunakan batas ukuran halaman yang terkontrol, pencarian dengan debounce, serta respons API yang konsisten.
- Untuk katalog sekitar 1.000–3.000 SKU, pencarian teks sebaiknya didukung indeks trigram PostgreSQL (pg_trgm) atau strategi indeks setara yang sesuai dengan pola pencarian, agar pencarian tetap cepat dan nyaman di HP.
- Evaluasi query dan indeks berdasarkan pola pencarian nyata. Jangan menambah indeks atau mengubah skema database tanpa kebutuhan yang terukur.
- Pertahankan alur checkout, validasi harga, perhitungan transaksi, dan kontrak API yang sudah stabil.

### P4.2 — Cetak label harga / barcode produk

- Sediakan PDF dengan ukuran stiker yang sesuai kebutuhan cetak, termasuk pilihan tata letak beberapa label per lembar bila diperlukan.
- Informasi minimum: nama produk, harga jual, dan barcode jika tersedia.
- Pastikan ukuran, jarak, dan keterbacaan barcode sesuai untuk hasil cetak fisik.
- Gunakan kemampuan PDF dan barcode yang sudah tersedia jika memadai; hindari dependensi besar yang tidak diperlukan.
- Fitur ini hanya untuk pencetakan label, bukan perubahan alur inventaris atau transaksi.

### P4.3 — Ekspor PDF Laporan Laba Usaha Bulanan

- Sediakan laporan per bulan dengan identitas usaha, periode laporan, ringkasan angka, tabel yang mudah dibaca, tanggal cetak, dan nomor halaman bila diperlukan.
- Sajikan penjualan, modal, laba kotor, serta komponen biaya yang memang sudah tersedia dan tercatat dalam sistem.
- Sumber angka dan aturan perhitungan harus sama dengan laporan/ekspor CSV yang berlaku. Jangan membuat rumus laba terpisah yang dapat menghasilkan angka berbeda.
- Nyatakan dengan jelas jika suatu komponen belum dicatat atau tidak tersedia; jangan mengarang nilai.
- Format PDF harus nyaman dibaca di HP, dicetak, dan dibagikan.

### P4.4 — Parkir / draft keranjang sementara di browser

- Draft hanya menyimpan keranjang sementara yang belum menjadi transaksi. Draft bukan checkout offline dan bukan transaksi penjualan.
- Penyimpanan di localStorage wajib di-scope menggunakan gabungan tenant_id + user_id + location_id. Draft dari tenant, akun pengguna, atau lokasi berbeda tidak boleh tercampur, termasuk ketika satu perangkat dipakai bergantian.
- Saat draft dipulihkan, aplikasi wajib meminta atau memvalidasi ulang harga jual serta stok terbaru dari server untuk setiap produk. Data harga dan stok yang tersimpan di browser tidak boleh dianggap sebagai sumber kebenaran.
- Jika produk sudah tidak aktif, harga berubah, atau stok tidak mencukupi, tampilkan kondisi terbaru dan minta kasir menyesuaikan keranjang sebelum melanjutkan.
- Draft tidak boleh mengurangi stok, membuat jurnal, membuat nomor nota, atau memicu proses checkout sampai transaksi benar-benar disimpan melalui alur online yang berlaku.
- Sediakan tindakan yang jelas untuk melanjutkan atau menghapus draft. Jangan menyebut fitur ini sebagai mode offline.

### P4.5 — Modul bisnis opsional terpisah

- Konsinyasi toko mitra, Hutang Supplier (AP), dan Piutang Pelanggan (Kasbon) adalah tiga modul opsional yang terpisah. Ketiganya bukan bagian dari alur inti JalurStok dan bukan backlog default yang otomatis dikerjakan.
- Modul hanya boleh dibuka setelah ada permintaan eksplisit dari klien berbayar untuk kebutuhan yang bersangkutan.
- Setiap modul wajib memiliki entitlement paket tersendiri. Modul harus tersembunyi dan tidak dapat diakses oleh tenant yang tidak memiliki entitlement tersebut.
- Jangan mengaktifkan menu, endpoint, proses, atau tampilan modul untuk semua tenant secara default.
- Sebelum implementasi, definisikan ruang lingkup, hak akses, dampak terhadap stok dan laporan, serta kebutuhan pencatatan dan audit secara terpisah.
- Jangan menggabungkan modul-modul ini ke alur Kasir, pembelian, atau laporan inti tanpa desain dan persetujuan kebutuhan yang eksplisit.

## Aturan produk

1. Jangan membangun fitur P4 hanya karena secara teknis memungkinkan. Harus ada masalah nyata dan permintaan dari pengguna berbayar.
2. Jangan mengaktifkan fitur P4 secara default untuk semua paket atau tenant.
3. Jangan menambah migrasi database sebelum kebutuhan data dan dampaknya jelas.
4. Utamakan penggunaan ulang komponen dan dependensi yang sudah tersedia; jaga ukuran aplikasi dan beban perangkat tetap ringan.
5. Pertahankan bahasa toko sehari-hari, navigasi sederhana, dan pengalaman mobile-first.
6. Jangan mengubah kontrak API, perhitungan transaksi, atau alur operasional yang sudah stabil tanpa kebutuhan dan pengujian yang jelas.
7. Hutang Supplier (AP) dan Piutang Pelanggan (Kasbon) bukan bagian dari alur inti maupun backlog default. Konsinyasi toko mitra juga bukan fitur default. Ketiganya hanya dapat dipertimbangkan berdasarkan permintaan eksplisit klien berbayar, dengan entitlement paket terpisah dan akses tersembunyi bagi tenant lain.
8. Jangan memasukkan tutup kasir, diskon, atau kompleksitas ERP lain ke roadmap maupun implementasi P4 tanpa permintaan terpisah yang eksplisit.

## Kriteria sebelum mulai pengerjaan

Sebuah item P4 hanya boleh masuk implementasi jika seluruh kriteria berikut terpenuhi:

- Ada permintaan eksplisit dan kebutuhan nyata dari pengguna atau klien berbayar.
- Masalah yang hendak diselesaikan dan manfaatnya dapat dijelaskan dengan jelas.
- Ruang lingkup, pengguna sasaran, entitlement paket, serta tenant yang boleh mengakses fitur telah ditentukan.
- Dampak terhadap data, stok, harga, transaksi, laporan, keamanan, dan audit telah ditinjau sesuai konteks fitur.
- Kriteria penerimaan dan rencana pengujian telah ditetapkan, termasuk pengujian akses tenant yang tidak memiliki entitlement.
- Solusi tetap ringan, mudah digunakan di HP, dan tidak mengganggu alur operasional yang sudah stabil.
- Perubahan database atau dependensi baru hanya dilakukan jika benar-benar diperlukan dan telah dibatasi ruang lingkupnya.

## Keputusan arsitektur

P4 berstatus **backlog bersyarat (*demand-driven*) dan feature freeze** sampai terdapat permintaan nyata yang memenuhi kriteria di atas. Pencantuman item di dokumen ini tidak berarti fitur sudah tersedia, sedang dikerjakan, atau otomatis masuk ke paket mana pun.

Fokus pengembangan JalurStok tetap pada kestabilan operasional harian: Kasir, Stok, Setoran Sales, Laporan, keamanan dan isolasi data tenant, serta pengalaman penggunaan yang cepat dan nyaman di HP. Fitur tambahan hanya dibuka secara selektif berdasarkan kebutuhan berbayar yang tervalidasi.
