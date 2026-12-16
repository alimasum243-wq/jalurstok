import type { MiddlewareHandler } from "hono";
import { createAdminClient, createAuthClient } from "../lib/supabase";
import type { AuthContext, Bindings, UserProfile, SubscriptionInfo } from "../types";

export const authMiddleware: MiddlewareHandler<{ Bindings: Bindings; Variables: { auth: AuthContext } }> = async (c, next) => {
  const authorization = c.req.header("Authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return c.json({ success: false, message: "Token autentikasi diperlukan." }, 401);
  }

  const token = authorization.slice(7).trim();
  const authClient = createAuthClient(c.env, token);
  const admin = createAdminClient(c.env);

  const { data: authData, error: authError } = await authClient.auth.getUser();
  if (authError || !authData.user) {
    return c.json({ success: false, message: "Sesi tidak valid." }, 401);
  }

  const { data: profile } = await admin
    .from("users")
    .select("id, tenant_id, name, email, role, assigned_location_id")
    .eq("id", authData.user.id)
    .maybeSingle<UserProfile>();

  if (!profile) {
    return c.json({ success: false, message: "Profil pengguna tidak ditemukan." }, 403);
  }

  const { data: subscription } = await admin
    .from("tenant_subscriptions")
    .select("status, created_at, current_period_end, plan_id")
    .eq("tenant_id", profile.tenant_id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<SubscriptionInfo>();

  if (!subscription) {
    return c.json({ success: false, message: "Langganan tidak ditemukan." }, 403);
  }

  const { data: plan } = await admin.from("subscription_plans").select("id, name").eq("id", subscription.plan_id).maybeSingle();
  const readOnly = subscription.status === "EXPIRED" || new Date(subscription.current_period_end).getTime() <= Date.now();

  let location: AuthContext["location"] = null;
  if (profile.assigned_location_id) {
    const { data: loc } = await admin.from("locations").select("id, name, type, is_locked").eq("id", profile.assigned_location_id).maybeSingle();
    location = loc;
  }

  c.set("auth", { user: profile, subscription: { ...subscription, plan: plan ?? null }, location, readOnly });

  if (readOnly && !["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    return c.json({ success: false, code: "SUBSCRIPTION_READ_ONLY", message: "Masa langganan habis." }, 423);
  }

  await next();
};
