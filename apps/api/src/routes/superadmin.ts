import { Hono } from "hono";
import { createClient } from "@supabase/supabase-js";
import { createAdminClient } from "../lib/supabase";
import { platformAdminMiddleware } from "../middleware/platform-admin";
import type { Bindings, Variables } from "../types";

const superRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
superRoutes.use("*", platformAdminMiddleware);

async function audit(c: Parameters<typeof platformAdminMiddleware>[0] extends never ? never : any, action: string, tenantId?: string, metadata: Record<string, unknown> = {}) {
  const platformAdmin = c.get("platformAdmin");
  const { error } = await createAdminClient(c.env).from("platform_admin_audit_logs").insert({
    platform_admin_id: platformAdmin.id,
    action,
    target_tenant_id: tenantId ?? null,
    metadata
  });
  if (error) console.error("Superadmin audit write failed", error.code);
}

superRoutes.get("/me", (c) => {
  const admin = c.get("platformAdmin");
  return c.json({ success: true, data: { id: admin.id, name: admin.name, email: admin.email, role: "PLATFORM_ADMIN" } });
});

superRoutes.get("/tenants", async (c) => {
  const admin = createAdminClient(c.env);
  const [{ data: tenants, error }, { data: users, error: usersError }] = await Promise.all([
    admin.from("tenants").select("id, business_name, phone, address, is_suspended, created_at, tenant_subscriptions(id, plan_id, status, current_period_end)").order("created_at", { ascending: false }).limit(500),
    admin.from("users").select("id, tenant_id, name, email, role, is_active, created_at").order("created_at", { ascending: false }).limit(5000)
  ]);
  if (error || usersError) return c.json({ success: false, message: "Gagal memuat daftar usaha dan pengguna." }, 500);
  const usersByTenant = new Map<string, typeof users>();
  for (const user of users ?? []) {
    const list = usersByTenant.get(user.tenant_id) ?? [];
    list.push(user);
    usersByTenant.set(user.tenant_id, list);
  }
  const data = (tenants ?? []).map((tenant) => {
    const tenantUsers = usersByTenant.get(tenant.id) ?? [];
    const owner = tenantUsers.find((user) => user.role === "OWNER");
    return { ...tenant, owner: owner ? { id: owner.id, name: owner.name, email: owner.email, phone: tenant.phone } : null, users_count: tenantUsers.length, active_users_count: tenantUsers.filter((user) => user.is_active).length };
  });
  await audit(c, "VIEW_TENANT_CONTACTS", undefined, { tenant_count: data.length });
  return c.json({ success: true, data });
});

superRoutes.get("/tenants/:id/users", async (c) => {
  const tenantId = c.req.param("id");
  const { data, error } = await createAdminClient(c.env).from("users")
    .select("id, tenant_id, name, email, role, is_active, assigned_location_id, created_at")
    .eq("tenant_id", tenantId).order("created_at", { ascending: true });
  if (error) return c.json({ success: false, message: "Gagal memuat pengguna usaha." }, 500);
  await audit(c, "VIEW_TENANT_USERS", tenantId, { user_count: data?.length ?? 0 });
  return c.json({ success: true, data: data ?? [] });
});

superRoutes.get("/analytics", async (c) => {
  const from = c.req.query("from");
  const to = c.req.query("to");
  const validDate = (value?: string) => !value || (!Number.isNaN(Date.parse(value)) && value.length <= 40);
  if (!validDate(from) || !validDate(to) || (from && to && Date.parse(from) > Date.parse(to))) {
    return c.json({ success: false, message: "Rentang tanggal tidak valid." }, 400);
  }
  const admin = createAdminClient(c.env);
  let query = admin.from("transactions").select("tenant_id, total_amount, created_at").order("created_at", { ascending: false }).limit(100000);
  if (from) query = query.gte("created_at", from);
  if (to) query = query.lte("created_at", to);
  const [{ data: transactions, error }, { data: tenants, error: tenantError }] = await Promise.all([
    query,
    admin.from("tenants").select("id, business_name").limit(500)
  ]);
  if (error || tenantError) return c.json({ success: false, message: "Gagal menghitung analitik penjualan." }, 500);
  const stats = new Map<string, { omzet: number; transactions: number }>();
  for (const tx of transactions ?? []) {
    const current = stats.get(tx.tenant_id) ?? { omzet: 0, transactions: 0 };
    current.omzet += Number(tx.total_amount || 0);
    current.transactions += 1;
    stats.set(tx.tenant_id, current);
  }
  const byTenant = (tenants ?? []).map((tenant) => ({
    tenant_id: tenant.id, business_name: tenant.business_name,
    omzet: stats.get(tenant.id)?.omzet ?? 0,
    transaction_count: stats.get(tenant.id)?.transactions ?? 0
  })).sort((a, b) => b.omzet - a.omzet);
  const totalOmzet = byTenant.reduce((sum, tenant) => sum + tenant.omzet, 0);
  await audit(c, "VIEW_CROSS_TENANT_ANALYTICS", undefined, { from: from ?? null, to: to ?? null });
  return c.json({ success: true, data: { total_omzet: totalOmzet, transaction_count: (transactions ?? []).length, active_selling_tenants: byTenant.filter((tenant) => tenant.transaction_count > 0).length, tenant_count: byTenant.length, by_tenant: byTenant, from: from ?? null, to: to ?? null, note: "Omzet dihitung dari transaksi tersimpan. Retur belum dikurangkan karena skema produksi saat ini belum memiliki sumber retur terstruktur." } });
});

