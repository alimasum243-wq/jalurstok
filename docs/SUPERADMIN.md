# JalurStok Platform Superadmin

## Login

Control Panel tersedia di:

- Produksi: https://jalurstok.my.id/admin
- Lokal: http://localhost:5173/admin

Gunakan akun Supabase Auth khusus administrator platform. Akun Superadmin tidak perlu memiliki tenant atau langganan usaha. Login menggunakan email dan kata sandi khusus admin platform **dan MFA (TOTP) wajib diaktifkan** pada akun Superadmin di Supabase Auth.

## Membuat akun Superadmin pertama

1. Buka Supabase Dashboard untuk project JalurStok.
2. Masuk ke **Authentication → Users**.
3. Buat akun administrator khusus dengan email yang dikuasai tim platform. Jangan gunakan akun kasir.
4. Buka **SQL Editor**.
5. Jalankan SQL berikut setelah mengganti email dan nama:

```sql
INSERT INTO public.platform_admins (user_id, email, name)
SELECT id, email, 'Nama Superadmin'
FROM auth.users
WHERE lower(email) = lower('admin@domain-anda.com')
ON CONFLICT (email)
DO UPDATE SET
  user_id = EXCLUDED.user_id,
  name = EXCLUDED.name;
```

6. Buka https://jalurstok.my.id/admin dan login dengan email serta kata sandi akun tersebut.

Jika query tidak mengembalikan atau memasukkan baris, pastikan akun sudah dibuat di Authentication → Users dan alamat email cocok.

## Hak akses

- API memvalidasi token Supabase Auth melalui `auth.getUser()`.
- Hak Superadmin ditentukan dari `platform_admins.user_id`, bukan dari email yang dikirim browser atau `user_metadata`.
- Middleware Superadmin terpisah dari middleware tenant. Akun platform tidak diwajibkan memiliki profil di tabel `users` atau langganan.
- Operasi yang tersedia saat ini: melihat daftar tenant dan mengaktifkan/menangguhkan tenant.
- Tabel `platform_admins` tidak boleh diberi akses langsung ke role `anon` atau `authenticated`; API membacanya menggunakan service role di server.
