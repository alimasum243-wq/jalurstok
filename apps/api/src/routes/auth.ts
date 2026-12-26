import { Hono } from "hono";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings } from "../types";
import { consumeRateLimit, rateLimitResponse } from "../middleware/rate-limit.mjs";

const authRoutes = new Hono<{ Bindings: Bindings }>();

function normalizePhone(value: string): string | null {
  let digits = value.replace(/\D/g, "");
  if (digits.startsWith("0")) digits = "62" + digits.slice(1);
  else if (digits.startsWith("8")) digits = "62" + digits;
  return digits.length >= 9 && digits.length <= 15 && digits.startsWith("62") ? digits : null;
}

const registerSchema = z.object({
  company_name: z.string().trim().min(2).max(120),
  full_name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  password: z.string().min(10).max(72),
  phone: z.string().trim().min(1).max(30).transform(value => normalizePhone(value)).refine((value): value is string => value !== null, "Nomor telepon Indonesia tidak valid."),
  plan_id: z.enum(["STARTER", "SALES_PRO", "WHOLESALE"]).default("SALES_PRO"),
  captchaToken: z.string().trim().min(1).max(4096).optional()
});

authRoutes.post("/register-tenant", async (c) => {
  const rate = consumeRateLimit("tenant-register", c.req.header("CF-Connecting-IP"), 5, 15 * 60_000);
  if (!rate.allowed) return rateLimitResponse(c, rate.retryAfterSeconds);
  const body = await c.req.json().catch(() => null);
  const validation = registerSchema.safeParse(body);

  if (!validation.success) {
    return c.json({ success: false, message: "Data registrasi tidak valid.", errors: validation.error.flatten().fieldErrors }, 400);
  }

  const { company_name, full_name, email, password, phone, plan_id, captchaToken } = validation.data;
  const publicClient = createClient(c.env.SUPABASE_URL, c.env.SUPABASE_ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false }
  });
  const admin = createAdminClient(c.env);
  const { data: platformSettings, error: platformSettingsError } = await admin.from("platform_settings")
    .select("allow_public_signup").limit(1).maybeSingle();
  if (platformSettingsError) return c.json({ success: false, message: "Pendaftaran sedang tidak tersedia. Silakan coba kembali nanti." }, 503);
  if (platformSettings && platformSettings.allow_public_signup === false) {
    return c.json({ success: false, message: "Pendaftaran akun baru sedang ditutup sementara. Silakan hubungi dukungan JalurStok." }, 403);
  }

  const { data: signUpData, error: signUpError } = await publicClient.auth.signUp({
    email,
    password,
    options: { data: { full_name }, captchaToken }
  });

  if (signUpError || !signUpData.user) {
    const errorText = `${signUpError?.code ?? ""} ${signUpError?.message ?? ""}`.toLowerCase();
    const duplicateEmail = /already registered|user exists|email.*exists|already been registered/i.test(errorText);
    const captchaFailure = errorText.includes("captcha");
    const emailRateLimit = errorText.includes("rate limit") || errorText.includes("over_email_send_rate_limit");
    const responseStatus = captchaFailure ? 400 : emailRateLimit ? 429 : duplicateEmail ? 409 : 400;
    console.error("Tenant auth signup failed", { operation: "auth.tenant.signup", code: signUpError?.code ?? "unknown", status: responseStatus });
    const message = captchaFailure
      ? "Verifikasi keamanan gagal. Muat ulang halaman lalu coba kembali."
      : emailRateLimit
        ? "Terlalu banyak permintaan email verifikasi. Coba lagi beberapa menit lagi."
        : duplicateEmail
          ? "Email sudah terdaftar. Gunakan email lain atau masuk ke akun Anda."
          : "Registrasi gagal. Periksa data Anda dan coba kembali.";
    return c.json({ success: false, message }, responseStatus);
  }

  // Supabase may return an obfuscated existing user with no identities instead of an error.
  // Never pass that user to registration cleanup: it could delete an existing account.
  if (Array.isArray(signUpData.user.identities) && signUpData.user.identities.length === 0) {
    return c.json({ success: false, message: "Email sudah terdaftar atau masih menunggu verifikasi." }, 409);
  }

  const { data: registration, error: registrationError } = await admin.rpc("register_tenant_v2", {
    p_auth_user_id: signUpData.user.id,
    p_company_name: company_name,
    p_full_name: full_name,
    p_email: email,
    p_plan_id: plan_id
  });

  if (registrationError || !registration) {
    console.error("Tenant registration RPC failed", { operation: "auth.tenant.register", code: registrationError?.code ?? "unknown", status: 500 });
    const { error: cleanupError } = await admin.auth.admin.deleteUser(signUpData.user.id);
    if (cleanupError) {
      console.error("Failed to clean up unprovisioned auth user", { operation: "auth.tenant.register.cleanup_auth_user", code: cleanupError.code ?? "unknown", status: 500 });
    }
    return c.json({ success: false, message: "Pembuatan akun usaha gagal. Silakan coba kembali beberapa saat lagi." }, 500);
  }

  const { error: phoneUpdateError } = await admin.from("tenants").update({ phone }).eq("id", registration.tenant_id);
  if (phoneUpdateError) {
    console.error("Tenant phone persistence failed", { operation: "auth.tenant.register.persist_phone", code: phoneUpdateError.code ?? "unknown", status: 500 });
    const { error: tenantCleanupError } = await admin.from("tenants").delete().eq("id", registration.tenant_id);
    const { error: userCleanupError } = await admin.auth.admin.deleteUser(signUpData.user.id);
    if (tenantCleanupError || userCleanupError) console.error("Tenant registration cleanup incomplete", { operation: "auth.tenant.register.cleanup", code: tenantCleanupError?.code ?? userCleanupError?.code ?? "unknown", status: 500 });
    return c.json({ success: false, message: "Pendaftaran gagal menyimpan nomor telepon usaha. Tidak ada akun usaha yang dapat digunakan; silakan coba kembali." }, 500);
  }

  return c.json({
    success: true,
    message: signUpData.session ? "Perusahaan berhasil didaftarkan." : "Registrasi berhasil. Silakan verifikasi email.",
    data: { ...registration, user_id: signUpData.user.id, plan_id, subscription_status: "TRIALING" },
    session: signUpData.session ? { access_token: signUpData.session.access_token, refresh_token: signUpData.session.refresh_token } : null
  }, 201);
});

export default authRoutes;
