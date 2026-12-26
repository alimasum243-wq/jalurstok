import { Hono } from "hono";
import { createAdminClient } from "../lib/supabase";
import { platformAdminMiddleware } from "../middleware/platform-admin";
import { z } from "zod";
import type { Bindings, Variables } from "../types";
import { queryInBatches } from "../lib/query-in-batches.mjs";
import { fetchAllPages } from "../lib/fetch-all-pages";
import { redactErrorPath, redactSensitiveText } from "../lib/error-redaction.mjs";
import {
  PLATFORM_ANNOUNCEMENTS_COLUMNS,
  PLATFORM_BILLING_RECORDS_LIST_COLUMNS,
  PLATFORM_BILLING_RECORDS_STATUS_COLUMNS,
  PLATFORM_BILLING_RECORDS_WRITE_COLUMNS,
  PLATFORM_SETTINGS_COLUMNS,
  SUPPORT_REPORTS_ADMIN_COLUMNS
} from "../lib/query-columns";

const superRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
superRoutes.use("*", platformAdminMiddleware);

async function audit(c: any, action: string, tenantId?: string, metadata: Record<string, unknown> = {}): Promise<boolean> {
  try {
    const platformAdmin = c.get("platformAdmin");
    const { error } = await createAdminClient(c.env).from("platform_admin_audit_logs").insert({
      platform_admin_id: platformAdmin.id,
      action,
      target_tenant_id: tenantId ?? null,
      metadata
    });
    if (error) {
      console.error("Superadmin audit write failed", error.code);
      return false;
    }
    return true;
  } catch {
    console.error("Superadmin audit write failed");
    return false;
  }
}

async function requireAudit(c: any, action: string, tenantId?: string, metadata: Record<string, unknown> = {}) {
  if (await audit(c, action, tenantId, metadata)) return null;
  return c.json({ success: false, message: "Pencatatan keamanan gagal. Operasi dibatalkan." }, 503);
}


superRoutes.post("/maintenance/cleanup-logs", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parsed = z.object({ days: z.number().int().min(7).max(365).optional() }).strict().safeParse(body);
  if (!parsed.success) {
    return c.json({ success: false, message: "Rentang hari pembersihan tidak valid (7–365)." }, 400);
  }

  const days = parsed.data.days ?? 30;
  const auditFailure = await requireAudit(c, "CLEANUP_OPERATIONAL_LOGS_REQUESTED", undefined, { days });
  if (auditFailure) return auditFailure;

  const { data, error } = await createAdminClient(c.env).rpc("cleanup_old_operational_logs_v1", {
    p_days: days
  });
  if (error) {
    console.error("Operational log cleanup failed", {
      operation: "superadmin.maintenance.cleanup_logs",
      code: error.code ?? "unknown",
      status: 500
    });
    return c.json({ success: false, message: "Pembersihan log operasional gagal." }, 500);
  }

  if (!(await audit(c, "CLEANUP_OPERATIONAL_LOGS_SUCCEEDED", undefined, { days }))) {
    return c.json({ success: false, message: "Pembersihan selesai, tetapi pencatatan hasil audit gagal." }, 503);
  }

  return c.json({ success: true, data: { days, result: data } });
});


superRoutes.get("/system", async (c) => {
  const auditFailure = await requireAudit(c, "VIEW_PLATFORM_SYSTEM_STATUS_REQUESTED");
  if (auditFailure) return auditFailure;
  const admin = createAdminClient(c.env);
  const [errorsResult, auditResult, ownersResult] = await Promise.all([
    admin.from("system_error_events")
      .select("created_at,request_path,request_method,error_code,message")
      .order("created_at", { ascending: false }).limit(20),
    admin.from("platform_admin_audit_logs")
      .select("created_at,action")
      .order("created_at", { ascending: false }).limit(20),
    fetchAllPages<any>(() => admin.from("users").select("last_device_type").eq("role", "OWNER").order("id", { ascending: true }))
  ]);
  if (errorsResult.error || auditResult.error || ownersResult.error) {
    return c.json({ success: false, message: "Gagal memuat ringkasan sistem." }, 500);
  }
  const errors = (errorsResult.data ?? []).map(row => ({
    created_at: row.created_at,
    request_path: redactErrorPath(row.request_path, 160),
    request_method: row.request_method,
    error_code: row.error_code,
    message: redactSensitiveText(row.message ?? "Kesalahan tidak diketahui", 240)
  }));
  const devices = { HP: 0, TABLET: 0, PC: 0, UNKNOWN: 0 };
  for (const owner of ownersResult.data) {
    const type = owner.last_device_type as string | null;
    if (type === "HP" || type === "TABLET" || type === "PC") devices[type] += 1;
    else devices.UNKNOWN += 1;
  }
  return c.json({ success: true, data: { errors, admin_actions: auditResult.data ?? [], owner_devices: devices } });
});


superRoutes.get("/dashboard", async (c) => {
  const auditFailure = await requireAudit(c, "VIEW_PLATFORM_DASHBOARD_REQUESTED");
  if (auditFailure) return auditFailure;
  const admin = createAdminClient(c.env);
  const [{ count: total, error: tenantError }, tenantsResult, subscriptionsResult, { data: plans, error: plansError }] = await Promise.all([
    admin.from("tenants").select("id", { count: "exact", head: true }),
    fetchAllPages<any>(() => admin.from("tenants").select("id,is_suspended").order("id", { ascending: true })),
    fetchAllPages<any>(() => admin.from("tenant_subscriptions").select("tenant_id,plan_id,status,billing_cycle,current_period_end,created_at").order("created_at", { ascending: true }).order("id", { ascending: true })),
    admin.from("subscription_plans").select("id,price_monthly,price_yearly")
  ]);
  const tenants = tenantsResult.data;
  const subscriptions = subscriptionsResult.data;
  if (tenantError || tenantsResult.error || subscriptionsResult.error || plansError) return c.json({ success: false, message: "Gagal memuat ringkasan platform." }, 500);
  const latest = new Map<string, NonNullable<typeof subscriptions>[number]>();
  for (const row of subscriptions ?? []) latest.set(row.tenant_id, row);
  const now = Date.now();
  const suspendedIds = new Set((tenants ?? []).filter(row => row.is_suspended).map(row => row.id));
  const activeRows = [...latest.values()].filter(row => row.status === "ACTIVE" && (!row.current_period_end || Date.parse(row.current_period_end) >= now) && !suspendedIds.has(row.tenant_id));
  const trialRows = [...latest.values()].filter(row => row.status === "TRIALING" && (!row.current_period_end || Date.parse(row.current_period_end) >= now) && !suspendedIds.has(row.tenant_id));
  const expiring = trialRows.filter(row => row.current_period_end && Date.parse(row.current_period_end) <= now + 3 * 86400000);
  const expired = [...latest.values()].filter(row => !suspendedIds.has(row.tenant_id) && (row.status === "CANCELED" || (row.current_period_end && Date.parse(row.current_period_end) < now))).length;
  const planPrices = new Map((plans ?? []).map(plan => [
    plan.id,
    { monthly: Number(plan.price_monthly) || 0, yearly: Number(plan.price_yearly) || 0 }
  ]));
  const estimatedMrr = activeRows.reduce((sum, row) => {
    const plan = planPrices.get(row.plan_id);
    if (!plan) return sum;
    return sum + (row.billing_cycle === "YEARLY" ? plan.yearly / 12 : plan.monthly);
  }, 0);
  return c.json({ success: true, data: {
    total: total ?? (tenants ?? []).length,
    trial: trialRows.length,
    trial_expiring: expiring.length,
    active: activeRows.length,
    expired,
    suspended: suspendedIds.size,
    estimated_mrr: estimatedMrr
  } });
});

