import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");

test("signup verification UX keeps the email, offers resend with Turnstile and a 60-second cooldown", async () => {
  const page = await read("apps/web/src/pages/AuthPage.tsx");
  assert.match(page, /if \(!json\.session\)[\s\S]*?setVerificationPending\(true\)/);
  assert.match(page, /Cek Email Anda/);
  assert.match(page, /\{email\}/);
  assert.match(page, /kotak masuk[\s\S]*?Spam atau Promosi/);
  assert.match(page, /supabase\.auth\.resend\([\s\S]*?type: "signup"[\s\S]*?emailRedirectTo: window\.location\.origin \+ "\/"[\s\S]*?captchaToken: token \|\| undefined/);
  assert.match(page, /setResendCooldown\(60\)/);
  assert.match(page, /Kirim ulang email verifikasi/);
  assert.match(page, /Sudah verifikasi\? Masuk/);
  assert.match(page, /email not confirmed/);
  assert.match(page, /<TurnstileWidget key=\{captchaKey\}/);
  assert.match(page, /function requireCaptchaToken\(\): boolean/);
  assert.match(page, /Verifikasi keamanan belum dikonfigurasi pada deployment ini/);
  assert.doesNotMatch(page, /TURNSTILE_SITE_KEY && <TurnstileWidget/);
});

test("tenant signup maps CAPTCHA and email rate-limit errors to safe messages and status codes", async () => {
  const route = await read("apps/api/src/routes/auth.ts");
  assert.match(route, /errorText\.includes\("captcha"\)/);
  assert.match(route, /errorText\.includes\("rate limit"\) \|\| errorText\.includes\("over_email_send_rate_limit"\)/);
  assert.match(route, /Verifikasi keamanan gagal\. Muat ulang halaman lalu coba kembali\./);
  assert.match(route, /Terlalu banyak permintaan email verifikasi\. Coba lagi beberapa menit lagi\./);
  assert.match(route, /captchaFailure \? 400 : emailRateLimit \? 429/);
  assert.doesNotMatch(route, /message:\s*signUpError\.message/);
});

test("CSP is enforced and Turnstile origins remain explicitly allowed", async () => {
  const headers = await read("apps/web/public/_headers");
  assert.match(headers, /\n\s*Content-Security-Policy:/);
  assert.doesNotMatch(headers, /Content-Security-Policy-Report-Only:/);
  assert.match(headers, /https:\/\/challenges\.cloudflare\.com/);
});
