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

const updateLocSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  type: z.enum(["WAREHOUSE", "STORE", "SALES_AGENT"]).optional()
}).refine((value) => Object.keys(value).length > 0);

locationRoutes.get("/", async (c) => {
  const { user, subscription } = c.get("auth");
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
    .select("id,tenant_id,name,type,is_locked,created_at")
    .eq("tenant_id", user.tenant_id)
    .order("created_at");

  if (error) {
    return c.json({ success: false, message: "Gagal memuat lokasi." }, 500);
  }
  return c.json({ success: true, data: data ?? [] });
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
  if (parsed.data.type === "SALES_AGENT" && subscription.plan?.allow_stock_transfer !== true) return c.json({ success: false, message: "Paket langganan belum mengaktifkan lokasi Stok Sales." }, 403);

  const admin = createAdminClient(c.env);
  const { data: plan, error: planError } = await admin
    .from("subscription_plans")
    .select("id,max_warehouses,max_sales_or_stores")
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
    .select("id,tenant_id,name,type,is_locked,created_at")
    .single();

  if (error?.message.includes("QUOTA_EXCEEDED_WAREHOUSES")) {
    return c.json({ success: false, message: "Kuota Gudang paket Anda sudah penuh." }, 403);
  }
  if (error?.message.includes("QUOTA_EXCEEDED_SALES_OR_STORES")) {
    return c.json({ success: false, message: "Kuota Toko/Sales paket Anda sudah penuh." }, 403);
  }
  if (error) {
    return c.json({ success: false, message: "Gagal menambah lokasi." }, 500);
  }
  return c.json({ success: true, data }, 201);
});

locationRoutes.patch("/:id", async (c) => {
  const { user, subscription } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Hanya Pemilik yang dapat mengubah lokasi." }, 403);
  const id = z.string().uuid().safeParse(c.req.param("id"));
  const parsed = updateLocSchema.safeParse(await c.req.json().catch(() => null));
  if (!id.success || !parsed.success) return c.json({ success: false, message: "Nama lokasi harus 2–120 karakter dan jenis lokasi harus valid." }, 400);

  const admin = createAdminClient(c.env);
  const { data: current, error: currentError } = await admin.from("locations").select("id,name,type")
    .eq("id", id.data).eq("tenant_id", user.tenant_id).maybeSingle();
  if (currentError) return c.json({ success: false, message: "Gagal memeriksa lokasi." }, 500);
  if (!current) return c.json({ success: false, message: "Lokasi tidak ditemukan." }, 404);

  if (parsed.data.type === "SALES_AGENT" && current.type !== "SALES_AGENT" && subscription.plan?.allow_stock_transfer !== true) return c.json({ success: false, message: "Paket langganan belum mengaktifkan lokasi Stok Sales." }, 403);
  if (parsed.data.type && parsed.data.type !== current.type && (parsed.data.type === "WAREHOUSE") !== (current.type === "WAREHOUSE")) {
    const [{ data: plan, error: planError }, { data: subRow, error: subError }, { data: locs, error: locationsError }] = await Promise.all([
      admin.from("subscription_plans").select("id,max_warehouses,max_sales_or_stores").eq("id", subscription.plan_id).single(),
      admin.from("tenant_subscriptions").select("extra_sales_slots").eq("tenant_id", user.tenant_id).order("created_at", { ascending: false }).limit(1).single(),
      admin.from("locations").select("id,type").eq("tenant_id", user.tenant_id)
    ]);
    if (planError || subError || locationsError || !plan || !subRow) return c.json({ success: false, message: "Gagal memeriksa kuota lokasi." }, 500);
    const others = (locs ?? []).filter(location => location.id !== current.id);
    const warehouseCount = others.filter(location => location.type === "WAREHOUSE").length;
    const fieldCount = others.filter(location => location.type !== "WAREHOUSE").length;
    if (parsed.data.type === "WAREHOUSE" && warehouseCount >= plan.max_warehouses) return c.json({ success: false, message: "Kuota Gudang paket Anda sudah penuh." }, 403);
    if (parsed.data.type !== "WAREHOUSE" && fieldCount >= plan.max_sales_or_stores + subRow.extra_sales_slots) return c.json({ success: false, message: "Kuota Toko/Sales paket Anda sudah penuh." }, 403);
  }

  const { data, error } = await admin.from("locations").update(parsed.data)
    .eq("id", id.data).eq("tenant_id", user.tenant_id).select("id,tenant_id,name,type,is_locked,created_at").single();
  if (error?.message.includes("QUOTA_EXCEEDED_WAREHOUSES")) {
    return c.json({ success: false, message: "Kuota Gudang paket Anda sudah penuh." }, 403);
  }
  if (error?.message.includes("QUOTA_EXCEEDED_SALES_OR_STORES")) {
    return c.json({ success: false, message: "Kuota Toko/Sales paket Anda sudah penuh." }, 403);
  }
  if (error || !data) return c.json({ success: false, message: "Gagal memperbarui lokasi." }, 500);
  if (!(await writeTenantAuditLog(c.env, { tenantId: user.tenant_id, actorUserId: user.id, action: "LOCATION_UPDATED", entityType: "location", entityId: data.id, summary: "Lokasi diperbarui: " + data.name, metadata: { name_changed: parsed.data.name !== undefined && parsed.data.name !== current.name, type_changed: parsed.data.type !== undefined && parsed.data.type !== current.type } }))) return c.json({ success: false, message: "Lokasi diperbarui, tetapi audit gagal dicatat." }, 503);
  return c.json({ success: true, data });
});

