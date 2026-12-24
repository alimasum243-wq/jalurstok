import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";
import { writeTenantAuditLog } from "../lib/tenant-audit";

const routes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const createSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  password: z.string().min(6).max(72),
  role: z.enum(["WAREHOUSE_ADMIN", "CASHIER", "SALES"]),
  assigned_location_id: z.string().uuid().nullable().optional()
});
const patchSchema = z.object({
  email: z.string().trim().email().max(254).optional(),
  name: z.string().trim().min(2).max(120).optional(),
  role: z.enum(["WAREHOUSE_ADMIN", "CASHIER", "SALES"]).optional(),
  password: z.string().min(6).max(72).optional(),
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
  const planId = auth.subscription.plan_id;
  const starterRoleMessage = "Paket Starter hanya mendukung 1 akun Kasir. Upgrade paket untuk menambahkan Admin Gudang atau Sales.";
  if (planId === "STARTER" && parsed.data.role !== "CASHIER") return c.json({ success: false, message: starterRoleMessage }, 403);
  if (parsed.data.role === "SALES" && auth.subscription.plan?.allow_stock_transfer !== true) return c.json({ success: false, message: "Paket langganan belum mengaktifkan akun tim Sales." }, 403);
  const { data: planLimit, error: planLimitError } = await admin.from("subscription_plans").select("id,max_staff").eq("id",planId).maybeSingle();
  if (planLimitError || !planLimit) return c.json({ success: false, message: "Kuota staf paket belum dapat diverifikasi." }, 500);
  if (planLimit.max_staff === 0) return c.json({ success: false, message: "Paket Starter dirancang untuk Owner yang mengelola usaha sendiri. Upgrade ke Pro untuk mulai menambahkan tim." }, 403);
  const { count: activeStaff, error: staffCountError } = await admin.from("users").select("id", { count: "exact", head: true }).eq("tenant_id", auth.user.tenant_id).eq("is_active", true).neq("role", "OWNER");
  if (staffCountError) return c.json({ success: false, message: "Kuota staf aktif belum dapat diperiksa." }, 500);
  if ((activeStaff ?? 0) >= planLimit.max_staff) return c.json({ success: false, message: "Kuota paket saat ini maksimal " + planLimit.max_staff + " staf aktif. Upgrade paket untuk menambah tim." }, 403);
  if (input.assigned_location_id) {
    const { data: location, error } = await admin.from("locations").select("id")
      .eq("id", input.assigned_location_id).eq("tenant_id", auth.user.tenant_id).maybeSingle();
    if (error) return c.json({ success: false, message: "Gagal memeriksa lokasi." }, 500);
    if (!location) return c.json({ success: false, message: "Lokasi bukan milik usaha ini." }, 400);
  }
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email: input.email, password: input.password, email_confirm: true, user_metadata: { full_name: input.name }
  });
  if (createError || !created.user) {
    const duplicateEmail = /already registered|user exists|email.*exists|already been registered/i.test(createError?.message ?? "");
    return c.json({
      success: false,
      message: duplicateEmail ? "Email sudah terdaftar. Gunakan email lain." : "Gagal membuat akun karyawan. Periksa data dan coba kembali."
    }, duplicateEmail ? 409 : 400);
  }
  const { data, error } = await admin.from("users").insert({
    id: created.user.id, tenant_id: auth.user.tenant_id, name: input.name, email: input.email,
    role: input.role, assigned_location_id: input.assigned_location_id ?? null, is_active: true
  }).select("id, tenant_id, name, email, role, assigned_location_id, is_active, created_at").single();
  if (error || !data) {
    const { error: rollbackError } = await admin.auth.admin.deleteUser(created.user.id);
    if (rollbackError) console.error("Failed to roll back employee auth user");
    if (error?.message.includes("ROLE_LOCKED_STARTER")) return c.json({ success: false, message: starterRoleMessage }, 403);
    if (error?.message.includes("QUOTA_EXCEEDED_STAFF")) {
      const limit = Number(error.message.match(/QUOTA_EXCEEDED_STAFF:(\d+)/)?.[1]);
      return c.json({ success: false, message: Number.isFinite(limit) ? "Kuota paket saat ini maksimal " + limit + " staf aktif. Upgrade paket untuk menambah tim." : "Kuota staf aktif paket Anda sudah penuh. Upgrade paket untuk menambah tim." }, 403);
    }
    return c.json({ success: false, message: "Gagal menyimpan profil karyawan; akun autentikasi dibatalkan." }, 500);
  }
  if (!(await writeTenantAuditLog(c.env, { tenantId: auth.user.tenant_id, actorUserId: auth.user.id, action: "EMPLOYEE_CREATED", entityType: "user", entityId: data.id, summary: "Karyawan ditambahkan: " + data.name, metadata: { role: data.role, assigned_location_id: data.assigned_location_id } }))) return c.json({ success: false, message: "Akun karyawan tersimpan, tetapi audit gagal dicatat." }, 503);
  return c.json({ success: true, data }, 201);
});

