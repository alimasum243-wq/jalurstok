import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";

const superRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const suspendSchema = z.object({ is_suspended: z.boolean() });

superRoutes.use("*", async (c, next) => {
  const { user } = c.get("auth");
  const { data: adminRow, error } = await createAdminClient(c.env)
    .from("platform_admins")
    .select("id")
    .eq("email", user.email)
    .maybeSingle();

  if (error) {
    return c.json({ success: false, message: "Gagal memeriksa hak superadmin." }, 500);
  }
  if (user.role !== "SUPER_ADMIN" && !adminRow) {
    return c.json({ success: false, message: "Khusus Superadmin." }, 403);
  }
  await next();
});

superRoutes.get("/tenants", async (c) => {
  const { data, error } = await createAdminClient(c.env)
    .from("tenants")
    .select("*, tenant_subscriptions(*)")
    .order("created_at", { ascending: false });

  if (error) {
    return c.json({ success: false, message: "Gagal memuat daftar usaha." }, 500);
  }
  return c.json({ success: true, data: data ?? [] });
});

superRoutes.patch("/tenants/:id/suspend", async (c) => {
  const parsed = suspendSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ success: false, message: "is_suspended harus berupa boolean." }, 400);
  }

  const { data, error } = await createAdminClient(c.env)
    .from("tenants")
    .update({ is_suspended: parsed.data.is_suspended })
    .eq("id", c.req.param("id"))
    .select("*")
    .single();

  if (error || !data) {
    return c.json({ success: false, message: "Tenant tidak ditemukan." }, 404);
  }
  return c.json({ success: true, data });
});

export default superRoutes;
