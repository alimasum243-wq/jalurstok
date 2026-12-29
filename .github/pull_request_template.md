## Ringkasan
Jelaskan perubahan, tujuan, dan batas cakupan secara singkat.

**Pohon file / diff ringkas**
- `path/to/file` — perubahan dan alasannya.

## Bukti
- **Build:** perintah dan hasil.
- **Test kontrak:** perintah dan hasil.
- **CI:** tautan/status workflow.
- **UI (jika berubah):** tangkapan layar sebelum dan sesudah.

## Risiko Merge
Pilih satu:
- [ ] **Two-way door** — aman di-revert tanpa migrasi atau konsekuensi permanen.
- [ ] **One-way door** — melibatkan migrasi DB, harga, auth/keamanan, atau kontrak API.

**Blast Radius:** jelaskan area, pengguna, data, dan integrasi yang terdampak; tulis “Tidak ada” bila memang tidak ada.

## Checklist Pengaman JalurStok
- [ ] `base_tree` penuh terjaga (`package.json` dan `.github/workflows/ci.yml` utuh).
- [ ] Jumlah file berubah sesuai cakupan PR.
- [ ] Tidak ada assertion contract test yang dilemahkan.
- [ ] Tidak ada literal `\n` di JSX.
- [ ] Istilah UI sesuai `GLOSSARY.md`.
- [ ] Tidak menyentuh `main`, secret, Cloudflare, atau Turnstile.
