# Verifikasi staging — AVCO, retur, valuasi, dan setoran Sales

**Tujuan:** menguji migrasi `20261219160000_avco_valuation_atomic_sales_deposits.sql`, hardening inbound `20261219170000_harden_inbound_unit_cost_scale.sql`, dan integrasi operasional AVCO/setoran Sales pada staging.

> **Batas lingkungan:** semua skenario mutasi di dokumen ini hanya untuk database dan API staging/sandbox yang memang disiapkan untuk pengujian. Jangan arahkan langkah mutasi, skrip, atau token staging ke produksi. Jangan jalankan migrasi dari dokumen ini. Migrasi diterapkan terpisah ke staging oleh operator yang berwenang.

## 0. Prasyarat dan keselamatan

- [ ] Branch/commit aplikasi staging sudah memuat endpoint yang memanggil `submit_sales_deposit_v1` secara atomik. Endpoint lama yang melakukan query baca-hitung-simpan terpisah tidak dapat membuktikan konkurensi RPC ini.
- [ ] Migrasi `20261219160000_avco_valuation_atomic_sales_deposits.sql` dan `20261219170000_harden_inbound_unit_cost_scale.sql` telah diterapkan **hanya di staging**.
- [ ] Verifikasi read-only pada `supabase/verification/20261219160000_avco_valuation_atomic_sales_deposits_verify.sql` telah dijalankan pada staging. Semua signature ditemukan, atribut fungsi benar, grant benar, dan nilai valuasi cocok.
- [ ] Gunakan tenant uji khusus, akun Owner, Warehouse Admin, Cashier, dan Sales uji, lokasi gudang dan lokasi Sales, serta produk uji. Catat ID tenant, user, lokasi, produk, transaksi, dan item transaksi.
- [ ] Pastikan produk uji tidak digunakan pengguna lain selama tes; catat stok/HPP awal dan siapkan prosedur pembersihan data staging.
- [ ] Sinkronkan jam dan catat waktu dalam UTC serta `Asia/Jakarta`.
- [ ] Jangan gunakan token `service_role` pada browser, terminal bersama, screenshot, log CI, atau tiket. Endpoint staging diuji memakai token akun Sales yang dibatasi.
- [ ] Simpan hasil awal (stok per lokasi, HPP, ledger, omzet, retur, dan setoran) agar perubahan bisa direkonsiliasi.

## 1. Pembelian dan stok masuk AVCO

### 1.1 Baseline dan perhitungan manual

Catat total stok tenant untuk produk uji di seluruh lokasi sebagai (Q_0), HPP awal sebagai (C_0), jumlah masuk dalam satuan dasar sebagai (Q_1), dan biaya per satuan dasar sebagai (C_1).

Rumus pembanding:
[
C_{baru} =
\begin{cases}
\operatorname{round}(C_1,2), & Q_0 \le 0 \\
\operatorname{round}\left(\frac{Q_0 C_0 + Q_1 C_1}{Q_0+Q_1},2\right), & Q_0 > 0
\end{cases}
]

- [ ] Uji pembelian dengan biaya positif. Hitung manual sebelum menyimpan; bandingkan HPP produk setelah transaksi dengan hasil rumus.
- [ ] Uji pembelian tanpa biaya. Stok dan ledger harus bertambah, tetapi HPP tidak berubah.
- [ ] Uji konversi satuan pembelian: contoh conversion_rate 12, beli 2 karton dengan biaya Rp120.000/karton. Harus menambah 24 unit dasar dan memakai biaya dasar Rp10.000/unit untuk AVCO. Bandingkan qty, subtotal, dan HPP secara manual.
- [ ] Uji biaya `unit_cost = 0.001`. Operasi harus ditolak dan tidak boleh meninggalkan perubahan stok, purchase, ledger, atau HPP.
- [ ] Uji stok awal nol: set produk uji dengan total stok nol di tenant staging (melalui fixture yang terkontrol), lalu masukkan 10 unit pada biaya Rp1.234,567. HPP hasil harus Rp1.234,57. Verifikasi cabang `p_old_stock = 0` pada helper `recalculate_weighted_avco`.
- [ ] Ulangi stok masuk biasa dengan biaya per unit dasar yang valid. HPP harus memakai stok seluruh lokasi tenant, bukan hanya lokasi penerima.
- [ ] Pastikan purchase item menyimpan `qty_input`, `use_purchase_unit`, `qty_base`, `unit_cost_base`, dan subtotal yang sesuai; stock ledger harus satu baris per produk dan saldo akhirnya cocok.