function redactAuditMetadata(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") return redactSensitiveText(value, 240);
  if (Array.isArray(value)) return value.slice(0, 50).map(item => redactAuditMetadata(item, depth + 1));
  if (typeof value !== "object") return undefined;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter(([key]) => !/(?:email|phone|mobile|name|token|secret|password|authorization|cookie|contact)/i.test(key))
    .slice(0, 50)
    .map(([key, item]) => [key, redactAuditMetadata(item, depth + 1)]));
}

superRoutes.get("/audit-logs", async (c) => {
  const rawLimit = c.req.query("limit");
  const rawOffset = c.req.query("offset");
  const rawAction = c.req.query("action");
  if ((rawLimit !== undefined && !/^\d+$/.test(rawLimit)) ||
      (rawOffset !== undefined && !/^\d+$/.test(rawOffset)) ||
      (rawAction !== undefined && rawAction.length > 100)) {
    return c.json({ success: false, message: "Filter audit log tidak valid." }, 400);
  }
  const limit = rawLimit === undefined ? 50 : Number(rawLimit);
  const offset = rawOffset === undefined ? 0 : Number(rawOffset);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
      !Number.isSafeInteger(offset) || offset < 0) {
    return c.json({ success: false, message: "Pagination audit log tidak valid." }, 400);
  }
  const action = rawAction?.trim() ?? "";
  const auditFailure = await requireAudit(c, "VIEW_PLATFORM_AUDIT_LOGS_REQUESTED", undefined, { action: action || null, limit, offset });
  if (auditFailure) return auditFailure;
  let query = createAdminClient(c.env).from("platform_admin_audit_logs")
    .select("id,created_at,action,target_tenant_id,metadata", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (action) query = query.ilike("action", "%" + escapedIlike(action) + "%");
  const { data, error, count } = await query;
  if (error) return c.json({ success: false, message: "Gagal memuat audit keamanan." }, 500);
  const rows = (data ?? []).map(row => ({
    id: row.id,
    created_at: row.created_at,
    action: redactSensitiveText(row.action, 100),
    target_tenant_id: row.target_tenant_id,
    metadata: redactAuditMetadata(row.metadata)
  }));
  return c.json({ success: true, data: { rows, total: count ?? 0, limit, offset } });
});

superRoutes.get("/me", (c) => {
  const admin = c.get("platformAdmin");
  return c.json({ success: true, data: { id: admin.id, name: admin.name, email: admin.email, role: "PLATFORM_ADMIN" } });
});

superRoutes.get("/tenants", async (c) => {
  const auditFailure = await requireAudit(c, "VIEW_TENANT_CONTACTS_REQUESTED");
  if (auditFailure) return auditFailure;

  const rawLimit = c.req.query("limit");
  const rawOffset = c.req.query("offset");
  if ((rawLimit !== undefined && !/^\d+$/.test(rawLimit)) || (rawOffset !== undefined && !/^\d+$/.test(rawOffset))) {
    return c.json({ success: false, message: "Pagination tidak valid." }, 400);
  }
  const requestedLimit = rawLimit === undefined ? 100 : Number(rawLimit);
  const offset = rawOffset === undefined ? 0 : Number(rawOffset);
  if (!Number.isSafeInteger(requestedLimit) || requestedLimit < 1 || !Number.isSafeInteger(offset) || offset < 0) {
    return c.json({ success: false, message: "Pagination tidak valid." }, 400);
  }
  const limit = Math.min(requestedLimit, 500);
  const admin = createAdminClient(c.env);
  const { data: tenants, error } = await admin.from("tenants")
    .select("id, business_name, phone, address, is_suspended, created_at")
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) return c.json({ success: false, message: "Gagal memuat daftar usaha dan pengguna." }, 500);

  const tenantIds = (tenants ?? []).map(t => t.id);
  if (tenantIds.length === 0) return c.json({ success: true, data: [] });

  const [usersResult, subscriptionsResult] = await Promise.all([
    fetchAllPages<any>(() => admin.from("users").select("id, tenant_id, name, email, role, is_active, created_at, last_device_type, last_active_at")
      .in("tenant_id", tenantIds).order("created_at", { ascending: false }).order("id", { ascending: true })),
    queryInBatches(tenantIds, batch => admin.from("tenant_subscriptions")
      .select("id, tenant_id, plan_id, status, billing_cycle, current_period_end, created_at")
      .in("tenant_id", batch).order("created_at", { ascending: false }))
  ]);
  const { data: users, error: usersError } = usersResult;
  if (usersError) return c.json({ success: false, message: "Gagal memuat daftar usaha dan pengguna." }, 500);
  if (subscriptionsResult.error) return c.json({ success: false, message: "Gagal memuat status langganan." }, 500);
  const subscriptions = subscriptionsResult.data.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const latestSubscription = new Map<string, NonNullable<typeof subscriptions>[number]>();
  for (const row of subscriptions) if (!latestSubscription.has(row.tenant_id)) latestSubscription.set(row.tenant_id, row);
  const usersByTenant = new Map<string, typeof users>();
  for (const user of users ?? []) {
    const list = usersByTenant.get(user.tenant_id) ?? [];
    list.push(user);
    usersByTenant.set(user.tenant_id, list);
  }
  const data = (tenants ?? []).map((tenant) => {
    const tenantUsers = usersByTenant.get(tenant.id) ?? [];
    const owner = tenantUsers.find((user) => user.role === "OWNER");
    return { ...tenant, tenant_subscriptions: latestSubscription.has(tenant.id) ? [latestSubscription.get(tenant.id)!] : [], owner: owner ? { id: owner.id, name: owner.name, email: owner.email, phone: tenant.phone, last_device_type: owner.last_device_type, last_active_at: owner.last_active_at } : null, users_count: tenantUsers.length, active_users_count: tenantUsers.filter((user) => user.is_active).length };
  });
  return c.json({ success: true, data });
});

