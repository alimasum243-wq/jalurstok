import { Hono } from "hono";
import { createAdminClient } from "../lib/supabase";
import { platformAdminMiddleware } from "../middleware/platform-admin";
import type { Bindings, Variables } from "../types";

const superRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

superRoutes.use("*", platformAdminMiddleware);

superRoutes.get("/me", (c) => {
  const admin = c.get("platformAdmin");
  return c.json({
    success: true,
    data: {
      id: admin.id,
      name: admin.name,
      email: admin.email,
      role: "PLATFORM_ADMIN"
    }
  });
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
  const body = await c.req.json<{ is_suspended?: unknown }>().catch(() => null);

  if (!body || typeof body.is_suspended !== "boolean") {
    return c.json({ success: false, message: "Nilai is_suspended harus berupa boolean." }, 400);
  }

  const { data, error } = await createAdminClient(c.env)
    .from("tenants")
    .update({ is_suspended: body.is_suspended })
    .eq("id", c.req.param("id"))
    .select("id, business_name, is_suspended")
    .maybeSingle();

  if (error) {
    return c.json({ success: false, message: "Gagal memperbarui status usaha." }, 500);
  }

  if (!data) {
    return c.json({ success: false, message: "Usaha tidak ditemukan." }, 404);
  }

  return c.json({ success: true, data });
});

export default superRoutes;
