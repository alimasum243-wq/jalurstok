import { Hono } from "hono";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings } from "../types";

const authRoutes = new Hono<{ Bindings: Bindings }>();

const registerSchema = z.object({
  company_name: z.string().trim().min(2).max(120),
  full_name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(72)
});

authRoutes.post("/register-tenant", async (c) => {
  const body = await c.req.json().catch(() => null);
  const validation = registerSchema.safeParse(body);

  if (!validation.success) {
    return c.json({ success: false, message: "Data registrasi tidak valid.", errors: validation.error.flatten().fieldErrors }, 400);
  }

  const { company_name, full_name, email, password } = validation.data;
  const publicClient = createClient(c.env.SUPABASE_URL, c.env.SUPABASE_ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false }
  });
  const admin = createAdminClient(c.env);

  const { data: signUpData, error: signUpError } = await publicClient.auth.signUp({
    email,
    password,
    options: { data: { full_name } }
  });

  if (signUpError || !signUpData.user) {
    const code = signUpError?.code?.toLowerCase() ?? "";
    const message = /already|exists|registered/.test(code)
      ? "Email sudah terdaftar atau masih menunggu verifikasi."
      : "Registrasi akun gagal. Periksa data Anda dan coba kembali.";
    return c.json({ success: false, message }, /already|exists|registered/.test(code) ? 409 : 400);
  }

  if (Array.isArray(signUpData.user.identities) && signUpData.user.identities.length === 0) {
    return c.json({ success: false, message: "Email sudah terdaftar atau masih menunggu verifikasi." }, 409);
  }

  const { data: registration, error: registrationError } = await admin.rpc("register_tenant", {
    p_auth_user_id: signUpData.user.id,
    p_company_name: company_name,
    p_full_name: full_name,
    p_email: email
  });

  if (registrationError || !registration) {
    console.error("Tenant registration RPC failed", registrationError?.code);
    const { error: cleanupError } = await admin.auth.admin.deleteUser(signUpData.user.id);
    if (cleanupError) {
      console.error("Failed to clean up unprovisioned auth user", cleanupError.code);
    }
    return c.json({ success: false, message: "Pembuatan akun usaha gagal. Silakan coba kembali beberapa saat lagi." }, 500);
  }

  return c.json({
    success: true,
    message: signUpData.session ? "Perusahaan berhasil didaftarkan." : "Registrasi berhasil. Silakan verifikasi email.",
    data: { ...registration, user_id: signUpData.user.id, subscription_status: "TRIALING" },
    session: signUpData.session ? { access_token: signUpData.session.access_token, refresh_token: signUpData.session.refresh_token } : null
  }, 201);
});

export default authRoutes;