const subscriptionSchema = z.object({
  plan_id: z.enum(["STARTER", "SALES_PRO", "WHOLESALE"]).optional(),
  status: z.enum(["TRIALING", "ACTIVE", "PAST_DUE", "CANCELED"]).optional(),
  billing_cycle: z.enum(["MONTHLY", "YEARLY"]).optional(),
  extend_days: z.number().int().min(1).max(3650).optional(),
  current_period_end: z.string().datetime({ offset: true }).optional()
}).refine(value => Object.keys(value).length > 0, "Minimal satu perubahan wajib diisi.");

superRoutes.patch("/tenants/:id/subscription", async (c) => {
  const tenantId = z.string().uuid().safeParse(c.req.param("id"));
  const parsed = subscriptionSchema.safeParse(await c.req.json().catch(() => null));
  if (!tenantId.success || !parsed.success) return c.json({ success: false, message: "Perubahan langganan tidak valid." }, 400);
  const auditFailure = await requireAudit(c, "UPDATE_TENANT_SUBSCRIPTION_REQUESTED", tenantId.data, parsed.data);
  if (auditFailure) return auditFailure;
  const admin = createAdminClient(c.env);
  const { data: tenant, error: tenantError } = await admin.from("tenants").select("id").eq("id", tenantId.data).maybeSingle();
  if (tenantError) return c.json({ success: false, message: "Gagal memeriksa usaha." }, 500);
  if (!tenant) return c.json({ success: false, message: "Usaha tidak ditemukan." }, 404);
  const { data: latest, error: latestError } = await admin.from("tenant_subscriptions")
    .select("id,tenant_id,plan_id,status,billing_cycle,current_period_end,extra_sales_slots,created_at")
    .eq("tenant_id", tenantId.data).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (latestError) return c.json({ success: false, message: "Gagal membaca langganan terbaru." }, 500);
  const now = Date.now();
  const baseEnd = latest?.current_period_end && Date.parse(latest.current_period_end) > now ? Date.parse(latest.current_period_end) : now;
  const periodEnd = parsed.data.current_period_end
    ? new Date(parsed.data.current_period_end).toISOString()
    : parsed.data.extend_days ? new Date(baseEnd + parsed.data.extend_days * 86400000).toISOString()
    : latest?.current_period_end ?? new Date(now + 14 * 86400000).toISOString();
  const values = {
    tenant_id: tenantId.data,
    plan_id: parsed.data.plan_id ?? latest?.plan_id ?? "STARTER",
    status: parsed.data.status ?? latest?.status ?? "TRIALING",
    billing_cycle: parsed.data.billing_cycle ?? latest?.billing_cycle ?? "MONTHLY",
    current_period_end: periodEnd,
    extra_sales_slots: latest?.extra_sales_slots ?? 0
  };
  const result = latest
    ? await admin.from("tenant_subscriptions").update(values).eq("id", latest.id).eq("tenant_id", tenantId.data).select("id,tenant_id,plan_id,status,billing_cycle,current_period_end,created_at").single()
    : await admin.from("tenant_subscriptions").insert(values).select("id,tenant_id,plan_id,status,billing_cycle,current_period_end,created_at").single();
  if (result.error || !result.data) return c.json({ success: false, message: "Gagal menyimpan perubahan langganan." }, 500);
  if (!(await audit(c, "UPDATE_TENANT_SUBSCRIPTION_SUCCEEDED", tenantId.data, { ...parsed.data, subscription_id: result.data.id, current_period_end: result.data.current_period_end }))) {
    return c.json({ success: false, message: "Langganan berubah, tetapi pencatatan hasil audit gagal." }, 503);
  }
  return c.json({ success: true, data: result.data });
});

superRoutes.get("/tenants/:id/users", async (c) => {
  const parsedTenantId = z.string().uuid().safeParse(c.req.param("id"));
  if (!parsedTenantId.success) return c.json({ success: false, message: "ID usaha tidak valid." }, 400);
  const tenantId = parsedTenantId.data;
  const auditFailure = await requireAudit(c, "VIEW_TENANT_USERS_REQUESTED", tenantId);
  if (auditFailure) return auditFailure;
  const { data, error } = await createAdminClient(c.env).from("users")
    .select("id, tenant_id, name, email, role, is_active, assigned_location_id, created_at")
    .eq("tenant_id", tenantId).order("created_at", { ascending: true });
  if (error) return c.json({ success: false, message: "Gagal memuat pengguna usaha." }, 500);
  return c.json({ success: true, data: data ?? [] });
});

superRoutes.get("/analytics", async (c) => {
  const from = c.req.query("from");
  const to = c.req.query("to");
  const validDate = (value?: string) => !value || (!Number.isNaN(Date.parse(value)) && value.length <= 40);
  if (!validDate(from) || !validDate(to) || (from && to && Date.parse(from) > Date.parse(to))) {
    return c.json({ success: false, message: "Rentang tanggal tidak valid." }, 400);
  }
  const auditFailure = await requireAudit(c, "VIEW_CROSS_TENANT_ANALYTICS_REQUESTED", undefined, { from: from ?? null, to: to ?? null });
  if (auditFailure) return auditFailure;
  const admin = createAdminClient(c.env);
  const [{ data, error }, { data: subscriptions, error: subscriptionError }] = await Promise.all([
    admin.rpc("platform_admin_sales_analytics", { p_from: from ?? null, p_to: to ?? null }),
    fetchAllPages<any>(() => admin.from("tenant_subscriptions").select("tenant_id,status,created_at").order("created_at", { ascending: true }).order("id", { ascending: true }))
  ]);
  if (error || !data || subscriptionError) return c.json({ success: false, message: "Gagal menghitung analitik penjualan." }, 500);
  const latestStatus = new Map<string, string>();
  for (const row of subscriptions ?? []) latestStatus.set(row.tenant_id, row.status);
  const statuses = [...latestStatus.values()];
  return c.json({ success: true, data: {
    ...data,
    active_tenants: statuses.filter(status => status === "ACTIVE").length,
    trial_tenants: statuses.filter(status => status === "TRIALING").length,
    from: from ?? null,
    to: to ?? null,
    note: "Transaksi yang dibatalkan tidak dihitung. Laba usaha = Omzet − Modal (HPP) − Pengeluaran operasional."
  } });
});

