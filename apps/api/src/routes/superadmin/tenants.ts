import { Hono } from "hono";
import type { Bindings, Variables } from "../../types";
import { createAdminClient } from "../../lib/supabase";
import { z } from "zod";
import { queryInBatches } from "../../lib/query-in-batches.mjs";
import { fetchAllPages } from "../../lib/fetch-all-pages";
import { audit, requireAudit, uuidParam, paginationSchema, escapedIlike } from "./shared";

const superRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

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

export default superRoutes;