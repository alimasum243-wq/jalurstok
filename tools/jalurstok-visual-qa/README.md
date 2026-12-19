# JalurStok Visual QA

Chrome Extension Manifest V3 untuk mengambil screenshot tab JalurStok secara eksplisit dan mencatat temuan visual di penyimpanan lokal Chrome.

## Fitur
- Screenshot tab aktif hanya setelah tombol **Ambil Screenshot** ditekan.
- Hanya menerima halaman HTTPS JalurStok dan localhost untuk pengujian lokal.
- Mengunduh PNG ke folder unduhan `JalurStok-QA`.
- Menyimpan label halaman, catatan, URL origin/path (tanpa query atau hash), dan waktu secara lokal menggunakan `chrome.storage.local`.
- Tidak membaca DOM, formulir, transaksi, isi halaman, cookie, localStorage aplikasi, atau token sesi.
- Tidak mengirim data ke server, tidak memakai analytics, dan tidak menjalankan pemantauan latar belakang.

## Izin
- `activeTab`: akses sementara pada tab setelah pengguna membuka popup extension.
- `downloads`: menyimpan screenshot yang diminta pengguna.
- `storage`: menyimpan catatan pemeriksaan lokal.

## Instalasi untuk pengujian
1. Unduh folder `tools/jalurstok-visual-qa` dari repository.
2. Buka `chrome://extensions` di Chrome desktop.
3. Aktifkan **Developer mode**.
4. Pilih **Load unpacked** lalu pilih folder tersebut (folder yang berisi `manifest.json`).
5. Buka dan login ke JalurStok secara normal.
6. Buka extension, isi nama halaman dan temuan, lalu tekan **Ambil Screenshot**.
7. Pilih lokasi penyimpanan ketika Chrome meminta konfirmasi.

## Alur QA
Ambil screenshot untuk setiap layar yang ingin diperiksa, misalnya Dasbor, Kasir, Stok, Penjualan, Tim & Lokasi, dan laporan. Beri label yang jelas. Screenshot dan catatan dapat dikirim kembali dalam percakapan untuk ditinjau.

## Batasan
Extension ini tidak mengklik menu, tidak mengisi form, tidak menjalankan transaksi, dan tidak otomatis menelusuri aplikasi. Navigasi dilakukan manual oleh penguji. Pengujian otomatis alur memerlukan harness browser terpisah dan akun/data khusus pengujian. Tidak ada akses database atau perubahan aplikasi produksi.