superRoutes.get("/reports", async (c) => {
  const status = c.req.query("status");
  const auditFailure = await requireAudit(c, "VIEW_SUPPORT_REPORTS_REQUESTED", undefined, { status: status ?? null });
  if (auditFailure) return auditFailure;
  const admin = createAdminClient(c.env);
  let query = admin.from("support_reports").select(SUPPORT_REPORTS_ADMIN_COLUMNS).order("created_at", { ascending: false }).limit(200);
  if (status && ["NEW", "IN_PROGRESS", "FIXED", "CLOSED"].includes(status)) query = query.eq("status", status);
  const category = c.req.query("category");
  if (category && ["SUGGESTION", "ISSUE", "UI_UX", "OTHER"].includes(category)) query = query.eq("category", category);
  const { data, error } = await query;
  if (error) return c.json({ success: false, message: "Gagal memuat laporan pelanggan. Pastikan migration Control Panel sudah diterapkan." }, 500);
  return c.json({ success: true, data: data ?? [] });
});

superRoutes.patch("/reports/:id", async (c) => {
  const parsedReportId = z.string().uuid().safeParse(c.req.param("id"));
  if (!parsedReportId.success) return c.json({ success: false, message: "ID laporan tidak valid." }, 400);
  const reportId = parsedReportId.data;
  const auditFailure = await requireAudit(c, "UPDATE_SUPPORT_REPORT_REQUESTED", undefined, { report_id: reportId });
  if (auditFailure) return auditFailure;
  const body = await c.req.json<{ status?: unknown; admin_notes?: unknown }>().catch(() => null);
  if (!body || (body.status !== undefined && !["NEW", "IN_PROGRESS", "FIXED", "CLOSED"].includes(String(body.status))) || (body.admin_notes !== undefined && (typeof body.admin_notes !== "string" || body.admin_notes.length > 2000))) {
    return c.json({ success: false, message: "Pembaruan laporan tidak valid." }, 400);
  }
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (body.status !== undefined) update.status = body.status;
  if (body.admin_notes !== undefined) update.admin_notes = body.admin_notes;
  const { data, error } = await createAdminClient(c.env).from("support_reports").update(update).eq("id", reportId).select("id, status, admin_notes, category").maybeSingle();
  if (error) return c.json({ success: false, message: "Gagal memperbarui laporan." }, 500);
  if (!data) return c.json({ success: false, message: "Laporan tidak ditemukan." }, 404);
  if (!(await audit(c, "UPDATE_SUPPORT_REPORT_SUCCEEDED", undefined, { report_id: data.id, status: data.status }))) {
    return c.json({ success: false, message: "Perubahan tersimpan, tetapi pencatatan hasil audit gagal. Periksa log keamanan." }, 503);
  }
  return c.json({ success: true, data });
});


superRoutes.delete("/tenants/:id", async (c) => {
  const parsedTenantId = z.string().uuid().safeParse(c.req.param("id"));
  const body = await c.req.json<{ confirm_name?: unknown }>().catch(() => null);
  if (!parsedTenantId.success || !body || typeof body.confirm_name !== "string" || !body.confirm_name.trim()) {
    return c.json({ success: false, message: "ID usaha atau konfirmasi nama tidak valid." }, 400);
  }
  const tenantId = parsedTenantId.data;
  const auditFailure = await requireAudit(c, "DELETE_TENANT_REQUESTED", tenantId, { confirm_name: body.confirm_name.trim() });
  if (auditFailure) return auditFailure;
  const admin = createAdminClient(c.env);
  const { data: tenant, error: tenantError } = await admin.from("tenants").select("id,business_name").eq("id", tenantId).maybeSingle();
  if (tenantError) return c.json({ success: false, message: "Gagal memeriksa usaha." }, 500);
  if (!tenant) return c.json({ success: false, message: "Usaha tidak ditemukan." }, 404);
  if (body.confirm_name.trim() !== tenant.business_name.trim()) return c.json({ success: false, message: "Nama usaha tidak cocok. Penghapusan dibatalkan." }, 400);
  const { data: cleanup, error: cleanupError } = await admin.rpc("delete_tenant_data_atomic", { p_tenant_id: tenantId });
  if (cleanupError || !cleanup) {
    await audit(c, "DELETE_TENANT_PARTIAL_FAILED", tenantId, { stage: "atomic_cleanup", code: cleanupError?.code ?? "unknown" });
    const isProtected = cleanupError?.message?.includes("Superadmin") ?? false;
    return c.json({ success: false, message: isProtected
      ? "Usaha ini terhubung dengan akun Superadmin. Penghapusan ditolak."
      : "Penghapusan usaha gagal pada proses pembersihan atomik. Tidak ada data yang dinyatakan terhapus." }, isProtected ? 409 : 500);
  }
  const cleanupResult = cleanup as { deleted_tenant_id?: string; deleted_user_ids?: unknown };
  if (cleanupResult.deleted_tenant_id !== tenantId) {
    await audit(c, "DELETE_TENANT_PARTIAL_FAILED", tenantId, { stage: "atomic_cleanup_result_invalid" });
    return c.json({ success: false, message: "Hasil penghapusan usaha tidak valid. Periksa audit keamanan." }, 500);
  }
  const userIds = Array.isArray(cleanupResult.deleted_user_ids)
    ? cleanupResult.deleted_user_ids.filter((id): id is string => typeof id === "string")
    : [];

  const failedAuthDeletes: string[] = [];
  for (const userId of userIds) {
    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error) failedAuthDeletes.push(userId);
  }
  if (failedAuthDeletes.length) {
    await audit(c, "DELETE_TENANT_PARTIAL_FAILED", undefined, { tenant_id: tenantId, stage: "delete_auth_users", failed_user_ids: failedAuthDeletes });
    return c.json({ success: false, message: "Data usaha dan data aplikasi telah dihapus, tetapi sebagian akun autentikasi gagal dihapus. Perlu pembersihan manual.", failed_auth_user_ids: failedAuthDeletes }, 500);
  }
  try {
    const bucket = admin.storage.from("tenant-logos");
    const { data: logoFiles, error: listError } = await bucket.list(`${tenantId}/`, { limit: 1000, offset: 0 });
    if (listError) {
      console.error("Tenant logo cleanup list failed", { operation: "tenant.logo.cleanup", code: "storage_error" });
      await audit(c, "DELETE_TENANT_LOGO_CLEANUP_FAILED", undefined, { tenant_id: tenantId, stage: "list" });
    } else if (logoFiles?.length) {
      const paths = logoFiles.filter(file => file.name && !file.name.includes("/")).map(file => `${tenantId}/${file.name}`);
      if (paths.length) {
        const { error: removeError } = await bucket.remove(paths);
        if (removeError) {
          console.error("Tenant logo cleanup remove failed", { operation: "tenant.logo.cleanup", code: "storage_error" });
          await audit(c, "DELETE_TENANT_LOGO_CLEANUP_FAILED", undefined, { tenant_id: tenantId, stage: "remove", count: paths.length });
        }
      }
    }
  } catch {
    console.error("Tenant logo cleanup failed", { operation: "tenant.logo.cleanup", code: "unexpected_error" });
    await audit(c, "DELETE_TENANT_LOGO_CLEANUP_FAILED", undefined, { tenant_id: tenantId, stage: "unexpected" });
  }
  if (!(await audit(c, "DELETE_TENANT_SUCCEEDED", undefined, { tenant_id: tenantId, deleted_user_count: userIds.length }))) {
    return c.json({ success: false, message: "Usaha dan akun pengguna berhasil dihapus, tetapi pencatatan audit hasil gagal." }, 503);
  }
  return c.json({ success: true, data: { tenant_id: tenantId, deleted_user_count: userIds.length } });
});

