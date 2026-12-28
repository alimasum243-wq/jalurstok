# Screens and Flows

Dokumen ini merangkum entry point UI dan modul implementasi yang ditemukan pada source. Guard role dan paket bukan sekadar penyembunyian menu: API juga menerapkan pemeriksaan otorisasi. Status read-only dapat menonaktifkan mutasi.

## Publik, autentikasi, legal, dan verifikasi nota

| Area | File utama | Alur |
| --- | --- | --- |
| Landing page | `apps/web/src/pages/LandingPage.tsx` | Beranda publik; membuka login/registrasi dan tautan legal. |
| Auth | `apps/web/src/pages/AuthPage.tsx`, `apps/web/src/App.tsx` | Masuk/daftar, pilihan paket awal, verifikasi email, pemulihan kata sandi. |
| Legal | `apps/web/src/pages/LegalPage.tsx` | Kebijakan Privasi dan Syarat & Ketentuan dengan navigasi kembali. |
| Verifikasi nota | `apps/web/src/pages/ReceiptVerificationPage.tsx` | Lookup nota publik melalui token pada URL. |
| Admin platform | `apps/web/src/pages/AdminPage.tsx` | Login terpisah dan Control Center untuk platform admin. |

## Owner Dashboard, analitik, dan audit

- `apps/web/src/components/OwnerDashboard.tsx`: ringkasan omzet, COGS/HPP agregat, laba, transaksi, tren tujuh hari, produk teratas, pengeluaran, setoran Sales, serta ringkasan piutang/utang bila entitlement tersedia.
- `apps/web/src/components/owner-dashboard/`: bagian dashboard terpisah, termasuk `CashInAndDepositsSection.tsx`, `SalesPerformanceSection.tsx`, `TrendSevenDaysSection.tsx`, `TopProductsSection.tsx`, dan `RecentExpensesSection.tsx`.
- `apps/web/src/components/OwnerAnalyticsView.tsx`: analisis periode 7/30/90 hari, margin, omzet, stok lambat, performa toko dan Sales.
- `apps/web/src/components/AuditLogsView.tsx`: riwayat aktivitas tenant, aktor, ringkasan dan metadata.
- `apps/web/src/components/ReconciliationView.tsx`: owner dapat memilih lokasi dan meninjau rekonsiliasi; cashier dibatasi ke lokasi penugasannya.

## Kasir, POS, transaksi, dan rekonsiliasi

- `apps/web/src/components/PosView.tsx`: katalog produk, keranjang, pelanggan, pembayaran tunai/non-tunai/QRIS, checkout, dan nota.
- `apps/web/src/components/pos/`: katalog produk, modal pelanggan cepat, cetak nota thermal, modal QRIS fullscreen, dan tipe data POS.
- `apps/web/src/components/TransactionsView.tsx`: daftar dan detail riwayat transaksi; akses menu diberikan kepada OWNER, CASHIER, SALES, dan WAREHOUSE_ADMIN.
- `apps/web/src/components/ReconciliationView.tsx`: pencatatan modal awal, kas aktual dan non-tunai aktual; owner meninjau hasil, cashier mengirim rekonsiliasi untuk lokasi yang ditugaskan.
- `apps/web/src/components/ui.tsx`: tabel, toast, modal dan empty state yang digunakan lintas area.

## Gudang, operasional, opname, dan pembelian

- `apps/web/src/components/WarehouseView.tsx`: katalog produk, tambah/edit, stok masuk, transfer, buku mutasi, traceability, dan koreksi HPP.
- `apps/web/src/components/warehouse/`: `ProductFormModal.tsx`, `ProductListSection.tsx`, `InboundStockForm.tsx`, `StockTransferForm.tsx`, `CostCorrectionModal.tsx`, `ProductTraceabilityModal.tsx`, `WarehouseLedgerSection.tsx`, `WarehouseNavigation.tsx`, `useWarehouseCatalog.ts`, `formatters.ts`, `types.ts`.
- `apps/web/src/components/WarehouseOperationsView.tsx`: operasi gudang seperti opname/stok dan aktivitas operasional.
- `apps/web/src/components/PurchaseView.tsx`: pembelian, pemasok, purchase order/penerimaan, biaya dan dokumen PDF.
- `apps/web/src/components/BarcodeScanner.tsx`, `apps/web/src/components/ProductQuickSearch.tsx`: dukungan pemindaian dan pencarian produk.