superRoutes.get("/reports", async (c) => {
  const status = c.req.query("status");
  const admin = createAdminClient(c.env);
  let query = admin.from("support_reports").select("*, tenants(business_name), users(name, email, role)").order("created_at", { ascending: false }).limit(200);
  if (status && ["NEW", "IN_PROGRESS", "FIXED", "CLOSED"].includes(status)) query = query.eq("status", status);
  const { data, error } = await query;
  if (error) return c.json({ success: false, message: "Gagal memuat laporan pelanggan. Pastikan migration Control Panel sudah diterapkan." }, 500);
  return c.json({ success: true, data: data ?? [] });
});

superRoutes.patch("/reports/:id", async (c) => {
  const body = await c.req.json<{ status?: unknown; admin_notes?: unknown }>().catch(() => null);
  if (!body || (body.status !== undefined && !["NEW", "IN_PROGRESS", "FIXED", "CLOSED"].includes(String(body.status))) || (body.admin_notes !== undefined && (typeof body.admin_notes !== "string" || body.admin_notes.length > 2000))) {
    return c.json({ success: false, message: "Pembaruan laporan tidak valid." }, 400);
  }
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (body.status !== undefined) update.status = body.status;
  if (body.admin_notes !== undefined) update.admin_notes = body.admin_notes;
  const { data, error } = await createAdminClient(c.env).from("support_reports").update(update).eq("id", c.req.param("id")).select("id, status, admin_notes").maybeSingle();
  if (error) return c.json({ success: false, message: "Gagal memperbarui laporan." }, 500);
  if (!data) return c.json({ success: false, message: "Laporan tidak ditemukan." }, 404);
  await audit(c, "UPDATE_SUPPORT_REPORT", undefined, { report_id: data.id, status: data.status });
  return c.json({ success: true, data });
});

superRoutes.get("/errors", async (c) => {
  const { data, error } = await createAdminClient(c.env).from("system_error_events")
    .select("id, tenant_id, request_path, request_method, error_code, message, created_at, tenants(business_name)")
    .order("created_at", { ascending: false }).limit(200);
  if (error) return c.json({ success: false, message: "Gagal memuat log error." }, 500);
  await audit(c, "VIEW_SYSTEM_ERRORS", undefined, { count: data?.length ?? 0 });
  return c.json({ success: true, data: data ?? [] });
});

superRoutes.post("/tenants/:id/password-reset", async (c) => {
  const tenantId = c.req.param("id");
  const { data: owner, error } = await createAdminClient(c.env).from("users")
    .select("email").eq("tenant_id", tenantId).eq("role", "OWNER").eq("is_active", true).limit(1).maybeSingle();
  if (error) return c.json({ success: false, message: "Gagal mencari email pemilik usaha." }, 500);
  if (!owner?.email) return c.json({ success: false, message: "Email pemilik usaha tidak ditemukan." }, 404);
  const publicClient = createClient(c.env.SUPABASE_URL, c.env.SUPABASE_ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } });
  const { error: resetError } = await publicClient.auth.resetPasswordForEmail(owner.email, { redirectTo: "https://jalurstok.my.id/" });
  if (resetError) return c.json({ success: false, message: "Gagal mengirim tautan reset kata sandi." }, 502);
  await audit(c, "SEND_OWNER_PASSWORD_RESET", tenantId, { email: owner.email });
  return c.json({ success: true, message: "Jika email terdaftar, tautan reset telah diminta untuk dikirim." });
});

superRoutes.patch("/tenants/:id/suspend", async (c) => {
  const body = await c.req.json<{ is_suspended?: unknown }>().catch(() => null);
  if (!body || typeof body.is_suspended !== "boolean") return c.json({ success: false, message: "Nilai is_suspended harus berupa boolean." }, 400);
  const { data, error } = await createAdminClient(c.env).from("tenants").update({ is_suspended: body.is_suspended }).eq("id", c.req.param("id")).select("id, business_name, is_suspended").maybeSingle();
  if (error) return c.json({ success: false, message: "Gagal memperbarui status usaha." }, 500);
  if (!data) return c.json({ success: false, message: "Usaha tidak ditemukan." }, 404);
  await audit(c, body.is_suspended ? "SUSPEND_TENANT" : "REACTIVATE_TENANT", data.id);
  return c.json({ success: true, data });
});

export default superRoutes;
