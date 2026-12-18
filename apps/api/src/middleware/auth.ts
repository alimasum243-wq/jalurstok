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

  const { data: profile, error: profileError } = await admin
    .from("users")
    .select("id, tenant_id, name, email, role, assigned_location_id, is_active")
    .eq("id", authData.user.id)
    .maybeSingle<UserProfile>();

  if (profileError) {
    return c.json({ success: false, message: "Gagal memeriksa profil pengguna." }, 500);
  }
  if (!profile || !profile.is_active) {
    return c.json({ success: false, message: "Akun tidak aktif atau profil pengguna tidak ditemukan." }, 403);
  }

  const assignedLocationPromise = profile.assigned_location_id
    ? admin
        .from("locations")
        .select("id, name, type, is_locked")
        .eq("id", profile.assigned_location_id)
        .eq("tenant_id", profile.tenant_id)
        .maybeSingle()
    : Promise.resolve({ data: null, error: null });

  const [tenantResult, subscriptionResult, assignedLocationResult] = await Promise.all([
    admin
      .from("tenants")
      .select("id, business_name, logo_url, is_suspended")
      .eq("id", profile.tenant_id)
      .maybeSingle(),
    admin
      .from("tenant_subscriptions")
      .select("status, created_at, current_period_end, plan_id")
      .eq("tenant_id", profile.tenant_id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<SubscriptionInfo>(),
    assignedLocationPromise
  ]);

  const { data: tenant, error: tenantError } = tenantResult;
  const { data: subscription, error: subscriptionError } = subscriptionResult;
  const { data: assignedLocation, error: locationError } = assignedLocationResult;

  if (tenantError) {
    return c.json({ success: false, message: "Gagal memeriksa status usaha." }, 500);
  }
  if (!tenant || tenant.is_suspended) {
    return c.json({ success: false, message: "Akun usaha sedang ditangguhkan." }, 403);
  }

  const { data: subscription, error: subscriptionError } = await admin
    .from("tenant_subscriptions")
    .select("status, created_at, current_period_end, plan_id")
    .eq("tenant_id", profile.tenant_id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<SubscriptionInfo>();

  if (subscriptionError) {
    return c.json({ success: false, message: "Gagal memeriksa langganan." }, 500);
  }
  if (!subscription) {
    return c.json({ success: false, message: "Langganan tidak ditemukan." }, 403);
  }

  const { data: plan, error: planError } = await admin
    .from("subscription_plans")
    .select("id, name, allow_stock_transfer")
    .eq("id", subscription.plan_id)
    .maybeSingle<{ id: string; name: string; allow_stock_transfer: boolean }>();

  if (planError) {
    return c.json({ success: false, message: "Gagal memeriksa paket langganan." }, 500);
  }

  const readOnly =
    !["ACTIVE", "TRIALING"].includes(subscription.status) ||
    new Date(subscription.current_period_end).getTime() <= Date.now();

  let location: AuthContext["location"] = null;
  if (profile.assigned_location_id) {
    const { data: assignedLocation, error: locationError } = await admin
      .from("locations")
      .select("id, name, type, is_locked")
      .eq("id", profile.assigned_location_id)
      .eq("tenant_id", profile.tenant_id)
      .maybeSingle();

    if (locationError) {
      return c.json({ success: false, message: "Gagal memeriksa lokasi pengguna." }, 500);
    }
    if (!assignedLocation) {
      return c.json({ success: false, message: "Lokasi penugasan tidak valid." }, 403);
    }
    location = assignedLocation;
  }

  c.set("auth", {
    user: profile,
    tenant: { id: tenant.id, business_name: tenant.business_name, logo_url: tenant.logo_url ?? null },
    subscription: {
      ...subscription,
      plan: plan
        ? { id: plan.id, name: plan.name, allow_stock_transfer: Boolean(plan.allow_stock_transfer) }
        : null
    },
    location,
    readOnly
  });

  if (readOnly && !["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    return c.json({ success: false, code: "SUBSCRIPTION_READ_ONLY", message: "Masa langganan habis." }, 423);
  }

  await next();
};