superRoutes.patch("/tenants/:id/suspend", async (c) => {
  const parsedTenantId = z.string().uuid().safeParse(c.req.param("id"));
  if (!parsedTenantId.success) return c.json({ success: false, message: "ID usaha tidak valid." }, 400);
  const tenantId = parsedTenantId.data;
  const auditFailure = await requireAudit(c, "UPDATE_TENANT_SUSPENSION_REQUESTED", tenantId);
  if (auditFailure) return auditFailure;
  const body = await c.req.json<{ is_suspended?: unknown }>().catch(() => null);
  if (!body || typeof body.is_suspended !== "boolean") return c.json({ success: false, message: "Nilai is_suspended harus berupa boolean." }, 400);
  const { data, error } = await createAdminClient(c.env).from("tenants").update({ is_suspended: body.is_suspended }).eq("id", tenantId).select("id, business_name, is_suspended").maybeSingle();
  if (error) return c.json({ success: false, message: "Gagal memperbarui status usaha." }, 500);
  if (!data) return c.json({ success: false, message: "Usaha tidak ditemukan." }, 404);
  if (!(await audit(c, body.is_suspended ? "SUSPEND_TENANT_SUCCEEDED" : "REACTIVATE_TENANT_SUCCEEDED", data.id))) {
    return c.json({ success: false, message: "Status usaha berubah, tetapi pencatatan hasil audit gagal. Periksa log keamanan." }, 503);
  }
  return c.json({ success: true, data });
});


const uuidParam = z.string().uuid();

superRoutes.get("/tenants/:id/integrity-audit", async (c) => {
  const id = uuidParam.safeParse(c.req.param("id"));
  if (!id.success) return c.json({ success: false, message: "ID usaha tidak valid." }, 400);
  const auditFailure = await requireAudit(c, "VIEW_TENANT_INTEGRITY_AUDIT_REQUESTED", id.data);
  if (auditFailure) return auditFailure;
  const { data, error } = await createAdminClient(c.env).rpc("inventory_integrity_audit_v1", { p_tenant_id: id.data });
  if (error || !data) {
    console.error("Tenant inventory integrity audit RPC failed");
    return c.json({ success: false, message: "Gagal menjalankan pemeriksaan integritas stok." }, 500);
  }
  return c.json({ success: true, data });
});
const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0)
}).strict();
const planPatchSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  price_monthly: z.number().finite().min(0).max(1_000_000_000).optional(),
  price_yearly: z.number().finite().min(0).max(10_000_000_000).optional(),
  max_warehouses: z.number().int().min(1).max(10000).optional(),
  max_sales_or_stores: z.number().int().min(1).max(100000).optional(),
  max_staff: z.number().int().min(0).max(10000).optional(),
  max_products: z.number().int().min(1).max(1000000).optional(),
  allow_stock_transfer: z.boolean().optional()
}).strict().refine(v => Object.keys(v).length > 0);
const billingBaseSchema = z.object({
  tenant_id: uuidParam, plan_id: z.string().min(1).max(80), billing_cycle: z.enum(["MONTHLY","YEARLY"]),
  amount: z.number().finite().min(0).max(1_000_000_000_000), status: z.enum(["UNPAID","PAID","VOID"]).default("UNPAID"),
  payment_method: z.enum(["TRANSFER","QRIS","CASH","OTHER"]).optional(), reference_note: z.string().trim().max(500).nullable().optional(),
  period_start: z.string().datetime({ offset: true }).optional(), period_end: z.string().datetime({ offset: true }).optional(),
  paid_at: z.string().datetime({ offset: true }).nullable().optional()
}).strict();
const billingCreateSchema = billingBaseSchema.refine(v => !v.period_start || !v.period_end || Date.parse(v.period_start) <= Date.parse(v.period_end));
const billingPatchSchema = billingBaseSchema.omit({ tenant_id: true }).extend({ plan_id: z.string().min(1).max(80).optional(), extend_subscription: z.boolean().optional() }).partial().strict()
  .refine(v => Object.keys(v).length > 0)
  .refine(v => !v.period_start || !v.period_end || Date.parse(v.period_start) <= Date.parse(v.period_end));
