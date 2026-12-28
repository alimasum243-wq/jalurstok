# Panduan UI/UX JalurStok

Panduan ini memetakan antarmuka pada source branch PR #162 (berbasis `main` commit `6557137`). Dokumentasi menjelaskan struktur dan perilaku yang ditemukan di source code; bukan klaim bahwa semua fitur aktif untuk setiap tenant. Akses menu bisnis juga dipengaruhi role, status akun, dan entitlement paket.

## Peta layar publik

| URL | Layar | Perilaku utama |
| --- | --- | --- |
| `/` | Landing page | Pengenalan produk, pilihan masuk/daftar, tautan legal dan paket. |
| `/privasi` | Kebijakan Privasi | Konten legal; kembali ke beranda. |
| `/ketentuan` | Syarat & Ketentuan | Konten legal; kembali ke beranda. |
| `/cek-nota/:token` | Verifikasi nota | Membuka halaman verifikasi berdasarkan token nota. |
| `/admin` | Platform Control Center | Login dan panel khusus administrator platform; terpisah dari navigasi tenant. |

Autentikasi tenant menampilkan layar masuk/daftar melalui `AuthPage`. Pemulihan kata sandi, status offline, dan pemuatan sesi memiliki tampilan khusus.

## Peta navigasi per role

Navigasi tenant ditentukan oleh `allowedTabsForRole` di `apps/web/src/components/app/types.ts`; entitlement tambahan diproses di `apps/web/src/App.tsx` dan `apps/web/src/lib/entitlements.ts`.

| Role | Menu utama / akses |
| --- | --- |
| `OWNER` | Dashboard, POS, Transaksi, Gudang, Operasional Gudang, Tim & Lokasi, Operasional Sales, Audit, Rekonsiliasi Kas, Analisis Bisnis; Piutang dan Utang bila entitlement paket aktif. |
| `CASHIER` | POS, Transaksi, Rekonsiliasi Kas. |
| `SALES` | POS, Transaksi, Stok & Setoran Sales bila fitur Sales diaktifkan paket. |
| `WAREHOUSE_ADMIN` | Gudang, Operasional Gudang, Transaksi. |
| `PLATFORM_ADMIN` | Tidak memakai tab tenant; masuk melalui `/admin` dan panel Control Center. |

Catatan: label yang terlihat dapat berbeda dari ID tab internal. Menu owner lanjutan meliputi Analisis Bisnis, Riwayat Aktivitas, Piutang, Utang, Rekonsiliasi Kas, dan Pembayaran.

## Diagram navigasi

```mermaid
flowchart TD
  A["/ Landing page"] --> B["Masuk / Daftar"]
  A --> P["/privasi"]
  A --> T["/ketentuan"]
  A --> V["/cek-nota/:token"]
  A --> X["/admin"]
  B --> S{"Sesi tenant"}
  S --> O["OWNER"]
  S --> C["CASHIER"]
  S --> SA["SALES"]
  S --> W["WAREHOUSE_ADMIN"]
  O --> OD["Dashboard · Analisis · Audit"]
  O --> OP["POS · Transaksi · Gudang · Operasional"]
  O --> AR["Piutang / Utang (entitlement)"]
  C --> CP["POS · Transaksi · Rekonsiliasi Kas"]
  SA --> SP["POS · Transaksi · Stok & Setoran Sales"]
  W --> WP["Gudang · Operasional Gudang · Transaksi"]
  X --> PA["PLATFORM_ADMIN Control Center"]
```

## Peta komponen hasil refactor

Berikut modul yang menjadi batas komponen nyata di source tree. File utama halaman tetap berada di `apps/web/src/components/` atau `apps/web/src/pages/`; daftar ini merujuk pada subkomponen yang digunakan oleh halaman tersebut.

### `apps/web/src/components/app/`
- `types.ts`
- `DesktopSidebar.tsx`
- `OfflineGuardView.tsx`
- `PasswordRecoveryView.tsx`

### `apps/web/src/components/owner-dashboard/`
- `types.ts`
- `CashInAndDepositsSection.tsx`
- `SalesPerformanceSection.tsx`
- `TrendSevenDaysSection.tsx`
- `TopProductsSection.tsx`
- `RecentExpensesSection.tsx`

### `apps/web/src/components/pos/`
- `types.ts`
- `ProductCatalogSection.tsx`
- `QuickCustomerModal.tsx`
- `ThermalReceiptPrint.tsx`
- `QrisFullscreenModal.tsx`

### `apps/web/src/components/warehouse/`
- `ProductFormModal.tsx`
- `ProductListSection.tsx`
- `InboundStockForm.tsx`
- `StockTransferForm.tsx`
- `CostCorrectionModal.tsx`
- `ProductTraceabilityModal.tsx`
- `WarehouseLedgerSection.tsx`
- `WarehouseNavigation.tsx`
- `useWarehouseCatalog.ts`
- `formatters.ts`
- `types.ts`

### `apps/web/src/components/admin/`
- `types.ts`
- `SystemPanel.tsx`
- `AdminTenantsSection.tsx`
- `AdminAuditSection.tsx`
- `ManageTenantModal.tsx`
- `PlansPanel.tsx`
- `BillingPanel.tsx`
- `GlobalUsersPanel.tsx`
- `AnnouncementsPanel.tsx`
- `PlatformSettingsPanel.tsx`
- `MessageCircleIcon.tsx`

## Dokumen terkait
- [Design system](./DESIGN_SYSTEM.md)
- [Screens and flows](./SCREENS_AND_FLOWS.md)
- [UX audit](./UX_AUDIT.md)
