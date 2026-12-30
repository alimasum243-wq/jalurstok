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

## Sistem Komponen UI v2

JalurStok menggunakan komponen berbasis **React 18**, **Tailwind CSS v4**, dan ikon dari `lucide-react`. Primitive interaksi menggunakan **Radix UI asli** untuk dialog konfirmasi, dialog/panel Sheet, dropdown menu, dan tooltip. Penggunaan primitive Radix menyediakan pengelolaan fokus, navigasi keyboard, dismiss behavior, serta portal yang konsisten.

### Utilitas kelas dan varian

- Gunakan `cn(...values)` dari `apps/web/src/lib/utils.ts` untuk menggabungkan kelas kondisional dengan **`clsx` + `tailwind-merge`**. `clsx` menyusun kelas dari nilai kondisional, sedangkan `tailwind-merge` menyelesaikan konflik utility Tailwind agar kelas override terakhir diterapkan.
- Gunakan **`cva`** dari `class-variance-authority` untuk definisi varian dan ukuran komponen Button. `buttonVariants` diekspor agar komposisi varian dapat digunakan ulang.
- Gunakan relative import. Path alias `@/` tidak digunakan.

### Komponen overlay dan interaksi

- **`AlertDialog`** memakai `@radix-ui/react-alert-dialog` (`Root`, `Portal`, `Overlay`, `Content`, `Title`, `Description`, `Cancel`, dan `Action`). Dialog konfirmasi aksi destruktif memiliki judul, deskripsi, tombol batal, dan aksi konfirmasi. Focus trap, scroll lock, serta Escape dikelola Radix.
- **`Sheet`** memakai `@radix-ui/react-dialog` (`Root`, `Portal`, `Overlay`, `Content`, `Title`, dan `Close`). Panel mendukung sisi kiri, kanan, dan bawah; panel bawah menampilkan drag handle visual.
- **`DropdownMenu`** memakai `@radix-ui/react-dropdown-menu` (`Root`, `Trigger`, `Portal`, `Content`, dan `Item`). Content memakai collision detection dan padding agar menu otomatis menyesuaikan ruang layar; navigasi keyboard disediakan Radix.
- **`Tooltip`** memakai `@radix-ui/react-tooltip` melalui `TooltipProvider`, `Tooltip`, `TooltipTrigger`, dan `TooltipContent`. Animasi menghormati `prefers-reduced-motion`.
- **`Modal`**, **`Drawer`**, dan `useDialogAccessibility` lama di `overlay.tsx` tetap dipertahankan untuk kompatibilitas pemanggil dan contract test.

### Navigasi seluler

Navigasi bawah pada layar kecil menyediakan akses langsung ke menu utama sesuai peran. Sisakan ruang bawah untuk safe-area perangkat, gunakan target sentuh minimal 44 px, dan pastikan drawer atau menu tambahan tidak menutupi navigasi utama.

### Aksesibilitas dan format

- Input menggunakan `text-base sm:text-sm` untuk menghindari zoom otomatis pada perangkat seluler.
- Nominal uang dan metrik numerik menggunakan `tabular-nums` agar kolom angka stabil.
- Hormati `prefers-reduced-motion` melalui varian `motion-reduce` dan hindari animasi yang esensial untuk memahami status.
- Gunakan relative import; alias `@/` tidak digunakan.