routes.delete("/:id", async (c) => {
  const auth = c.get("auth");
  if (auth.user.role !== "OWNER") return c.json({ success: false, message: "Akses ditolak." }, 403);
  const parsedId = z.string().uuid().safeParse(c.req.param("id"));
  if (!parsedId.success) return c.json({ success: false, message: "ID akun tidak valid." }, 400);
  const userId = parsedId.data;
  if (userId === auth.user.id) return c.json({ success: false, message: "Akun yang sedang digunakan tidak dapat dihapus." }, 400);

  const admin = createAdminClient(c.env);
  const { data: target, error: targetError } = await admin.from("users")
    .select("id,tenant_id,name,email,role,assigned_location_id,is_active,created_at")
    .eq("id", userId).eq("tenant_id", auth.user.tenant_id).maybeSingle();
  if (targetError) return c.json({ success: false, message: "Gagal memeriksa akun karyawan." }, 500);
  if (!target) return c.json({ success: false, message: "Akun tidak ditemukan." }, 404);
  if (target.role === "OWNER") return c.json({ success: false, message: "Akun Owner tidak dapat dihapus melalui pengelolaan karyawan." }, 403);

  const historyChecks = await Promise.all([
    admin.from("transactions").select("id").eq("tenant_id", auth.user.tenant_id).eq("user_id", userId).limit(1),
    admin.from("transactions").select("id").eq("tenant_id", auth.user.tenant_id).eq("voided_by", userId).limit(1),
    admin.from("stock_ledgers").select("id").eq("tenant_id", auth.user.tenant_id).eq("created_by", userId).limit(1),
    admin.from("stock_transfers").select("id").eq("tenant_id", auth.user.tenant_id).eq("created_by", userId).limit(1),
    admin.from("sales_stock_returns").select("id").eq("tenant_id", auth.user.tenant_id).eq("created_by", userId).limit(1),
    admin.from("stock_opnames").select("id").eq("tenant_id", auth.user.tenant_id).eq("created_by", userId).limit(1),
    admin.from("inventory_cost_adjustments").select("id").eq("tenant_id", auth.user.tenant_id).eq("created_by", userId).limit(1),
    admin.from("stock_purchases").select("id").eq("tenant_id", auth.user.tenant_id).eq("created_by", userId).limit(1),
    admin.from("cash_reconciliations").select("id").eq("tenant_id", auth.user.tenant_id).eq("reviewed_by", userId).limit(1),
    admin.from("cash_reconciliations").select("id").eq("tenant_id", auth.user.tenant_id).eq("created_by", userId).limit(1),
    admin.from("operating_expenses").select("id").eq("tenant_id", auth.user.tenant_id).eq("created_by", userId).limit(1),
    admin.from("sales_deposits").select("id").eq("tenant_id", auth.user.tenant_id).eq("sales_user_id", userId).limit(1),
    admin.from("sales_deposits").select("id").eq("tenant_id", auth.user.tenant_id).eq("reviewed_by", userId).limit(1),
    admin.from("transaction_returns").select("id").eq("tenant_id", auth.user.tenant_id).eq("created_by", userId).limit(1),
    admin.from("product_import_batches").select("id").eq("tenant_id", auth.user.tenant_id).eq("created_by", userId).limit(1),
    admin.from("inventory_idempotency_keys").select("operation").eq("tenant_id", auth.user.tenant_id).eq("created_by", userId).limit(1),
    admin.from("customer_returns").select("id").eq("tenant_id", auth.user.tenant_id).eq("created_by", userId).limit(1),
    admin.from("team_activities").select("id").eq("tenant_id", auth.user.tenant_id).eq("assigned_to", userId).limit(1),
    admin.from("team_activities").select("id").eq("tenant_id", auth.user.tenant_id).eq("created_by", userId).limit(1),
    admin.from("team_activities").select("id").eq("tenant_id", auth.user.tenant_id).eq("completed_by", userId).limit(1),
    admin.from("tenant_audit_logs").select("id").eq("tenant_id", auth.user.tenant_id).eq("actor_user_id", userId).limit(1)
  ]);
  if (historyChecks.some(result => result.error)) {
    console.error("Employee history check failed", { userId, tenantId: auth.user.tenant_id });
    return c.json({ success: false, message: "Riwayat operasional belum dapat diverifikasi. Akun tidak dihapus." }, 500);
  }
  if (historyChecks.some(result => (result.data ?? []).length > 0)) {
    return c.json({ success: false, message: "Akun memiliki riwayat operasional sehingga tidak dapat dihapus permanen. Gunakan Nonaktifkan agar arsip nota dan audit tetap utuh." }, 409);
  }

  const { error: profileDeleteError } = await admin.from("users").delete()
    .eq("id", userId).eq("tenant_id", auth.user.tenant_id);
  if (profileDeleteError) {
    console.error("Employee profile deletion failed", { userId, code: profileDeleteError.code });
    return c.json({ success: false, message: "Akun karyawan gagal dihapus." }, 500);
  }

  const { error: authDeleteError } = await admin.auth.admin.deleteUser(userId);
  if (authDeleteError) {
    const { error: restoreError } = await admin.from("users").insert({
      ...target
    });
    if (restoreError) console.error("Employee profile rollback failed after auth deletion error", { userId, code: restoreError.code });
    console.error("Employee auth deletion failed", { userId });
    return c.json({ success: false, message: restoreError
      ? "Penghapusan akun gagal dan pemulihan profil memerlukan bantuan administrator."
      : "Akun autentikasi gagal dihapus. Profil karyawan telah dipulihkan." }, 500);
  }

  if (!(await writeTenantAuditLog(c.env, {
    tenantId: auth.user.tenant_id, actorUserId: auth.user.id, action: "EMPLOYEE_DELETED",
    entityType: "user", entityId: userId,
    summary: "Akun karyawan dihapus: " + target.name,
    metadata: { role: target.role, email: target.email }
  }))) return c.json({ success: false, message: "Akun terhapus, tetapi audit gagal dicatat. Hubungi administrator." }, 503);

  return c.json({ success: true, message: "Akun karyawan berhasil dihapus." });
});

