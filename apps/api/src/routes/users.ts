import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";

const routes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const createSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(72),
  role: z.enum(["WAREHOUSE_ADMIN", "CASHIER", "SALES"]),
  assigned_location_id: z.string().uuid().nullable().optional()
});
const patchSchema = z.object({
  is_active: z.boolean().optional(),
  assigned_location_id: z.string().uuid().nullable().optional()
}).refine((v) => Object.keys(v).length > 0);

routes.get("/", async (c) => {
  const auth = c.get("auth");
  if (auth.user.role !== "OWNER") return c.json({ success: false, message: "Akses ditolak." }, 403);
  const admin = createAdminClient(c.env);
  const { data, error } = await admin.from("users")
    .select("id, tenant_id, name, email, role, assigned_location_id, is_active, created_at")
    .eq("tenant_id", auth.user.tenant_id).order("created_at", { ascending: true });
  if (error) return c.json({ success: false, message: "Gagal memuat akun karyawan." }, 500);
  const locations = await admin.from("locations").select("id, name, type").eq("tenant_id", auth.user.tenant_id);
  if (locations.error) return c.json({ success: false, message: "Gagal memuat lokasi." }, 500);
  const byId = new Map((locations.data ?? []).map((l) => [l.id, l]));
  return c.json({ success: true, data: (data ?? []).map((u) => ({ ...u, location: u.assigned_location_id ? byId.get(u.assigned_location_id) ?? null : null })) });
});

routes.post("/", async (c) => {
  const auth = c.get("auth");
  if (auth.user.role !== "OWNER") return c.json({ success: false, message: "Akses ditolak." }, 403);
  const parsed = createSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data akun karyawan tidak valid." }, 400);
  const input = parsed.data;
  const admin = createAdminClient(c.env);
  if (input.assigned_location_id) {
    const { data: location, error } = await admin.from("locations").select("id")
      .eq("id", input.assigned_location_id).eq("tenant_id", auth.user.tenant_id).maybeSingle();
    if (error) return c.json({ success: false, message: "Gagal memeriksa lokasi." }, 500);
    if (!location) return c.json({ success: false, message: "Lokasi bukan milik usaha ini." }, 400);
  }
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email: input.email, password: input.password, email_confirm: true, user_metadata: { full_name: input.name }
  });
  if (createError || !created.user) return c.json({ success: false, message: createError?.message ?? "Gagal membuat akun autentikasi." }, 400);
  const { data, error } = await admin.from("users").insert({
    id: created.user.id, tenant_id: auth.user.tenant_id, name: input.name, email: input.email,
    role: input.role, assigned_location_id: input.assigned_location_id ?? null, is_active: true
  }).select("id, tenant_id, name, email, role, assigned_location_id, is_active, created_at").single();
  if (error || !data) {
    const { error: rollbackError } = await admin.auth.admin.deleteUser(created.user.id);
    if (rollbackError) console.error("Failed to roll back employee auth user", rollbackError.message);
    return c.json({ success: false, message: "Gagal menyimpan profil karyawan; akun autentikasi dibatalkan." }, 500);
  }
  return c.json({ success: true, data }, 201);
});

routes.patch("/:id", async (c) => {
  const auth = c.get("auth");
  if (auth.user.role !== "OWNER") return c.json({ success: false, message: "Akses ditolak." }, 403);
  const id = c.req.param("id");
  const parsed = patchSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data perubahan akun tidak valid." }, 400);
  if (id === auth.user.id && parsed.data.is_active === false) {
    return c.json({ success: false, message: "Owner tidak dapat menonaktifkan akunnya sendiri." }, 400);
  }
  const admin = createAdminClient(c.env);
  if (parsed.data.assigned_location_id) {
    const { data: location, error } = await admin.from("locations").select("id")
      .eq("id", parsed.data.assigned_location_id).eq("tenant_id", auth.user.tenant_id).maybeSingle();
    if (error) return c.json({ success: false, message: "Gagal memeriksa lokasi." }, 500);
    if (!location) return c.json({ success: false, message: "Lokasi bukan milik usaha ini." }, 400);
  }
  const { data, error } = await admin.from("users").update(parsed.data)
    .eq("id", id).eq("tenant_id", auth.user.tenant_id)
    .select("id, tenant_id, name, email, role, assigned_location_id, is_active, created_at").maybeSingle();
  if (error) return c.json({ success: false, message: "Gagal memperbarui akun." }, 500);
  if (!data) return c.json({ success: false, message: "Akun tidak ditemukan." }, 404);
  return c.json({ success: true, data });
});

export default routes;