locationRoutes.delete("/:id", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Hanya Pemilik yang dapat menghapus lokasi." }, 403);
  const id = z.string().uuid().safeParse(c.req.param("id"));
  if (!id.success) return c.json({ success: false, message: "ID lokasi tidak valid." }, 400);
  const admin = createAdminClient(c.env);
  const { data: location, error: locationError } = await admin.from("locations").select("id,name")
    .eq("id", id.data).eq("tenant_id", user.tenant_id).maybeSingle();
  if (locationError) return c.json({ success: false, message: "Gagal memeriksa lokasi." }, 500);
  if (!location) return c.json({ success: false, message: "Lokasi tidak ditemukan." }, 404);

  const checks = await Promise.all([
    admin.from("transactions").select("id").eq("tenant_id", user.tenant_id).eq("location_id", id.data).limit(1),
    admin.from("location_stocks").select("id").eq("tenant_id", user.tenant_id).eq("location_id", id.data).gt("quantity", 0).limit(1),
    admin.from("customer_returns").select("id").eq("tenant_id", user.tenant_id).eq("return_location_id", id.data).limit(1),
    admin.from("stock_ledgers").select("id").eq("tenant_id", user.tenant_id).eq("location_id", id.data).limit(1),
    admin.from("users").select("id").eq("tenant_id", user.tenant_id).eq("assigned_location_id", id.data).limit(1)
  ]);
  if (checks.some(check => check.error)) return c.json({ success: false, message: "Gagal memeriksa histori, stok, atau penugasan lokasi. Lokasi belum dihapus." }, 500);
  if (checks.some(check => (check.data ?? []).length > 0)) return c.json({ success: false, message: "Lokasi tidak dapat dihapus karena masih memiliki histori transaksi/retur, stok, riwayat pergerakan stok, atau karyawan yang ditugaskan. Kosongkan dan pindahkan seluruh keterkaitan terlebih dahulu." }, 409);

  const { error: deleteError } = await admin.from("locations").delete().eq("id", id.data).eq("tenant_id", user.tenant_id);
  if (deleteError) return c.json({ success: false, message: "Gagal menghapus lokasi. Periksa kembali keterkaitan data lokasi." }, 409);
  if (!(await writeTenantAuditLog(c.env, { tenantId: user.tenant_id, actorUserId: user.id, action: "LOCATION_DELETED", entityType: "location", entityId: location.id, summary: "Lokasi dihapus: " + location.name, metadata: {} }))) return c.json({ success: false, message: "Lokasi telah dihapus, tetapi audit gagal dicatat." }, 503);
  return c.json({ success: true, message: "Lokasi berhasil dihapus." });
});

locationRoutes.patch("/:id/lock", async (c) => {
  const { user } = c.get("auth");
  if (!["OWNER", "WAREHOUSE_ADMIN"].includes(user.role)) {
    return c.json({ success: false, message: "Akses ditolak." }, 403);
  }
  const id = z.string().uuid().safeParse(c.req.param("id"));
  if (!id.success) {
    return c.json({ success: false, message: "ID lokasi tidak valid." }, 400);
  }
  if (user.role === "WAREHOUSE_ADMIN" && user.assigned_location_id !== id.data) {
    return c.json({ success: false, message: "Admin gudang hanya dapat mengunci atau membuka lokasi tugasnya." }, 403);
  }

  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (typeof body?.is_locked !== "boolean") {
    return c.json({ success: false, message: "is_locked harus boolean." }, 400);
  }

  const admin = createAdminClient(c.env);
  const { data, error } = await admin
    .from("locations")
    .update({ is_locked: body.is_locked })
    .eq("id", id.data)
    .eq("tenant_id", user.tenant_id)
    .select("id,tenant_id,name,type,is_locked,created_at")
    .single();

  if (error || !data) {
    return c.json({ success: false, message: "Lokasi tidak ditemukan." }, 404);
  }
  if (!(await writeTenantAuditLog(c.env, { tenantId: user.tenant_id, actorUserId: user.id, action: body.is_locked ? "LOCATION_SHIFT_LOCKED" : "LOCATION_SHIFT_UNLOCKED", entityType: "location", entityId: data.id, summary: "Kunci sementara lokasi " + data.name + (body.is_locked ? " diaktifkan." : " dibuka."), metadata: { is_locked: data.is_locked } }))) return c.json({ success: false, message: "Status kunci lokasi berubah, tetapi audit gagal dicatat." }, 503);
  return c.json({ success: true, data });
});

export default locationRoutes;
