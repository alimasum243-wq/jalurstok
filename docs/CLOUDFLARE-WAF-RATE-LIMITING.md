# Cloudflare WAF Rate Limiting untuk JalurStok

API memiliki limiter ringan per-isolate sebagai lapisan tambahan. Map di memori Worker tidak dibagi antar-isolate/colo, dapat hilang saat isolate didaur ulang, dan bukan pengganti pembatasan terdistribusi. Aktifkan Cloudflare WAF Rate Limiting Rules pada zona/domain API untuk penegakan produksi.

Buat tiga aturan terpisah (sesuaikan nama menu dengan paket Cloudflare):

| Endpoint | Expression | Characteristics | Ambang awal | Mitigasi |
| --- | --- | --- | --- | --- |
| Registrasi tenant | `http.request.method eq "POST" and http.request.uri.path eq "/api/auth/register-tenant"` | IP source | 5 request / 15 menit | Block 15 menit |
| Verifikasi nota | `http.request.method eq "GET" and http.request.uri.path matches r"^/api/transactions/verify/[0-9a-fA-F-]{36}$"` | IP source | 30 request / 1 menit | Block 1 menit |
| Laporan dukungan | `http.request.method eq "POST" and http.request.uri.path eq "/api/support/reports"` | IP source | 5 request / 10 menit | Block 10 menit |

Catatan operasional:
- Pastikan rule hanya mencakup hostname API JalurStok, bukan seluruh website.
- Gunakan IP source yang disediakan Cloudflare, jangan mempercayai `X-Forwarded-For` dari klien.
- Pantau Security Events dan false positive, khususnya jaringan kantor/NAT bersama; naikkan ambang bila ada bukti pengguna sah terblokir.
- Jangan memasang bypass berdasarkan header yang dapat dikirim bebas oleh klien.
- Setelah mengaktifkan rule, uji endpoint secara terkendali dan pastikan respons 429/mitigasi tercatat.