## Sales, piutang, utang, dan tim

- `apps/web/src/components/RoleOperationsView.tsx`: stok Sales dan pengajuan setoran untuk diperiksa Owner.
- `apps/web/src/components/TeamLocationsView.tsx`: pengelolaan pengguna/karyawan dan lokasi.
- `apps/web/src/components/ReceivablesView.tsx`: buku piutang pelanggan, pembayaran dan histori.
- `apps/web/src/components/PayablesView.tsx`: buku utang supplier, pembayaran dan histori.
- `apps/web/src/components/OwnerDashboard.tsx`: ringkasan setoran dan performa Sales.
- `apps/web/src/components/AuditLogsView.tsx`: jejak aktivitas terkait tim, setoran dan operasi.

## Superadmin Control Center

- `apps/web/src/pages/AdminPage.tsx` mengelola tab dashboard, tenant, paket, billing, analytics, pengguna global, system monitoring, audit, pengumuman, pengaturan platform, dan feedback.
- Komponen terpisah berada di `apps/web/src/components/admin/`: `SystemPanel.tsx`, `AdminTenantsSection.tsx`, `AdminAuditSection.tsx`, `ManageTenantModal.tsx`, `PlansPanel.tsx`, `BillingPanel.tsx`, `GlobalUsersPanel.tsx`, `AnnouncementsPanel.tsx`, `PlatformSettingsPanel.tsx`, `MessageCircleIcon.tsx`, dan `types.ts`.

## Guard role dan paket

Aturan menu tenant berasal dari `apps/web/src/components/app/types.ts`:

| Role | Tab yang diizinkan |
| --- | --- |
| `OWNER` | Semua tab tenant dasar/lanjutan; AR/AP ditambahkan terpisah bila entitlement aktif. |
| `CASHIER` | `POS`, `TX`, `RECON`. |
| `SALES` | `POS`, `TX`; `OPS` hanya bila fitur Sales aktif. |
| `WAREHOUSE_ADMIN` | `WH`, `WOPS`, `TX`. |
| `PLATFORM_ADMIN` | Akses melalui halaman `/admin`, bukan tab tenant. |

Aturan entitlement di `apps/web/src/lib/entitlements.ts`:
- `receivables` dan `payables`: OWNER dan `allow_stock_transfer === true`.
- `cash_reconciliation`: OWNER atau CASHIER.
- `team_activities`: OWNER, fitur Sales aktif, dan batas staf tidak nol.
- `blind_opname`: OWNER atau WAREHOUSE_ADMIN.
- `sales_module` dan `stock_transfer`: paket mengaktifkan `allow_stock_transfer`.

Pemeriksaan backend tetap menjadi sumber otorisasi final; UI menyembunyikan menu yang tidak diizinkan dan menonaktifkan aksi saat akses read-only.

## Perlindungan HPP

- **OWNER** adalah satu-satunya role yang dapat melihat/mengoreksi HPP melalui UI koreksi. `CostCorrectionModal.tsx` hanya membuka modal untuk `role === "OWNER"`.
- Pada form produk, `ProductFormModal.tsx` menampilkan field `cost_price` untuk OWNER, serta saat produk baru dibuat (`!editing`). Dengan demikian **WAREHOUSE_ADMIN tetap dapat mengisi cost_price ketika menambahkan produk baru**, tetapi field tidak tersedia saat mengedit produk yang sudah ada.
- Saat edit produk, HPP tidak dapat diedit langsung; UI menjelaskan bahwa HPP berubah melalui Pembelian atau Stok Masuk. Koreksi manual dilakukan melalui alur khusus OWNER dengan alasan koreksi.
- Jangan menyimpulkan bahwa field tersembunyi saja cukup sebagai kontrol keamanan; endpoint backend wajib memvalidasi role dan akses data.
