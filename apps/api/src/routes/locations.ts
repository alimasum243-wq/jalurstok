import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";
import { writeTenantAuditLog } from "../lib/tenant-audit";

const locationRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

const createLocSchema = z.object({
  name: z.string().trim().min(2).max(120),
  type: z.enum(["WAREHOUSE", "STORE", "SALES_AGENT"])
});

locationRoutes.get("/", async (c) => {
  const { user } = c.get("auth");
  const admin = createAdminClient(c.env);

  if (user.role === "CASHIER" || user.role === "SALES") {
    if (!user.assigned_location_id) {
      return c.json({ success: true, data: [] });
    }
    const { data, error } = await admin
      .from("locations")
      .select("id, tenant_id, name, type, is_locked, created_at")
      .eq("tenant_id", user.tenant_id)
      .eq("id", user.assigned_location_id)
      .maybeSingle();

    if (error) {
      return c.json({ success: false, message: "Gagal memuat lokasi." }, 500);
    }
    return c.json({ success: true, data: data ? [data] : [] });
  }

  if (!["OWNER", "WAREHOUSE_ADMIN"].includes(user.role)) {
    return c.json({ success: false, message: "Akses ditolak." }, 403);
  }

  const { data, error } = await admin
    .from("locations")
    .select("*")
    .eq("tenant_id", user.tenant_id)
    .order("created_at");

  if (error) {
    return c.json({ success: false, message: "Gagal memuat lokasi." }, 500);
  }
  return c.json({ success: true, data });
});

locationRoutes.post("/", async (c) => {
  const { user, subscription } = c.get("auth");
  if (user.role !== "OWNER") {
    return c.json({ success: false, message: "Hanya Pemilik yang dapat menambah lokasi." }, 403);
  }

  const parsed = createLocSchema.safeParse(await c.req.json<Record<string, unknown>>().catch(() => null));
  if (!parsed.success) {
    return c.json({ success: false, message: "Data lokasi tidak valid." }, 400);
  }

  const admin = createAdminClient(c.env);
  const { data: plan, error: planError } = await admin
    .from("subscription_plans")
    .select("*")
    .eq("id", subscription.plan_id)
    .single();
  const { data: subRow, error: subError } = await admin
    .from("tenant_subscriptions")
    .select("extra_sales_slots")
    .eq("tenant_id", user.tenant_id)
    .order("created_at", { ascending: false })
    .limit(1)
    .single();
  const { data: locs, error: locationsError } = await admin
    .from("locations")
    .select("type")
    .eq("tenant_id", user.tenant_id);

  if (planError || subError || locationsError || !plan || !subRow) {
    return c.json({ success: false, message: "Gagal memeriksa kuota lokasi." }, 500);
  }

  const whCount = (locs ?? []).filter((location) => location.type === "WAREHOUSE").length;
  const fieldCount = (locs ?? []).filter((location) => location.type !== "WAREHOUSE").length;
  const maxField = plan.max_sales_or_stores + subRow.extra_sales_slots;

  if (parsed.data.type === "WAREHOUSE" && whCount >= plan.max_warehouses) {
    return c.json({ success: false, message: "Kuota Gudang paket Anda sudah penuh." }, 403);
  }
  if (parsed.data.type !== "WAREHOUSE" && fieldCount >= maxField) {
    return c.json({ success: false, message: "Kuota Toko/Sales paket Anda sudah penuh." }, 403);
  }

  const { data, error } = await admin
    .from("locations")
    .insert({ ...parsed.data, tenant_id: user.tenant_id })
    .select("*")
    .single();

  if (error) {
    return c.json({ success: false, message: "Gagal menambah lokasi." }, 500);
  }
  return c.json({ success: true, data }, 201);
});

locationRoutes.patch("/:id/lock", async (c) => {
  const { user } = c.get("auth");
  if (!["OWNER", "WAREHOUSE_ADMIN"].includes(user.role)) {
    return c.json({ success: false, message: "Akses ditolak." }, 403);
  }

  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (typeof body?.is_locked !== "boolean") {
    return c.json({ success: false, message: "is_locked harus boolean." }, 400);
  }

  const admin = createAdminClient(c.env);
  const { data, error } = await admin
    .from("locations")
    .update({ is_locked: body.is_locked })
    .eq("id", c.req.param("id"))
    .eq("tenant_id", user.tenant_id)
    .select("*")
    .single();

  if (error || !data) {
    return c.json({ success: false, message: "Lokasi tidak ditemukan." }, 404);
  }
  if (!(await writeTenantAuditLog(c.env, { tenantId: user.tenant_id, actorUserId: user.id, action: body.is_locked ? "LOCATION_SHIFT_LOCKED" : "LOCATION_SHIFT_UNLOCKED", entityType: "location", entityId: data.id, summary: "Shift lokasi " + data.name + (body.is_locked ? " dikunci." : " dibuka."), metadata: { is_locked: data.is_locked } }))) return c.json({ success: false, message: "Status shift berubah, tetapi audit gagal dicatat." }, 503);
  return c.json({ success: true, data });
});

export default locationRoutes;
