# Panduan Agen JalurStok

## Peta repo
- `apps/web/`: React, Vite, Tailwind; UI publik, Pemilik, dan operasional.
- `apps/api/`: Cloudflare Workers dengan Hono.
- `supabase/migrations/`: riwayat perubahan skema database.
- `docs/`: panduan produk, operasional, desain, dan runbook.
- `scripts/ui-audit-staging.mjs`: audit UI staging.

## Pagar pengaman
- Jangan merge atau push langsung ke `main`. Jangan mengubah Cloudflare, Turnstile, Secrets, atau Production DB tanpa izin eksplisit.
- Commit melalui GitHub API wajib memakai `base_tree` penuh dari commit induk. Verifikasi `package.json` dan `.github/workflows/ci.yml` tetap ada.
- Jangan melemahkan assertion pada `*.test.mjs`. Sebelum mengubah copy UI yang terikat kontrak—11 label sidebar `AdminPage.tsx`, `"Profil, Logo & Tim"`, `"Transaksi berhasil disimpan."`, `"Sales Kanvas adalah tim Sales yang membawa Stok Sales sendiri"`, dan sejenisnya—periksa contract test terkait.
- Pastikan tidak ada literal `\n` yang masuk ke JSX.
- Warna brand: `js-navy` (#102B5C) untuk struktur/CTA; `js-teal` (#0D9488) untuk ikon/logo/border; `js-teal-ink` (#0F766E) untuk teks kecil dan tombol berteks putih (WCAG AA); `emerald` hanya untuk lunas/uang masuk/sukses.

## Buka dokumen sesuai kebutuhan
- Istilah bisnis dan UI: `GLOSSARY.md`.
- Review dan format PR: `.github/pull_request_template.md`.
- Audit UI/UX: `docs/ui-ux/`.
- Design System v2 dan token visual: `docs/ui-ux/DESIGN_SYSTEM.md`.
- Panel Admin: `docs/SUPERADMIN.md`.
- Migrasi DB: `docs/PRODUCTION_MIGRATION_RUNBOOK.md`.
- Keamanan/WAF: `docs/CLOUDFLARE-WAF-RATE-LIMITING.md`.

## Disiplin kerja
- Diagnosis bug: reproduksi → perkecil kasus → rumuskan hipotesis → perbaiki → tambah/jalankan tes regresi.
- Review dua sumbu: **Standards** (kualitas, keamanan, konsistensi, maintainability) dan **Spec** (kesesuaian persis dengan kebutuhan serta batas cakupan).

## Disiplin frontend (React)
- Nilai turunan (filter, subtotal, total, status tombol) dihitung saat render (pola `computed`), bukan disimpan di state lalu disinkronkan via `useEffect`.
- `useEffect` hanya untuk efek samping luar (fetch, timer, event listener, focus, `localStorage`). Selalu sediakan cleanup untuk timer, listener, atau request yang bisa batal.
- Jangan mutasi state, array, atau objek secara langsung; selalu buat salinan/referensi baru.
- Wajib gunakan `key={item.id}` yang stabil pada daftar dinamis; hindari index array sebagai `key` untuk item yang bisa ditambah, dihapus, atau diurutkan.
- Pertahankan pemisahan beban awal dengan `lazy()` + `Suspense` pada halaman/modul besar.
- Jangan ganti framework atau melakukan upgrade mayor React tanpa kebutuhan produk yang jelas dan pengujian penuh.
