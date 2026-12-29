# Design System v2 — JalurStok

Design System v2 memperkuat fondasi visual dan interaksi tanpa mengganti identitas JalurStok. Implementasi token berada di `apps/web/src/index.css`; komponen dasar berada di `apps/web/src/components/ui/` dan diekspor melalui `apps/web/src/components/ui.tsx`.

## Prinsip

1. **Mudah** — istilah familiar, hierarki jelas, dan tugas utama mudah ditemukan.
2. **Minim kesalahan** — tampilkan konteks, validasi, status, dan konsekuensi sebelum pengguna bertindak.
3. **Berkarakter & profesional** — gunakan identitas navy-teal secara konsisten, dengan status warna yang bermakna.
4. **Mudah perawatan** — gunakan token dan komponen bersama; hindari variasi ad hoc dan duplikasi pola.

## Token identitas

| Token | Nilai | Penggunaan |
| --- | --- | --- |
| `js-navy` | `#102B5C` | Struktur, judul, navigasi, dan CTA utama. |
| `js-teal` | `#0D9488` | Ikon, logo, border, dan aksen. |
| `js-teal-ink` | `#0F766E` | Teks teal dan tombol teal dengan teks putih. |
| `js-emerald` | `#10B981` | Khusus lunas, uang masuk, dan sukses. |
| `js-canvas` | `#f3f6fa` | Latar aplikasi. |
| Font | `Plus Jakarta Sans` | Tipografi utama; fallback sans-serif sistem. |

Gunakan `--shadow-js-card` untuk kartu dan `--shadow-js-float` untuk elemen mengambang seperti notifikasi. Jangan membuat warna brand baru jika token yang tersedia sudah sesuai.

## Aturan praktis UI

- Target sentuh pada HP minimal **44 × 44 px**; jangan mengandalkan hover sebagai satu-satunya petunjuk.
- Angka uang gunakan pemisah ribuan locale Indonesia dan kelas `tabular-nums` agar mudah dibandingkan.
- Tombol disabled harus menjelaskan alasan atau syarat yang belum terpenuhi, bukan sekadar tidak bisa ditekan.
- Pisahkan aksi destruktif dari tombol simpan; aksi destruktif wajib meminta konfirmasi yang menjelaskan dampaknya.
- Modal dan drawer harus mendukung fokus keyboard, tombol Escape, pemulihan fokus, dan `prefers-reduced-motion`.
- Gunakan state aktif/nonaktif yang jelas, kontras teks memadai, serta status sukses/peringatan/bahaya yang konsisten.

## Validasi UI nyata

Uji tiga tugas inti—misalnya mencatat penjualan, mencari stok produk, dan melihat status tagihan—kepada **2–3 pemilik/kasir toko asli**. Minta mereka menyelesaikan tugas tanpa arahan, catat waktu, kesalahan, dan bagian yang membingungkan, lalu prioritaskan perbaikan berdasarkan hambatan yang berulang. Ulangi tes setelah perubahan besar untuk memastikan tugas makin mudah, bukan hanya tampilan makin menarik.