const announcementBaseSchema = z.object({
  title: z.string().trim().min(2).max(160), body: z.string().trim().min(1).max(10000),
  severity: z.enum(["INFO","WARNING","MAINTENANCE"]), is_active: z.boolean().default(true),
  starts_at: z.string().datetime({ offset: true }).nullable().optional(), ends_at: z.string().datetime({ offset: true }).nullable().optional()
}).strict();
const announcementSchema = announcementBaseSchema.refine(v => !v.starts_at || !v.ends_at || Date.parse(v.starts_at) <= Date.parse(v.ends_at));
const announcementPatchSchema = announcementBaseSchema.partial().strict()
  .refine(v => Object.keys(v).length > 0)
  .refine(v => !v.starts_at || !v.ends_at || Date.parse(v.starts_at) <= Date.parse(v.ends_at));
const settingsPatchSchema = z.object({
  brand_name: z.string().trim().min(1).max(100).optional(),
  support_whatsapp: z.string().trim().max(30).nullable().optional(),
  default_trial_days: z.number().int().min(1).max(90).optional(),
  maintenance_notice: z.string().trim().max(2000).nullable().optional(),
  allow_public_signup: z.boolean().optional(),
  payment_accounts: z.array(z.object({
    id: z.string().trim().min(1).max(80),
    type: z.enum(["BANK", "EWALLET"]),
    provider: z.string().trim().min(1).max(50),
    account_number: z.string().trim().min(3).max(50),
    account_name: z.string().trim().min(1).max(100),
    active: z.boolean()
  }).strict()).max(10).optional(),
  payment_qris_payload: z.string().trim().max(1000).refine(value => value.startsWith("000201"), "Payload QRIS harus diawali 000201.").nullable().optional(),
  payment_note: z.string().trim().max(500).nullable().optional()
}).strict().refine(v => Object.keys(v).length > 0);
const escapedIlike = (value: string) =>
  value.replace(/[\\%_]/g, "\\$&");

