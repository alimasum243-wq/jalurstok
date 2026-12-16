import { Hono } from "hono";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";

const superRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

superRoutes.use("*", async (c, next) => {
  const { user } = c.get("auth");
  const { data: adminRow } = await createAdminClient(c.env).from("platform_admins").select("id").eq("email", user.email).maybeSingle();
  if (user.role !== "SUPER_ADMIN" && !adminRow) return c.json({ success: false, message: "Khusus Superadmin." }, 403);
  await next();
});

superRoutes.get("/tenants", async (c) => {
  const { data } = await createAdminClient(c.env).from("tenants").select("*, tenant_subscriptions(*)").order("created_at", { ascending: false });
  return c.json({ success: true, data: data ?? [] });
});

superRoutes.patch("/tenants/:id/suspend", async (c) => {
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  const { data, error } = await createAdminClient(c.env).from("tenants").update({ is_suspended: Boolean(body?.is_suspended) }).eq("id", c.req.param("id")).select("*").single();
  if (error || !data) return c.json({ success: false, message: "Tenant tidak ditemukan." }, 404);
  return c.json({ success: true, data });
});

export default superRoutes;
