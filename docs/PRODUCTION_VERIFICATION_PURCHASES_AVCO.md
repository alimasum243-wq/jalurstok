# Verifikasi produksi — Pembelian Ringan & HPP AVCO

**Peringatan:** file migrasi ini belum boleh dijalankan otomatis ke produksi. PR harus direview, lalu migrasi diterapkan secara terpisah setelah persetujuan eksplisit.

1. Pastikan deployment API yang memanggil `process_stock_purchase` belum diaktifkan sebelum migrasi tersedia.
2. Jalankan seluruh isi `supabase/verification/20261219150000_lightweight_purchases_avco_verify.sql` pada SQL Editor Supabase produksi setelah migrasi disetujui dan diterapkan.
3. Pastikan tiga tabel tersedia, RLS aktif, policy tenant scoped, dan tidak ada privilege tabel langsung untuk `PUBLIC`, `anon`, atau `authenticated`.
4. Pastikan RPC SECURITY DEFINER, `search_path = ''`, hanya dapat dieksekusi `service_role`; `anon`, `authenticated`, dan PUBLIC harus false.
5. Uji di tenant uji terlebih dahulu: pembelian dengan harga kosong tidak mengubah HPP; harga beli positif mengubah HPP AVCO; satuan beli dikonversi ke satuan dasar; stok dan ledger tercatat atomik; role/lokasi/produk/tenant lain ditolak.
6. Bandingkan `transaction_items.cost_price_snapshot` sebelum dan sesudah. Migrasi tidak melakukan backfill maupun update snapshot transaksi historis.

Tidak ada Hutang Supplier/AP, jatuh tempo, jurnal akuntansi, diskon, atau kasbon dalam blok ini.
