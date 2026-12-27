import { Hono } from "hono";
import type { Bindings, Variables } from "../../types";
import { createAdminClient } from "../../lib/supabase";
import { z } from "zod";
import { fetchAllPages } from "../../lib/fetch-all-pages";
import { redactErrorPath, redactSensitiveText } from "../../lib/error-redaction.mjs";
import { audit, requireAudit, redactAuditMetadata, escapedIlike } from "./shared";

const superRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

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

export default superRoutes;