**Catatan pemeriksaan wajib (diperbarui setelah PR #71):** sebelumnya overload `process_stock_inbound(..., p_unit_cost NUMERIC)` hanya memeriksa `p_unit_cost <= 0`, sehingga nilai `0.001` berpotensi lolos sebelum pembulatan AVCO. Risiko tersebut telah ditangani oleh migrasi aditif `20261219170000_harden_inbound_unit_cost_scale.sql`: overload 8-arg menolak biaya dengan lebih dari dua angka desimal dan nilai yang menjadi <= 0 setelah pembulatan dua desimal. Produksi telah menerima migrasi tersebut; untuk pengujian staging, pastikan migrasi `20261219170000` juga diterapkan di staging sebelum menjalankan skenario. Dengan kedua migrasi terpasang, `unit_cost = 0.001` harus ditolak pada jalur purchase maupun inbound. Jika masih diterima, tandai **BLOCKER/FAIL**. Dokumen ini tidak menjalankan migrasi.

### 1.2 Validasi dan rollback

- [ ] Uji role yang tidak berwenang, tenant/lokasi/produk lintas tenant, lokasi terkunci, produk nonaktif, jumlah nol/negatif, konversi overflow, dan biaya negatif.
- [ ] Untuk setiap input invalid, pastikan operasi gagal atomik: tidak ada purchase/ledger/stok/HPP parsial.
- [ ] Uji dua pembelian untuk produk sama secara paralel. HPP akhir harus sama dengan perhitungan serial yang benar, stok/ledger tidak hilang, dan tidak ada deadlock.

## 2. Checkout dan retur pembeli

### 2.1 Snapshot HPP dan retur saat stok nol

- [ ] Catat HPP produk sebelum checkout ((C_{sale})); lakukan checkout satu unit dan pastikan `transaction_items.cost_price_snapshot = C_sale`.
- [ ] Habiskan sisa stok produk uji sampai total stok tenant nol melalui checkout staging yang sah.
- [ ] Lakukan retur parsial dari transaksi tadi ke lokasi yang valid. Pastikan stok bertambah kembali dan HPP dipulihkan dengan AVCO menggunakan snapshot HPP asli retur, bukan HPP produk terkini.
- [ ] Bandingkan HPP manual: jika stok awal retur nol, HPP baru harus pembulatan dua desimal dari snapshot biaya retur.
- [ ] Pastikan `customer_return_items.cost_price_snapshot` sama persis dengan snapshot item transaksi asal; transaksi historis tidak ditulis ulang.

### 2.2 Dua retur paralel dengan urutan item terbalik

Siapkan satu transaksi uji berisi setidaknya dua produk berbeda dan item yang belum diretur.

- [ ] Kirim dua retur paralel untuk transaksi yang sama, dengan urutan item JSON berlawanan (A lalu B vs B lalu A). Gunakan jumlah yang tidak melebihi sisa qty.
- [ ] Kedua request harus selesai tanpa deadlock. Jika keduanya mencoba mengembalikan kuantitas item yang sama sehingga melebihi qty tersisa, salah satu boleh ditolak oleh validasi sisa retur; tidak boleh ada over-return.
- [ ] Pastikan urutan lock item deterministik berdasarkan `transaction_item_id`, stok dan ledger konsisten, serta jumlah retur tidak melebihi qty transaksi asal.
- [ ] Ulangi dengan item yang berbeda untuk memastikan tidak ada deadlock saat transaksi bersaing.

### 2.3 Retur lintas hari Jakarta dan omzet/setoran

- [ ] Buat transaksi checkout pada hari Jakarta D (misalnya sebelum tengah malam).
- [ ] Setelah hari berganti ke D+1 di `Asia/Jakarta`, buat retur CASH_REFUND dan NON_CASH_REFUND terhadap transaksi D.
- [ ] Dashboard untuk rentang D tidak boleh mengurangi retur yang dibuat pada D+1; dashboard D+1 harus mencatat pengurangan omzet, COGS, dan metode refund pada hari retur dibuat.
- [ ] Setoran Sales D+1 harus mengurangi penerimaan tunai/non-tunai dengan refund yang dibuat D+1, meskipun transaksi asal terjadi D.
- [ ] Verifikasi batas hari menggunakan timestamp `Asia/Jakarta`, bukan UTC date. Periksa transaksi/retur tepat sebelum dan sesudah pukul 00:00 Jakarta.
- [ ] EXCHANGE tidak boleh dihitung sebagai CASH_REFUND atau NON_CASH_REFUND; verifikasi alur stok barang pengganti terpisah.

## 3. Setoran Sales konkuren

Prasyarat: staging API menggunakan endpoint yang sudah memanggil `submit_sales_deposit_v1`; gunakan akun Sales aktif dengan lokasi penugasan yang cocok. Pastikan belum ada setoran hari itu atau status setoran yang mengizinkan koreksi.

- [ ] Pastikan Sales memiliki transaksi tunai pada tanggal Jakarta hari ini dan nilai setoran uji tidak melebihi penerimaan tunai bersih.
- [ ] Jalankan `scripts/verify-staging-concurrency.mjs` dengan `STAGING_API_URL`, `STAGING_SALES_TOKEN`, `STAGING_DEPOSIT_AMOUNT`, dan persetujuan mutasi staging eksplisit. Lihat instruksi di bagian 6.
- [ ] Dua request dikirim serentak untuk tenant+user+hari Jakarta yang sama dengan jumlah setoran dan payload identik.
- [ ] Hasil yang diharapkan: tepat satu HTTP 201, satu HTTP 409 (konflik setoran sudah dikirim), dan hanya satu baris `sales_deposits` berstatus `PENDING` untuk tenant+Sales+deposit_date tersebut.
- [ ] Ulangi setelah status diubah ke NEEDS_CORRECTION oleh Owner staging: hanya satu request boleh membuat ulang status menjadi PENDING; request paralel kedua harus ditolak.
- [ ] Uji setoran melebihi penerimaan tunai bersih; harus ditolak dan tidak meninggalkan baris setoran baru.
- [ ] Pastikan nilai `sales_total`, `cash_received`, `non_cash_received`, dan `deposit_amount` cocok dengan transaksi dan retur hari Jakarta yang sama.

## 4. Konsistensi omzet, COGS, dan valuasi

Setelah skenario pembelian, checkout, retur, dan setoran selesai:

- [ ] Panggil `owner_dashboard_summary_v1` melalui API Owner staging untuk rentang tanggal yang tepat. RPC signature:
  `owner_dashboard_summary_v1(uuid,timestamptz,timestamptz,timestamptz,timestamptz,timestamptz,timestamptz,boolean)`.
- [ ] Cocokkan `revenue` dengan total transaksi non-void dikurangi refund yang `created_at`-nya berada di rentang laporan.
- [ ] Cocokkan `cogs` dengan jumlah snapshot HPP transaksi dikurangi `cost_price_snapshot * qty` item retur dalam rentang retur. Cocokkan `gross_profit = revenue - cogs`.
- [ ] Cocokkan `payment_cash` dan `payment_non_cash` dengan total pembayaran menurut metode dikurangi refund metode yang sama.
- [ ] Panggil `inventory_valuation_summary_v1` dan bandingkan `total_value`, `sales_value`, `non_sales_value`, serta nilai per lokasi dengan perhitungan manual `SUM(location_stocks.quantity * products.cost_price)`.
- [ ] Pastikan transfer internal hanya memindahkan nilai antar lokasi dan tidak mengubah total valuasi tenant (kecuali ada perubahan HPP yang sah dari transaksi terpisah).
- [ ] Simpan hasil rekonsiliasi, query/output tanpa token/secret, dan bukti tidak ada baris ledger/setoran ganda.

## 5. Kriteria lulus / gagal

Semua syarat berikut wajib terpenuhi sebelum rilis:

- Semua signature fungsi, atribut SECURITY DEFINER/IMMUTABLE, empty search_path, dan privilege sesuai skrip verifikasi read-only.
- Semua perhitungan AVCO cocok dengan kalkulasi manual hingga dua desimal; konversi satuan dan stok awal nol benar.
- Migrasi hardening inbound `20261219170000` telah diterapkan pada database staging yang diuji; `unit_cost = 0.001` ditolak pada purchase **dan** inbound. Bila salah satu jalur menerima, hasil **FAIL/BLOCKER**.
- Snapshot HPP transaksi tidak berubah; retur memulihkan stok dan menghitung AVCO dari snapshot asli.
- Dua retur berurutan item terbalik tidak deadlock dan tidak bisa mengembalikan qty melebihi transaksi.
- Retur lintas hari mengurangi omzet/COGS/refund pada tanggal retur menurut `Asia/Jakarta`.
- Dua setoran Sales konkuren menghasilkan satu PENDING dan satu konflik; tidak ada duplikasi.
- Dashboard, saldo setoran, ledger, dan valuasi dapat direkonsiliasi secara manual.
- Semua data uji berada di staging dan tidak ada akses/mutasi produksi.

## 6. Skrip konkurensi staging (opt-in)

Skrip `scripts/verify-staging-concurrency.mjs` hanya mengirim dua request setoran bersamaan. Skrip **membuat/mengubah data setoran** di staging; jalankan hanya setelah menyiapkan Sales uji, transaksi tunai, dan jumlah setoran yang valid.

Contoh (bash):

```bash
STAGING_API_URL="https://<api-staging-host>" \
STAGING_SALES_TOKEN="<short-lived-sales-access-token>" \
STAGING_DEPOSIT_AMOUNT="10000" \
STAGING_ALLOW_MUTATIONS="YES" \
node scripts/verify-staging-concurrency.mjs
```

- URL wajib persis `https://jalurstok-api-staging.jalurstok.workers.dev` (tanpa port/path); semua host lain ditolak oleh skrip, termasuk domain Production dan host staging yang tidak dikenal.
- Gunakan token Sales staging berumur pendek. Jangan tempel token ke PR, issue, chat, atau log.
- Nilai setoran harus <= penerimaan tunai bersih Sales untuk hari Jakarta saat skrip dijalankan.
- Skrip mengharapkan satu 201 dan satu 409. Jika keduanya sukses, endpoint belum atomik atau guard konkurensinya tidak bekerja.
- Jika URL/path API staging berbeda, atur `STAGING_SALES_DEPOSIT_PATH` ke path endpoint yang telah diverifikasi.
- Jangan menjalankan skrip terhadap produksi. Tidak ada test otomatis CI yang memakai token atau menghubungi staging.

## 7. Bukti dan hasil

Catat tanggal/waktu, commit aplikasi staging, versi migrasi, tenant uji (ID internal), data fixture, hasil tiap checklist, response status, perhitungan manual, dan status akhir PASS/FAIL. Redaksi token, authorization header, service key, data pelanggan, dan informasi tenant lain sebelum membagikan log.

**Tidak ada langkah dalam dokumen ini yang mengizinkan migrasi atau mutasi produksi.**
