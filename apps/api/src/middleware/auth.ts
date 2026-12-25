import type { MiddlewareHandler } from "hono";
import { createAdminClient, createAuthClient } from "../lib/supabase";
import type { AuthContext, Bindings, UserProfile, SubscriptionInfo, Variables } from "../types";

export const authMiddleware: MiddlewareHandler<{ Bindings: Bindings; Variables: Variables }> = async (c, next) => {
  const authorization = c.req.header("Authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return c.json({ success: false, message: "Token autentikasi diperlukan." }, 401);
  }

  const token = authorization.slice(7).trim();
  if (!token) {
    return c.json({ success: false, message: "Token autentikasi diperlukan." }, 401);
  }

  const authClient = createAuthClient(c.env, token);
  const admin = createAdminClient(c.env);
  const { data: authData, error: authError } = await authClient.auth.getUser();

  if (authError || !authData.user) {
    return c.json({ success: false, message: "Sesi tidak valid." }, 401);
  }

  const { data, error } = await admin.rpc("get_auth_context_v1", { p_user_id: authData.user.id });
  if (error || !data) {
    return c.json({ success: false, message: "Gagal memeriksa profil pengguna." }, 500);
  }

  const context = data as {
    user: UserProfile | null;
    tenant: AuthContext["tenant"] & { is_suspended: boolean } | null;
    subscription: (SubscriptionInfo & { plan: { id: string; name: string; allow_stock_transfer: boolean } | null }) | null;
    location: AuthContext["location"];
  };
  const profile = context.user;
  const tenant = context.tenant;
  const subscription = context.subscription;
  const assignedLocation = context.location;

  if (!profile || !profile.is_active) {
    return c.json({ success: false, message: "Akun tidak aktif atau profil pengguna tidak ditemukan." }, 403);
  }
  if (!tenant || tenant.is_suspended) {
    return c.json({ success: false, message: "Akun usaha sedang ditangguhkan." }, 403);
  }
  if (!subscription) {
    return c.json({ success: false, message: "Langganan tidak ditemukan." }, 403);
  }
  if (profile.role === "SALES" && subscription.plan?.allow_stock_transfer !== true) {
    return c.json({ success: false, message: "Paket langganan usaha belum mengaktifkan fitur tim Sales." }, 403);
  }

  const periodEndMs = Date.parse(subscription.current_period_end);
  const readOnly =
    !["ACTIVE", "TRIALING"].includes(subscription.status) ||
    !Number.isFinite(periodEndMs) || periodEndMs <= Date.now();

  if (profile.assigned_location_id && !assignedLocation) {
    return c.json({ success: false, message: "Lokasi penugasan tidak valid." }, 403);
  }
  const location: AuthContext["location"] = assignedLocation;

  c.set("auth", {
    user: profile,
    tenant: { id: tenant.id, business_name: tenant.business_name, logo_url: tenant.logo_url ?? null, phone: tenant.phone ?? null, address: tenant.address ?? null },
    subscription: {
      ...subscription,
      plan: subscription.plan
    },
    location,
    readOnly
  });

  const isSupportReport = c.req.method === "POST" && c.req.path === "/api/support/reports";
  if (readOnly && !["GET", "HEAD", "OPTIONS"].includes(c.req.method) && !isSupportReport) {
    return c.json({ success: false, code: "SUBSCRIPTION_READ_ONLY", message: "Masa langganan habis." }, 423);
  }

  await next();
};