superRoutes.get("/plans", async c => {
  const auditFailure = await requireAudit(c, "VIEW_SUBSCRIPTION_PLANS_REQUESTED");
  if (auditFailure) return auditFailure;
  const { data, error } = await createAdminClient(c.env).from("subscription_plans")
    .select("id,name,price_monthly,price_yearly,max_warehouses,max_sales_or_stores,max_staff,max_products,allow_stock_transfer").order("price_monthly");
  if (error) return c.json({success:false,message:"Gagal memuat paket."},500);
  return c.json({success:true,data:data ?? []});
});
superRoutes.patch("/plans/:id", async c => {
  const id = z.string().min(1).max(80).safeParse(c.req.param("id"));
  const parsed = planPatchSchema.safeParse(await c.req.json().catch(()=>null));
  if (!id.success || !parsed.success) return c.json({success:false,message:"Perubahan paket tidak valid."},400);
  const auditFailure = await requireAudit(c,"UPDATE_SUBSCRIPTION_PLAN_REQUESTED",undefined,{plan_id:id.data,changes:parsed.data});
  if (auditFailure) return auditFailure;
  const {data,error}=await createAdminClient(c.env).from("subscription_plans").update(parsed.data).eq("id",id.data)
    .select("id,name,price_monthly,price_yearly,max_warehouses,max_sales_or_stores,max_staff,max_products,allow_stock_transfer").maybeSingle();
  if(error)return c.json({success:false,message:"Gagal memperbarui paket."},500);
  if(!data)return c.json({success:false,message:"Paket tidak ditemukan."},404);
  if(!(await audit(c,"UPDATE_SUBSCRIPTION_PLAN_SUCCEEDED",undefined,{plan_id:id.data})))return c.json({success:false,message:"Paket berubah tetapi audit gagal."},503);
  return c.json({success:true,data});
});
superRoutes.get("/billing", async c => {
  const parsed=paginationSchema.extend({status:z.enum(["UNPAID","PAID","VOID"]).optional(),tenant_id:uuidParam.optional()}).strict().safeParse({
    limit:c.req.query("limit")??"50",offset:c.req.query("offset")??"0",status:c.req.query("status"),tenant_id:c.req.query("tenant_id")
  });
  if(!parsed.success)return c.json({success:false,message:"Filter tagihan tidak valid."},400);
  const auditFailure=await requireAudit(c,"VIEW_PLATFORM_BILLING_REQUESTED",parsed.data.tenant_id,{status:parsed.data.status??null,limit:parsed.data.limit,offset:parsed.data.offset});
  if(auditFailure)return auditFailure;
  const admin=createAdminClient(c.env);
  let query=admin.from("platform_billing_records").select(PLATFORM_BILLING_RECORDS_LIST_COLUMNS,{count:"exact"}).order("created_at",{ascending:false}).range(parsed.data.offset,parsed.data.offset+parsed.data.limit-1);
  if(parsed.data.status)query=query.eq("status",parsed.data.status);
  if(parsed.data.tenant_id)query=query.eq("tenant_id",parsed.data.tenant_id);
  const [{data,error,count},{data:summaryData,error:summaryError}]=await Promise.all([
    query,
    admin.rpc("platform_billing_summary_v1")
  ]);
  if(error||summaryError||!summaryData)return c.json({success:false,message:"Gagal memuat tagihan."},500);
  const billingSummary=summaryData as {total_paid?:number|string;total_unpaid?:number|string};
  return c.json({success:true,data:{rows:data??[],total:count??0,limit:parsed.data.limit,offset:parsed.data.offset,summary:{
    total_paid:Number(billingSummary.total_paid??0),total_unpaid:Number(billingSummary.total_unpaid??0)
  }}});
});
superRoutes.post("/billing", async c => {
  const parsed=billingCreateSchema.safeParse(await c.req.json().catch(()=>null));
  if(!parsed.success)return c.json({success:false,message:"Data tagihan tidak valid."},400);
  const auditFailure=await requireAudit(c,"CREATE_PLATFORM_BILLING_REQUESTED",parsed.data.tenant_id,{billing_cycle:parsed.data.billing_cycle,amount:parsed.data.amount,status:parsed.data.status});
  if(auditFailure)return auditFailure;
  const admin=createAdminClient(c.env);
  const {data:tenant,error:tenantError}=await admin.from("tenants").select("id").eq("id",parsed.data.tenant_id).maybeSingle();
  if(tenantError)return c.json({success:false,message:"Gagal memeriksa usaha."},500);
  if(!tenant)return c.json({success:false,message:"Usaha tidak ditemukan."},404);
  const {data:plan,error:planError}=await admin.from("subscription_plans").select("id").eq("id",parsed.data.plan_id).maybeSingle();
  if(planError)return c.json({success:false,message:"Gagal memeriksa paket."},500);
  if(!plan)return c.json({success:false,message:"Paket tidak ditemukan."},404);
  const adminUser=c.get("platformAdmin");
  const values={...parsed.data,created_by:adminUser.id,paid_at:parsed.data.paid_at??(parsed.data.status==="PAID"?new Date().toISOString():null)};
  const {data,error}=await admin.from("platform_billing_records").insert(values).select(PLATFORM_BILLING_RECORDS_WRITE_COLUMNS).single();
  if(error)return c.json({success:false,message:"Gagal membuat tagihan."},500);
  if(!(await audit(c,"CREATE_PLATFORM_BILLING_SUCCEEDED",data.tenant_id,{billing_id:data.id})))return c.json({success:false,message:"Tagihan dibuat tetapi audit gagal."},503);
  return c.json({success:true,data},201);
});
superRoutes.patch("/billing/:id", async c => {
  const id=uuidParam.safeParse(c.req.param("id")), parsed=billingPatchSchema.safeParse(await c.req.json().catch(()=>null));
  if(!id.success||!parsed.success)return c.json({success:false,message:"Perubahan tagihan tidak valid."},400);
  const admin=createAdminClient(c.env);
  const {data:current,error:currentError}=await admin.from("platform_billing_records")
    .select(PLATFORM_BILLING_RECORDS_STATUS_COLUMNS).eq("id",id.data).maybeSingle();
  if(currentError)return c.json({success:false,message:"Gagal memeriksa tagihan."},500);
  if(!current)return c.json({success:false,message:"Tagihan tidak ditemukan."},404);
  const auditFailure=await requireAudit(c,"UPDATE_PLATFORM_BILLING_REQUESTED",current.tenant_id,{billing_id:id.data,changes:parsed.data});
  if(auditFailure)return auditFailure;
  const {extend_subscription,...patch}=parsed.data;
  if(patch.plan_id!==undefined){
    const {data:plan,error:planError}=await admin.from("subscription_plans").select("id").eq("id",patch.plan_id).maybeSingle();
    if(planError)return c.json({success:false,message:"Gagal memeriksa paket."},500);
    if(!plan)return c.json({success:false,message:"Paket tidak ditemukan."},404);
  }
  if(current.status==="VOID"&&patch.status==="PAID"){return c.json({success:false,message:"Tagihan berstatus VOID tidak dapat ditandai lunas."},409);}
  if(extend_subscription===true&&patch.status==="PAID"){
    const {data:result,error}=await admin.rpc("mark_platform_billing_paid_v1",{
      p_billing_id:id.data,p_patch:patch,p_extend_subscription:true
    });
    if(error?.message?.includes("BILLING_VOIDED")){
      return c.json({success:false,message:"Tagihan berstatus VOID tidak dapat ditandai lunas."},409);
    }
    if(error||!result){
      console.error("Atomic platform billing payment failed",{code:error?.code??"unknown"});
      return c.json({success:false,message:"Gagal memperbarui tagihan dan langganan secara atomik."},500);
    }
    const summary=result as {billing:Record<string,unknown>;previous_status:string;previous_plan_id:string|null;next_plan_id:string;extended:boolean;period_end:string|null;days:number};
    if(!(await audit(c,"UPDATE_PLATFORM_BILLING_SUCCEEDED",current.tenant_id,{
      billing_id:id.data,previous_status:summary.previous_status,
      subscription_extension:summary.extended?{period_end:summary.period_end,days:summary.days}:null,
      plan_change:{from:summary.previous_plan_id,to:summary.next_plan_id}
    })))return c.json({success:false,message:"Tagihan dan langganan berubah, tetapi pencatatan hasil audit gagal."},503);
    return c.json({success:true,data:summary.billing,subscription_extension:summary.extended?{period_end:summary.period_end,days:summary.days}:null});
  }
  const update={...patch,updated_at:new Date().toISOString()};
  if(update.status==="PAID"&&!update.paid_at)Object.assign(update,{paid_at:new Date().toISOString()});
  const {data,error}=await admin.from("platform_billing_records").update(update).eq("id",id.data)
    .select(PLATFORM_BILLING_RECORDS_WRITE_COLUMNS).maybeSingle();
  if(error)return c.json({success:false,message:"Gagal memperbarui tagihan."},500);
  if(!data)return c.json({success:false,message:"Tagihan tidak ditemukan."},404);
  if(!(await audit(c,"UPDATE_PLATFORM_BILLING_SUCCEEDED",data.tenant_id,{billing_id:data.id,previous_status:current.status,next_status:data.status,plan_change:patch.plan_id?{from:current.plan_id,to:data.plan_id}:null})))
    return c.json({success:false,message:"Tagihan berubah tetapi audit gagal."},503);
  return c.json({success:true,data,subscription_extension:null});
});
superRoutes.get("/users", async c => {
  const parsed=paginationSchema.extend({role:z.enum(["OWNER", "WAREHOUSE_ADMIN", "CASHIER", "SALES"]).optional(),status:z.enum(["ACTIVE","INACTIVE"]).optional(),q:z.string().trim().max(120).optional()}).strict().safeParse({
    limit:c.req.query("limit")??"50",offset:c.req.query("offset")??"0",role:c.req.query("role"),status:c.req.query("status"),q:c.req.query("q")
  });
  if(!parsed.success)return c.json({success:false,message:"Filter pengguna tidak valid."},400);
  const auditFailure=await requireAudit(c,"VIEW_GLOBAL_USERS_REQUESTED",undefined,{role:parsed.data.role??null,status:parsed.data.status??null,q:parsed.data.q? "[filtered]":null,limit:parsed.data.limit,offset:parsed.data.offset});
  if(auditFailure)return auditFailure;
  const admin=createAdminClient(c.env);
  let query=admin.from("users").select("id,name,email,role,is_active,tenant_id,created_at,last_device_type,last_active_at,tenants(business_name)",{count:"exact"}).order("created_at",{ascending:false}).range(parsed.data.offset,parsed.data.offset+parsed.data.limit-1);
  if(parsed.data.role)query=query.eq("role",parsed.data.role);
  if(parsed.data.status)query=query.eq("is_active",parsed.data.status==="ACTIVE");
  const safeQ = parsed.data.q?.replace(/[(),]/g, " ").trim() ?? "";
  if (safeQ.length > 0) query = query.or("name.ilike.%" + escapedIlike(safeQ) + "%,email.ilike.%" + escapedIlike(safeQ) + "%");
  const {data,error,count}=await query;
  if(error)return c.json({success:false,message:"Gagal memuat pengguna platform."},500);
  return c.json({success:true,data:{rows:(data??[]).map(({tenants,...u})=>({...u,business_name:(tenants as any)?.business_name??null})),total:count??0,limit:parsed.data.limit,offset:parsed.data.offset}});
});
superRoutes.get("/announcements",async c=>{
  const auditFailure=await requireAudit(c,"VIEW_PLATFORM_ANNOUNCEMENTS_REQUESTED");if(auditFailure)return auditFailure;
  const {data,error}=await createAdminClient(c.env).from("platform_announcements").select(PLATFORM_ANNOUNCEMENTS_COLUMNS).order("created_at",{ascending:false});
  if(error)return c.json({success:false,message:"Gagal memuat pengumuman."},500);return c.json({success:true,data:data??[]});
});
superRoutes.post("/announcements",async c=>{
  const parsed=announcementSchema.safeParse(await c.req.json().catch(()=>null));if(!parsed.success)return c.json({success:false,message:"Data pengumuman tidak valid."},400);
  const auditFailure=await requireAudit(c,"CREATE_PLATFORM_ANNOUNCEMENT_REQUESTED",undefined,{severity:parsed.data.severity});if(auditFailure)return auditFailure;
  const {data,error}=await createAdminClient(c.env).from("platform_announcements").insert({...parsed.data,created_by:c.get("platformAdmin").id}).select(PLATFORM_ANNOUNCEMENTS_COLUMNS).single();
  if(error)return c.json({success:false,message:"Gagal membuat pengumuman."},500);
  if(!(await audit(c,"CREATE_PLATFORM_ANNOUNCEMENT_SUCCEEDED",undefined,{announcement_id:data.id})))return c.json({success:false,message:"Pengumuman dibuat tetapi audit gagal."},503);
  return c.json({success:true,data},201);
});
superRoutes.patch("/announcements/:id",async c=>{
  const id=uuidParam.safeParse(c.req.param("id")),parsed=announcementPatchSchema.safeParse(await c.req.json().catch(()=>null));
  if(!id.success||!parsed.success)return c.json({success:false,message:"Perubahan pengumuman tidak valid."},400);
  const auditFailure=await requireAudit(c,"UPDATE_PLATFORM_ANNOUNCEMENT_REQUESTED",undefined,{announcement_id:id.data});if(auditFailure)return auditFailure;
  const {data,error}=await createAdminClient(c.env).from("platform_announcements").update({...parsed.data,updated_at:new Date().toISOString()}).eq("id",id.data).select(PLATFORM_ANNOUNCEMENTS_COLUMNS).maybeSingle();
  if(error)return c.json({success:false,message:"Gagal memperbarui pengumuman."},500);if(!data)return c.json({success:false,message:"Pengumuman tidak ditemukan."},404);
  if(!(await audit(c,"UPDATE_PLATFORM_ANNOUNCEMENT_SUCCEEDED",undefined,{announcement_id:id.data})))return c.json({success:false,message:"Pengumuman berubah tetapi audit gagal."},503);
  return c.json({success:true,data});
});
superRoutes.delete("/announcements/:id",async c=>{
  const id=uuidParam.safeParse(c.req.param("id"));if(!id.success)return c.json({success:false,message:"ID pengumuman tidak valid."},400);
  const auditFailure=await requireAudit(c,"DELETE_PLATFORM_ANNOUNCEMENT_REQUESTED",undefined,{announcement_id:id.data});if(auditFailure)return auditFailure;
  const {data,error}=await createAdminClient(c.env).from("platform_announcements").delete().eq("id",id.data).select("id").maybeSingle();
  if(error)return c.json({success:false,message:"Gagal menghapus pengumuman."},500);if(!data)return c.json({success:false,message:"Pengumuman tidak ditemukan."},404);
  if(!(await audit(c,"DELETE_PLATFORM_ANNOUNCEMENT_SUCCEEDED",undefined,{announcement_id:id.data})))return c.json({success:false,message:"Pengumuman dihapus tetapi audit gagal."},503);
  return c.json({success:true,data});
});
superRoutes.get("/settings",async c=>{
  const auditFailure=await requireAudit(c,"VIEW_PLATFORM_SETTINGS_REQUESTED");if(auditFailure)return auditFailure;
  const {data,error}=await createAdminClient(c.env).from("platform_settings").select(PLATFORM_SETTINGS_COLUMNS).limit(1).maybeSingle();
  if(error)return c.json({success:false,message:"Gagal memuat pengaturan platform."},500);return c.json({success:true,data});
});
superRoutes.patch("/settings",async c=>{
  const parsed=settingsPatchSchema.safeParse(await c.req.json().catch(()=>null));if(!parsed.success)return c.json({success:false,message:"Pengaturan platform tidak valid."},400);
  const auditFailure=await requireAudit(c,"UPDATE_PLATFORM_SETTINGS_REQUESTED",undefined,{fields:Object.keys(parsed.data)});if(auditFailure)return auditFailure;
  const admin=createAdminClient(c.env),actor=c.get("platformAdmin").id;
  const {data:existing,error:readError}=await admin.from("platform_settings").select("id").limit(1).maybeSingle();
  if(readError)return c.json({success:false,message:"Gagal membaca pengaturan platform."},500);
  const result=existing?await admin.from("platform_settings").update({...parsed.data,updated_by:actor,updated_at:new Date().toISOString()}).eq("id",existing.id).select(PLATFORM_SETTINGS_COLUMNS).single()
    :await admin.from("platform_settings").insert({...parsed.data,updated_by:actor}).select(PLATFORM_SETTINGS_COLUMNS).single();
  if(result.error)return c.json({success:false,message:"Gagal menyimpan pengaturan platform."},500);
  if(!(await audit(c,"UPDATE_PLATFORM_SETTINGS_SUCCEEDED",undefined,{fields:Object.keys(parsed.data)})))return c.json({success:false,message:"Pengaturan tersimpan tetapi audit gagal."},503);
  return c.json({success:true,data:result.data});
});


export default superRoutes;