routes.patch("/:id", async (c) => {
  const auth = c.get("auth");
  if (auth.user.role !== "OWNER") return c.json({ success: false, message: "Akses ditolak." }, 403);
  const id = z.string().uuid().safeParse(c.req.param("id"));
  if (!id.success) return c.json({ success: false, message: "ID akun tidak valid." }, 400);
  const userId = id.data;
  const parsed = patchSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data perubahan akun tidak valid." }, 400);
  const admin = createAdminClient(c.env);
  const { data: target, error: targetError } = await admin.from("users")
    .select("id, tenant_id, name, email, role, assigned_location_id, is_active, created_at")
    .eq("id", userId).eq("tenant_id", auth.user.tenant_id).maybeSingle();
  if (targetError) return c.json({ success: false, message: "Gagal memeriksa akun karyawan." }, 500);
  if (!target) return c.json({ success: false, message: "Akun tidak ditemukan." }, 404);

  const isSelf = userId === auth.user.id;
  const planId = auth.subscription.plan_id;
  const starterRoleMessage = "Paket Starter hanya mendukung 1 akun Kasir. Upgrade paket untuk menambahkan Admin Gudang atau Sales.";
  const changesRole = parsed.data.role !== undefined && parsed.data.role !== target.role;
  if (changesRole && planId === "STARTER" && parsed.data.role !== "CASHIER") return c.json({ success: false, message: starterRoleMessage }, 403);
  if (changesRole && parsed.data.role === "SALES" && target.role !== "SALES" && auth.subscription.plan?.allow_stock_transfer !== true) return c.json({ success: false, message: "Paket langganan belum mengaktifkan akun tim Sales." }, 403);
  const changesEmail = parsed.data.email !== undefined && parsed.data.email !== target.email;
  const changesStatus = parsed.data.is_active !== undefined && parsed.data.is_active !== target.is_active;
  const deactivating = parsed.data.is_active === false && target.is_active;
  const reactivating = parsed.data.is_active === true && !target.is_active;
  if (reactivating && target.role !== "OWNER" && planId === "STARTER" && (parsed.data.role ?? target.role) !== "CASHIER") return c.json({ success: false, message: starterRoleMessage }, 403);
  if (reactivating && target.role !== "OWNER") {
    const { data: planLimit, error: planLimitError } = await admin.from("subscription_plans").select("id,max_staff").eq("id", auth.subscription.plan_id).maybeSingle();
    if (planLimitError || !planLimit) return c.json({ success: false, message: "Kuota staf paket belum dapat diverifikasi." }, 500);
    if (planLimit.max_staff === 0) return c.json({ success: false, message: "Paket Starter dirancang untuk Owner yang mengelola usaha sendiri. Upgrade ke Pro untuk mulai menambahkan tim." }, 403);
    const { count: activeStaff, error: staffCountError } = await admin.from("users").select("id", { count: "exact", head: true }).eq("tenant_id", auth.user.tenant_id).eq("is_active", true).neq("role", "OWNER");
    if (staffCountError) return c.json({ success: false, message: "Kuota staf aktif belum dapat diperiksa." }, 500);
    if ((activeStaff ?? 0) >= planLimit.max_staff) return c.json({ success: false, message: "Kuota paket saat ini maksimal " + planLimit.max_staff + " staf aktif. Upgrade paket untuk mengaktifkan staf ini." }, 403);
  }
  const changesLocation = parsed.data.assigned_location_id !== undefined && parsed.data.assigned_location_id !== target.assigned_location_id;
  const resettingPassword = typeof parsed.data.password === "string";
  if (target.role === "OWNER" && (
    (!isSelf && (changesRole || changesStatus || changesLocation || resettingPassword || changesEmail)) ||
    (isSelf && (changesRole || deactivating))
  )) {
    return c.json({ success: false, message: "Perubahan peran, status, atau kata sandi akun Owner dibatasi untuk melindungi akun utama." }, 403);
  }
  if (isSelf && (changesRole || deactivating)) {
    return c.json({ success: false, message: "Owner tidak dapat mengubah peran atau menonaktifkan akunnya sendiri." }, 400);
  }

  const { password, email, ...otherProfileUpdates } = parsed.data;
  const profileUpdates = { ...otherProfileUpdates, ...(changesEmail && email ? { email } : {}) };
  if (target.role === "OWNER" && changesEmail) return c.json({ success: false, message: "Email akun Pemilik utama tidak dapat diubah melalui pengelolaan karyawan." }, 403);
  if (profileUpdates.assigned_location_id) {
    const { data: location, error } = await admin.from("locations").select("id")
      .eq("id", profileUpdates.assigned_location_id).eq("tenant_id", auth.user.tenant_id).maybeSingle();
    if (error) return c.json({ success: false, message: "Gagal memeriksa lokasi." }, 500);
    if (!location) return c.json({ success: false, message: "Lokasi bukan milik usaha ini." }, 400);
  }

  if (changesEmail && email) {
    const { error: emailError } = await admin.auth.admin.updateUserById(userId, { email, email_confirm: true });
    if (emailError) {
      const duplicateEmail = /already registered|user exists|email.*exists|already been registered|duplicate/i.test(emailError.message);
      return c.json({ success: false, message: duplicateEmail ? "Email sudah digunakan akun lain. Gunakan email berbeda." : "Gagal mengubah email akun karyawan." }, duplicateEmail ? 409 : 400);
    }
  }

  if (password) {
    const { error: passwordError } = await admin.auth.admin.updateUserById(userId, { password });
    if (passwordError) return c.json({ success: false, message: "Gagal mengubah kata sandi akun. Tidak ada perubahan profil yang disimpan." }, 500);
  }

  let data = target;
  if (Object.keys(profileUpdates).length > 0) {
    const { data: updated, error } = await admin.from("users").update(profileUpdates)
      .eq("id", userId).eq("tenant_id", auth.user.tenant_id)
      .select("id, tenant_id, name, email, role, assigned_location_id, is_active, created_at").maybeSingle();
    if (error) {
      if (changesEmail && email) {
        const { error: rollbackError } = await admin.auth.admin.updateUserById(userId, { email: target.email, email_confirm: true });
        if (rollbackError) console.error("Failed to roll back employee auth email after profile update failure");
      }
      if (error.message.includes("ROLE_LOCKED_STARTER")) return c.json({ success: false, message: starterRoleMessage }, 403);
      if (error.message.includes("QUOTA_EXCEEDED_STAFF")) {
        const limit = Number(error.message.match(/QUOTA_EXCEEDED_STAFF:(\d+)/)?.[1]);
        return c.json({ success: false, message: Number.isFinite(limit) ? "Kuota paket saat ini maksimal " + limit + " staf aktif. Upgrade paket untuk mengaktifkan staf ini." : "Kuota staf aktif paket Anda sudah penuh. Upgrade paket untuk mengaktifkan staf ini." }, 403);
      }
      return c.json({ success: false, message: changesEmail ? "Profil gagal diperbarui. Email autentikasi dikembalikan ke alamat sebelumnya." : password ? "Kata sandi telah diubah, tetapi profil gagal diperbarui. Muat ulang data sebelum mencoba kembali." : "Gagal memperbarui akun." }, 500);
    }
    if (!updated) {
      if (changesEmail && email) {
        const { error: rollbackError } = await admin.auth.admin.updateUserById(userId, { email: target.email, email_confirm: true });
        if (rollbackError) console.error("Failed to roll back employee auth email after missing profile update");
      }
      return c.json({ success: false, message: "Akun tidak ditemukan. Email autentikasi dikembalikan ke alamat sebelumnya jika sudah berubah." }, 404);
    }
    data = updated;
  }

  const metadata = { ...otherProfileUpdates, ...(changesEmail ? { email_changed: true } : {}), ...(password ? { password_reset: true } : {}) };
  if (!(await writeTenantAuditLog(c.env, { tenantId: auth.user.tenant_id, actorUserId: auth.user.id, action: "EMPLOYEE_UPDATED", entityType: "user", entityId: data.id, summary: "Data karyawan diperbarui: " + data.name, metadata }))) return c.json({ success: false, message: "Akun diperbarui, tetapi audit gagal dicatat." }, 503);
  return c.json({ success: true, data });
});

export default routes;
