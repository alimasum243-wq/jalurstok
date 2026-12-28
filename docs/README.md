# Dokumentasi JalurStok

Indeks dokumen operasional, keamanan, deployment, dan roadmap.

## Mulai dari sini

| Dokumen | Isi | Kapan digunakan |
| --- | --- | --- |
| [Panduan UI/UX](./ui-ux/README.md) | Peta layar dan navigasi per role, design system, alur bisnis, serta catatan UX audit. | Saat merancang, mengembangkan, atau meninjau UI JalurStok. |\n| [Superadmin](./SUPERADMIN.md) | Akses Control Panel dan hak administrator platform. | Saat mengelola akun superadmin. |
| [Security access audit](./SECURITY_ACCESS_AUDIT.md) | Model autentikasi, isolasi tenant, kontrol akses, dan catatan hardening. | Saat meninjau perubahan keamanan atau akses data. |
| [Production migration runbook](./PRODUCTION_MIGRATION_RUNBOOK.md) | Prosedur migrasi Supabase produksi, preview/dry-run, approval, dan apply. | Hanya saat rilis migrasi yang telah disetujui. |
| [Cloudflare WAF rate limiting](./CLOUDFLARE-WAF-RATE-LIMITING.md) | Rekomendasi aturan WAF untuk endpoint API. | Saat konfigurasi proteksi Cloudflare. |

## Verifikasi database dan transaksi

| Dokumen | Cakupan |
| --- | --- |
| [Verifikasi AVCO, retur, valuasi, dan setoran Sales](./PRODUCTION_VERIFICATION_AVCO_DEPOSITS.md) | Skenario verifikasi staging untuk HPP AVCO, checkout, retur, dan setoran. |
| [Verifikasi Pembelian Ringan & HPP AVCO](./PRODUCTION_VERIFICATION_PURCHASES_AVCO.md) | Checklist verifikasi untuk migrasi pembelian dan HPP AVCO. |

**Penting:** dokumen verifikasi adalah catatan prosedur, bukan bukti bahwa migrasi saat ini belum diterapkan atau bahwa seluruh langkah masih cocok dengan produksi. Sebelum menjalankan SQL atau skenario mutasi, cocokkan nama migrasi dengan histori Supabase, pastikan project/lingkungan benar, dan ikuti approval serta runbook produksi. Jangan menjalankan skrip staging pada produksi.

## Roadmap

- [Roadmap P4](./ROADMAP-P4.md) — backlog bersyarat dan batasan pengembangan produk.

## Aturan pemeliharaan dokumentasi

- Perbarui dokumen terkait dalam PR yang mengubah prosedur, konfigurasi, atau kontrol keamanan.
- Cantumkan lingkungan target secara eksplisit: lokal, staging, atau produksi.
- Tandai langkah yang melakukan mutasi data dan prasyarat persetujuannya.
- Jangan menghapus audit trail, runbook, atau dokumen verifikasi hanya karena jarang dibuka; arsipkan atau tandai statusnya jika sudah usang.
