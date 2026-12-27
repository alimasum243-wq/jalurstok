import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";
import { queryInBatches } from "../lib/query-in-batches.mjs";
import { fetchAllPages } from "../lib/fetch-all-pages";
import { canAccess } from "../lib/entitlements";
import reconciliationActivityRoutes from "./reconciliation-activities";

const routes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

function resolveDamagedProduct(value: unknown): { id: string; name: string; cost_price: number } | null {
  const candidate = Array.isArray(value) ? value[0] : value;
  if (!candidate || typeof candidate !== "object") return null;
  const product = candidate as Record<string, unknown>;
  return {
    id: String(product.id ?? ""),
    name: String(product.name ?? "Produk"),
    cost_price: Number(product.cost_price ?? 0),
  };
}

const depositSchema = z.object({ deposit_amount: z.number().finite().min(0).max(1_000_000_000_000), notes: z.string().trim().max(500).optional().nullable() });
const reviewSchema = z.object({ status: z.enum(["ACCEPTED", "NEEDS_CORRECTION"]), review_note: z.string().trim().max(500).optional().nullable() });
const expenseCategories = ["RENT", "SALARY", "UTILITIES", "TRANSPORT", "PACKAGING", "MARKETING", "MAINTENANCE", "OTHER"] as const;
const expenseSchema = z.object({
  expense_date: z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/),
  category: z.enum(expenseCategories),
  description: z.string().trim().min(1).max(160),
  amount: z.number().finite().positive().max(1_000_000_000_000),
  payment_method: z.enum(["CASH", "TRANSFER", "QRIS", "OTHER"])
});
const jakartaDayStart = () => {
  const now = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - 7 * 60 * 60 * 1000).toISOString();
};
const isValidDateOnly = (value: string) => {
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

routes.get("/audit-logs", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Akses ditolak." }, 403);

  const action = c.req.query("action");
  const from = c.req.query("from");
  const to = c.req.query("to");
  const actorUserId = c.req.query("actor_user_id");
  const before = c.req.query("before");
  const rawLimit = c.req.query("limit");
  const requestedLimit = rawLimit === undefined ? 50 : Number(rawLimit);
  const limit = Number.isInteger(requestedLimit) && requestedLimit > 0 ? Math.min(requestedLimit, 100) : null;
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const validIsoDateTime = (value: string) =>
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value) &&
    Number.isFinite(Date.parse(value));

  if (action && !/^[A-Z0-9_]{1,100}$/.test(action)) return c.json({ success: false, message: "Filter aktivitas tidak valid." }, 400);
  if ((from && !isValidDateOnly(from)) || (to && !isValidDateOnly(to)) || (from && to && from > to)) {
    return c.json({ success: false, message: "Periode riwayat aktivitas tidak valid." }, 400);
  }
  if (actorUserId && !uuidPattern.test(actorUserId)) return c.json({ success: false, message: "Filter pengguna tidak valid." }, 400);
  if (before && !validIsoDateTime(before)) return c.json({ success: false, message: "Cursor riwayat aktivitas tidak valid." }, 400);
  if (limit === null) return c.json({ success: false, message: "Batas data tidak valid." }, 400);

  const admin = createAdminClient(c.env);
  let query = admin.from("tenant_audit_logs")
    .select("id,tenant_id,actor_user_id,action,entity_type,entity_id,summary,metadata,created_at")
    .eq("tenant_id", user.tenant_id)
    .order("created_at", { ascending: false })
    .limit(limit + 1);
  if (action) query = query.eq("action", action);
  if (actorUserId) query = query.eq("actor_user_id", actorUserId);
  if (from) query = query.gte("created_at", new Date(`${from}T00:00:00+07:00`).toISOString());
  if (to) {
    const endExclusive = new Date(new Date(`${to}T00:00:00+07:00`).getTime() + 24 * 60 * 60 * 1000).toISOString();
    query = query.lt("created_at", endExclusive);
  }
  if (before) query = query.lt("created_at", before);

  const [logsResult, actorsResult] = await Promise.all([
    query,
    admin.from("users").select("id,name,role").eq("tenant_id", user.tenant_id).order("name", { ascending: true })
  ]);
  if (logsResult.error) return c.json({ success: false, message: "Gagal memuat riwayat audit." }, 500);
  if (actorsResult.error) return c.json({ success: false, message: "Gagal melengkapi daftar pengguna." }, 500);

  const fetchedRows = logsResult.data ?? [];
  const hasMore = fetchedRows.length > limit;
  const pageRows = fetchedRows.slice(0, limit);
  const ids = [...new Set(pageRows.map(row => row.actor_user_id).filter(Boolean))] as string[];
  const actors = await queryInBatches(ids, batch => admin.from("users").select("id,name,role").eq("tenant_id", user.tenant_id).in("id", batch));
  if (actors.error) return c.json({ success: false, message: "Gagal melengkapi pengguna aktivitas." }, 500);
  const byId = new Map((actors.data ?? []).map(actor => [actor.id, actor]));
  return c.json({
    success: true,
    data: pageRows.map(row => ({ ...row, actor: row.actor_user_id ? byId.get(row.actor_user_id) ?? null : null })),
    actors: (actorsResult.data ?? []).map(actor => ({ id: actor.id, name: actor.name, role: actor.role })),
    has_more: hasMore,
    next_cursor: hasMore && pageRows.length ? pageRows[pageRows.length - 1].created_at : null
  });
});


routes.get("/owner/insights", async (c) => {
  const { user, subscription } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Akses ditolak." }, 403);
  const rawDays = c.req.query("days") ?? "30";
  if (!["7", "30", "90"].includes(rawDays)) return c.json({ success: false, message: "Periode harus 7, 30, atau 90 hari." }, 400);
  const days = Number(rawDays);
  const { data, error } = await createAdminClient(c.env).rpc("owner_insights_forecast_v1", {
    p_tenant_id: user.tenant_id,
    p_days: days
  });
  if (error || !data || typeof data !== "object") {
    console.error("Owner insights RPC failed", { code: error?.code ?? "empty_result" });
    return c.json({ success: false, message: "Gagal memuat analisis bisnis." }, 500);
  }
  const result = data as Record<string, unknown>;
  if (!canAccess(subscription.plan, user.role, "sales_module")) result.sales_performance = [];
  return c.json({ success: true, data: result });
});

routes.get("/owner/summary", async (c) => {
  const { user, subscription } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Akses ditolak." }, 403);
  const fromValue = c.req.query("from");
  const toValue = c.req.query("to");
  const preset = c.req.query("preset");
  const startDate = fromValue ? new Date(fromValue) : new Date(jakartaDayStart());
  const endDate = toValue ? new Date(toValue) : new Date();
  if (!Number.isFinite(startDate.getTime()) || !Number.isFinite(endDate.getTime()) || startDate > endDate) {
    return c.json({ success: false, message: "Periode laporan tidak valid." }, 400);
  }
  const start = startDate.toISOString();
  const end = endDate.toISOString();
  const comparePeriod = preset === "today" || preset === "7d" || preset === "month";
  const previousDuration = endDate.getTime() - startDate.getTime() + 1;
  const previousStart = new Date(startDate.getTime() - previousDuration).toISOString();
  const previousEnd = new Date(startDate.getTime() - 1).toISOString();
  const todayStart = jakartaDayStart();
  const todayEnd = new Date(new Date(todayStart).getTime() + 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await createAdminClient(c.env).rpc("owner_dashboard_summary_v1", {
    p_tenant_id: user.tenant_id,
    p_start: start,
    p_end: end,
    p_previous_start: previousStart,
    p_previous_end: previousEnd,
    p_today_start: todayStart,
    p_today_end: todayEnd,
    p_compare_period: comparePeriod
  });
  if (error || !data) {
    console.error("Owner dashboard summary RPC failed", { code: error?.code ?? "empty_result" });
    return c.json({ success: false, message: "Gagal memuat laporan keuangan." }, 500);
  }
  const summary = data as Record<string, unknown>;
  try {
    const { data: cashFlow, error: cashFlowError } = await createAdminClient(c.env).rpc("owner_cash_flow_summary_v1", {
      p_tenant_id: user.tenant_id, p_start: start, p_end: end
    });
    summary.cash_flow = cashFlowError ? null : cashFlow;
  } catch {
    summary.cash_flow = null;
  }
  if (c.req.query("include_stock_counts") !== "false") {
    try {
    const admin = createAdminClient(c.env);
    const pageSize = 1000;
    const products: Array<{ id: string; min_stock: number | null }> = [];
    let totalActiveProducts = 0;
    for (let offset = 0; ; offset += pageSize) {
      const result = await admin.from("products").select("id,min_stock", { count: offset === 0 ? "exact" : undefined })
        .eq("tenant_id", user.tenant_id).eq("is_active", true).order("id").range(offset, offset + pageSize - 1);
      if (result.error) throw new Error("active_products_query_failed");
      if (offset === 0) totalActiveProducts = result.count ?? result.data?.length ?? 0;
      const rows = result.data ?? [];
      products.push(...rows);
      if (rows.length < pageSize) break;
    }
    summary.total_active_products = totalActiveProducts;
    const stockRows = await queryInBatches(products.map(product => product.id), async ids => {
      const rows: Array<{ product_id: string; quantity: number; location: unknown }> = [];
      for (let offset = 0; ; offset += pageSize) {
        const result = await admin.from("location_stocks").select("product_id,quantity,location:locations(type)")
          .eq("tenant_id", user.tenant_id).in("product_id", ids).order("id").range(offset, offset + pageSize - 1);
        if (result.error) return { data: [], error: result.error };
        rows.push(...(result.data ?? []));
        if ((result.data ?? []).length < pageSize) break;
      }
      return { data: rows, error: null };
    });
    if (stockRows.error) throw new Error("location_stocks_query_failed");
    const totals = new Map<string, number>();
    let hasAnyStock = false;
    for (const row of stockRows.data ?? []) {
      const location = Array.isArray(row.location) ? row.location[0] : row.location;
      const locationType = (location as { type?: string } | null)?.type;
      if (locationType === "WAREHOUSE" || locationType === "STORE") {
        if (Number(row.quantity ?? 0) > 0) hasAnyStock = true;
      }
      if (!canAccess(subscription.plan, user.role, "sales_module") && locationType === "SALES_AGENT") continue;
      totals.set(row.product_id, (totals.get(row.product_id) ?? 0) + Number(row.quantity ?? 0));
    }
    summary.has_any_stock = hasAnyStock;
    summary.low_stock_count = products.reduce((count, product) => {
      const stock = totals.get(product.id) ?? 0;
      const minimum = Number(product.min_stock ?? 0);
      return count + (stock <= (minimum > 0 ? minimum : 5) ? 1 : 0);
    }, 0);
    } catch {
      console.error("Owner dashboard stock summary enrichment failed");
      summary.total_active_products ??= null;
      summary.low_stock_count = null;
      summary.has_any_stock = null;
    }
  }
  return c.json({ success: true, data: summary });
});

routes.get("/owner/expenses", async (c) => {
  const { user, subscription } = c.get("auth");
  if (!canAccess(subscription.plan, user.role, "owner_expenses")) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const from = c.req.query("from");
  const to = c.req.query("to");
  if ((from && !isValidDateOnly(from)) || (to && !isValidDateOnly(to)) || (from && to && from > to)) {
    return c.json({ success: false, message: "Periode pengeluaran tidak valid." }, 400);
  }
  const requestedLimit = Number(c.req.query("limit") ?? "100");
  const limit = Number.isInteger(requestedLimit) && requestedLimit > 0 ? Math.min(requestedLimit, 100) : 100;
  let query = createAdminClient(c.env).from("operating_expenses")
    .select("id,expense_date,category,description,amount,payment_method,created_at")
    .eq("tenant_id", user.tenant_id).order("expense_date", { ascending: false })
    .order("created_at", { ascending: false }).limit(limit);
  if (from) query = query.gte("expense_date", from);
  if (to) query = query.lte("expense_date", to);
  const { data, error } = await query;
  if (error) return c.json({ success: false, message: "Gagal memuat catatan pengeluaran." }, 500);
  return c.json({ success: true, data: data ?? [] });
});

routes.post("/owner/expenses", async (c) => {
  const { user, subscription } = c.get("auth");
  if (!canAccess(subscription.plan, user.role, "owner_expenses")) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const parsed = expenseSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success || !isValidDateOnly(parsed.data?.expense_date ?? "")) {
    return c.json({ success: false, message: "Data pengeluaran tidak valid." }, 400);
  }
  const { data, error } = await createAdminClient(c.env).from("operating_expenses").insert({
    tenant_id: user.tenant_id,
    expense_date: parsed.data.expense_date,
    category: parsed.data.category,
    description: parsed.data.description,
    amount: parsed.data.amount,
    payment_method: parsed.data.payment_method,
    created_by: user.id
  }).select("id,expense_date,category,description,amount,payment_method,created_at").single();
  if (error) return c.json({ success: false, message: "Gagal menyimpan pengeluaran." }, 500);
  return c.json({ success: true, data }, 201);
});

routes.patch("/owner/expenses/:id", async (c) => {
  const { user, subscription } = c.get("auth");
  if (!canAccess(subscription.plan, user.role, "owner_expenses")) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const parsed = expenseSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success || !isValidDateOnly(parsed.data?.expense_date ?? "")) {
    return c.json({ success: false, message: "Data pengeluaran tidak valid." }, 400);
  }
  const admin = createAdminClient(c.env);
  const { data, error } = await admin.from("operating_expenses").update({
    expense_date: parsed.data.expense_date,
    category: parsed.data.category,
    description: parsed.data.description,
    amount: parsed.data.amount,
    payment_method: parsed.data.payment_method
  }).eq("id", c.req.param("id")).eq("tenant_id", user.tenant_id)
    .select("id,expense_date,category,description,amount,payment_method,created_at").maybeSingle();
  if (error || !data) return c.json({ success: false, message: "Pengeluaran tidak ditemukan atau gagal diperbarui." }, 404);
  const { writeTenantAuditLog } = await import("../lib/tenant-audit");
  const audited = await writeTenantAuditLog(c.env, {
    tenantId: user.tenant_id, actorUserId: user.id, action: "EXPENSE_UPDATED",
    entityType: "operating_expense", entityId: data.id, summary: "Pengeluaran operasional diperbarui",
    metadata: { expense_date: data.expense_date, category: data.category, description: data.description, amount: data.amount, payment_method: data.payment_method }
  });
  if (!audited) return c.json({ success: false, message: "Pengeluaran diperbarui, tetapi audit gagal dicatat. Hubungi administrator." }, 503);
  return c.json({ success: true, data });
});

routes.delete("/owner/expenses/:id", async (c) => {
  const { user, subscription } = c.get("auth");
  if (!canAccess(subscription.plan, user.role, "owner_expenses")) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const admin = createAdminClient(c.env);
  const { data, error } = await admin.from("operating_expenses").delete()
    .eq("id", c.req.param("id")).eq("tenant_id", user.tenant_id)
    .select("id,expense_date,category,description,amount,payment_method").maybeSingle();
  if (error || !data) return c.json({ success: false, message: "Pengeluaran tidak ditemukan atau gagal dihapus." }, 404);
  const { writeTenantAuditLog } = await import("../lib/tenant-audit");
  const audited = await writeTenantAuditLog(c.env, {
    tenantId: user.tenant_id, actorUserId: user.id, action: "EXPENSE_DELETED",
    entityType: "operating_expense", entityId: data.id, summary: "Pengeluaran operasional dihapus",
    metadata: { expense_date: data.expense_date, category: data.category, description: data.description, amount: data.amount, payment_method: data.payment_method }
  });
  if (!audited) return c.json({ success: false, message: "Pengeluaran dihapus, tetapi audit gagal dicatat. Hubungi administrator." }, 503);
  return c.json({ success: true, data: { id: data.id } });
});

routes.get("/sales-stock", async (c) => {
  const { user, subscription } = c.get("auth");
  if (!canAccess(subscription.plan, user.role, "sales_module")) return c.json({ success: false, message: "Paket langganan belum mengaktifkan modul Sales." }, 403);
  if (user.role !== "SALES" || !user.assigned_location_id) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const admin = createAdminClient(c.env);
  const { data, error } = await admin.from("location_stocks").select("quantity,product:products(id,sku,name,base_unit,retail_price,wholesale_price,wholesale_min_qty)")
    .eq("tenant_id", user.tenant_id).eq("location_id", user.assigned_location_id).order("updated_at", { ascending: false }).limit(1000);
  if (error) return c.json({ success: false, message: "Gagal memuat Stok Sales." }, 500);
  const { data: ledgers } = await admin.from("stock_ledgers").select("id,product_id,reference_type,qty_change,balance_after,notes,created_at")
    .eq("tenant_id", user.tenant_id).eq("location_id", user.assigned_location_id).order("created_at", { ascending: false }).limit(100);
  return c.json({ success: true, data: { balances: data ?? [], movements: ledgers ?? [] } });
});

routes.get("/sales-deposits", async (c) => {
  const { user, subscription } = c.get("auth");
  if (!canAccess(subscription.plan, user.role, "sales_module")) return c.json({ success: false, message: "Paket langganan belum mengaktifkan modul Sales." }, 403);
  if (!["OWNER", "SALES"].includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const admin = createAdminClient(c.env);
  let query = admin.from("sales_deposits").select("*,sales_user:users!sales_deposits_sales_user_id_fkey(id,name),location:locations!sales_deposits_sales_location_id_fkey(id,name)")
    .eq("tenant_id", user.tenant_id).order("deposit_date", { ascending: false }).limit(100);
  if (c.req.query("status") === "open") query = query.in("status", ["PENDING", "NEEDS_CORRECTION"]);
  if (user.role === "SALES") query = query.eq("sales_user_id", user.id).eq("sales_location_id", user.assigned_location_id ?? "");
  const { data, error } = await query;
  if (error) return c.json({ success: false, message: "Gagal memuat setoran Sales." }, 500);
  return c.json({ success: true, data: data ?? [] });
});

routes.post("/sales-deposits", async (c) => {
  const { user, subscription } = c.get("auth");
  if (!canAccess(subscription.plan, user.role, "sales_module")) return c.json({ success: false, message: "Paket langganan belum mengaktifkan modul Sales." }, 403);
  if (user.role !== "SALES" || !user.assigned_location_id) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const parsed = depositSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Jumlah setoran tidak valid." }, 400);

  const { data, error } = await createAdminClient(c.env).rpc("submit_sales_deposit_v1", {
    p_tenant_id: user.tenant_id,
    p_user_id: user.id,
    p_location_id: user.assigned_location_id,
    p_deposit_amount: parsed.data.deposit_amount,
    p_notes: parsed.data.notes ?? null
  });

  if (error || !data) {
    const message = error?.message ?? "";
    console.error("Sales deposit RPC failed", { code: error?.code ?? "empty_result" });
    if (message.includes("Setoran hari ini sudah dikirim")) {
      return c.json({ success: false, message: "Setoran hari ini sudah dikirim dan sedang menunggu pemeriksaan." }, 409);
    }
    if (message.includes("Jumlah setoran tidak boleh melebihi penerimaan tunai hari ini")) {
      return c.json({ success: false, message: "Jumlah setoran tidak boleh melebihi penerimaan tunai hari ini." }, 400);
    }
    if (message.includes("Jumlah setoran tidak valid")) {
      return c.json({ success: false, message: "Jumlah setoran tidak valid." }, 400);
    }
    if (message.includes("Paket langganan")) {
      return c.json({ success: false, message: "Paket langganan belum mengaktifkan modul Sales." }, 403);
    }
    return c.json({ success: false, message: "Gagal mengirim setoran Sales." }, 500);
  }

  return c.json({ success: true, data }, 201);
});


routes.patch("/sales-deposits/:id/review", async (c) => {
  const { user, subscription } = c.get("auth");
  if (!canAccess(subscription.plan, user.role, "sales_module")) return c.json({ success: false, message: "Paket langganan belum mengaktifkan modul Sales." }, 403);
  if (user.role !== "OWNER") return c.json({ success: false, message: "Akses ditolak." }, 403);
  const parsed = reviewSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Status pemeriksaan tidak valid." }, 400);
  const admin = createAdminClient(c.env);
  const { data, error } = await admin.from("sales_deposits").update({ status: parsed.data.status, review_note: parsed.data.review_note ?? null, reviewed_by: user.id, reviewed_at: new Date().toISOString() })
    .eq("id", c.req.param("id")).eq("tenant_id", user.tenant_id).eq("status", "PENDING").select("id,tenant_id,sales_user_id,sales_location_id,deposit_date,deposit_amount,status,review_note,reviewed_by,reviewed_at,created_at").maybeSingle();
  if (error || !data) return c.json({ success: false, message: "Setoran tidak ditemukan atau sudah diperiksa." }, 404);
  const { writeTenantAuditLog } = await import("../lib/tenant-audit");
  const audited = await writeTenantAuditLog(c.env, { tenantId: user.tenant_id, actorUserId: user.id, action: "SALES_DEPOSIT_REVIEWED", entityType: "sales_deposit", entityId: data.id, summary: "Setoran Sales diperiksa: " + data.status, metadata: { status: data.status, review_note: data.review_note } });
  if (!audited) return c.json({ success: false, message: "Setoran diperbarui, tetapi audit gagal dicatat. Hubungi administrator." }, 503);
  return c.json({ success: true, data });
});


routes.get("/owner/sales-performance", async (c) => {
  const { user, subscription } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Akses ditolak." }, 403);
  if (!canAccess(subscription.plan, user.role, "sales_module")) return c.json({ success: false, message: "Paket langganan belum mengaktifkan modul Sales." }, 403);
  const from = c.req.query("from");
  const to = c.req.query("to");
  const validDate = (value?: string) => !value || (!Number.isNaN(Date.parse(value)) && value.length <= 40);
  if (!validDate(from) || !validDate(to) || (from && to && Date.parse(from) > Date.parse(to))) {
    return c.json({ success: false, message: "Periode laporan tidak valid." }, 400);
  }
  const admin = createAdminClient(c.env);
  const salesResult = await admin.from("users").select("id,name,assigned_location_id")
    .eq("tenant_id", user.tenant_id).eq("role", "SALES").eq("is_active", true).order("name");
  if (salesResult.error) return c.json({ success: false, message: "Gagal memuat akun Sales." }, 500);
  const salesUsers = salesResult.data ?? [];
  const salesIds = salesUsers.map(row => row.id);
  if (!salesIds.length) return c.json({ success: true, data: { sales: [], damaged_total_qty: 0, damaged_total_loss: 0, damaged_products: [] } });
  let txQuery = admin.from("transactions").select("id,user_id,total_amount")
    .eq("tenant_id", user.tenant_id).in("user_id", salesIds).is("voided_at", null);
  if (from) txQuery = txQuery.gte("created_at", from);
  if (to) txQuery = txQuery.lte("created_at", to);
  const depositQuery = async () => {
    let query = admin.from("sales_deposits").select("sales_user_id,deposit_amount,status")
      .eq("tenant_id", user.tenant_id).in("sales_user_id", salesIds);
    if (from) query = query.gte("deposit_date", new Date(Date.parse(from) + 7 * 60 * 60 * 1000).toISOString().slice(0, 10));
    if (to) query = query.lte("deposit_date", new Date(Date.parse(to) + 7 * 60 * 60 * 1000).toISOString().slice(0, 10));
    return query;
  };
  let damageQuery = admin.from("sales_stock_returns")
    .select("sales_location_id,items:sales_stock_return_items(qty_damaged,product:products(id,name,cost_price))")
    .eq("tenant_id", user.tenant_id);
  if (from) damageQuery = damageQuery.gte("created_at", from);
  if (to) damageQuery = damageQuery.lte("created_at", to);
  const [txResult, depositResult, damageResult] = await Promise.all([txQuery, depositQuery(), damageQuery]);
  if (txResult.error || depositResult.error || damageResult.error) {
    return c.json({ success: false, message: "Gagal menghitung performa Sales dan barang rusak." }, 500);
  }
  const transactions = txResult.data ?? [];
  const returnsPages = await fetchAllPages<any>(() => {
    let query = admin.from("customer_returns")
      .select("total_refund,transaction:transactions!customer_returns_transaction_id_fkey!inner(tenant_id,user_id,voided_at)")
      .eq("tenant_id", user.tenant_id)
      .eq("transaction.tenant_id", user.tenant_id)
      .in("transaction.user_id", salesIds)
      .is("transaction.voided_at", null);
    if (from) query = query.gte("created_at", from);
    if (to) query = query.lte("created_at", to);
    return query.order("created_at", { ascending: false }).order("id", { ascending: true });
  });
  if (returnsPages.error) return c.json({ success: false, message: "Gagal menghitung retur penjualan Sales." }, 500);
  const netBySales = new Map<string, number>();
  for (const row of transactions) netBySales.set(row.user_id, (netBySales.get(row.user_id) ?? 0) + Number(row.total_amount ?? 0));
  for (const row of returnsPages.data) {
    const linkedTx = Array.isArray(row.transaction) ? row.transaction[0] : row.transaction;
    const salesId = linkedTx?.user_id;
    if (salesId) netBySales.set(salesId, (netBySales.get(salesId) ?? 0) - Number(row.total_refund ?? 0));
  }
  const depositsBySales = new Map<string, { accepted: number; pending: number }>();
  for (const row of depositResult.data ?? []) {
    const totals = depositsBySales.get(row.sales_user_id) ?? { accepted: 0, pending: 0 };
    if (row.status === "ACCEPTED") totals.accepted += Number(row.deposit_amount ?? 0);
    if (row.status === "PENDING") totals.pending += Number(row.deposit_amount ?? 0);
    depositsBySales.set(row.sales_user_id, totals);
  }
  const salesByLocation = new Map<string, string[]>();
  for (const row of salesUsers) if (row.assigned_location_id) {
    const ids = salesByLocation.get(row.assigned_location_id) ?? [];
    ids.push(row.id);
    salesByLocation.set(row.assigned_location_id, ids);
  }
  const damagedBySales = new Map<string, { qty: number; loss: number }>();
  const damagedProducts = new Map<string, { product_id: string; name: string; qty_damaged: number; unit_cost: number; loss: number }>();
  for (const record of damageResult.data ?? []) {
    const owners = salesByLocation.get(record.sales_location_id) ?? [];
    for (const item of (record.items ?? []) as Array<{ qty_damaged: number; product: unknown }>) {
      const qty = Number(item.qty_damaged ?? 0);
      const linkedProduct = resolveDamagedProduct(item.product);
      const unitCost = Number(linkedProduct?.cost_price ?? 0);
      if (qty <= 0) continue;
      const productId = linkedProduct?.id ?? "unknown";
      const product = damagedProducts.get(productId) ?? { product_id: productId, name: linkedProduct?.name ?? "Produk", qty_damaged: 0, unit_cost: unitCost, loss: 0 };
      product.qty_damaged += qty;
      product.loss += qty * unitCost;
      damagedProducts.set(productId, product);
      const ownerCount = owners.length;
      if (ownerCount > 0) {
        const allocatedQty = qty / ownerCount;
        const allocatedLoss = (qty * unitCost) / ownerCount;
        for (const salesId of owners) {
          const totals = damagedBySales.get(salesId) ?? { qty: 0, loss: 0 };
          totals.qty += allocatedQty;
          totals.loss += allocatedLoss;
          damagedBySales.set(salesId, totals);
        }
      }
    }
  }
  const sales = salesUsers.map(row => {
    const deposits = depositsBySales.get(row.id) ?? { accepted: 0, pending: 0 };
    const damaged = damagedBySales.get(row.id) ?? { qty: 0, loss: 0 };
    return { user_id: row.id, name: row.name, net_revenue: netBySales.get(row.id) ?? 0, deposit_accepted: deposits.accepted, deposit_pending: deposits.pending, damaged_qty: damaged.qty, damaged_loss: damaged.loss };
  });
  const products = [...damagedProducts.values()].sort((a, b) => b.loss - a.loss);
  return c.json({ success: true, data: {
    sales,
    damaged_total_qty: products.reduce((sum, row) => sum + row.qty_damaged, 0),
    damaged_total_loss: products.reduce((sum, row) => sum + row.loss, 0),
    damaged_products: products
  } });
});


routes.get("/damaged-goods", async (c) => {
  const { user, subscription } = c.get("auth");
  if (!["OWNER", "WAREHOUSE_ADMIN"].includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  if (!canAccess(subscription.plan, user.role, "sales_module")) return c.json({ success: false, message: "Paket langganan belum mengaktifkan modul Sales." }, 403);
  const from = c.req.query("from");
  const to = c.req.query("to");
  const validDate = (value?: string) => !value || (!Number.isNaN(Date.parse(value)) && value.length <= 40);
  if (!validDate(from) || !validDate(to) || (from && to && Date.parse(from) > Date.parse(to))) {
    return c.json({ success: false, message: "Periode laporan tidak valid." }, 400);
  }
  let query = createAdminClient(c.env).from("sales_stock_returns")
    .select("id,created_at,items:sales_stock_return_items(qty_damaged,product:products(id,name,cost_price))")
    .eq("tenant_id", user.tenant_id);
  if (from) query = query.gte("created_at", from);
  if (to) query = query.lte("created_at", to);
  const { data, error } = await query.order("created_at", { ascending: false }).limit(500);
  if (error) return c.json({ success: false, message: "Gagal memuat laporan barang rusak." }, 500);
  const products = new Map<string, { product_id: string; name: string; qty_damaged: number; unit_cost: number; loss: number }>();
  for (const record of data ?? []) for (const item of (record.items ?? []) as Array<{ qty_damaged: number; product: unknown }>) {
    const qty = Number(item.qty_damaged ?? 0);
    const linkedProduct = Array.isArray(item.product) ? item.product[0] : item.product;
    const unitCost = Number(linkedProduct?.cost_price ?? 0);
    if (qty <= 0) continue;
    const id = linkedProduct?.id ?? "unknown";
    const row = products.get(id) ?? { product_id: id, name: linkedProduct?.name ?? "Produk", qty_damaged: 0, unit_cost: unitCost, loss: 0 };
    row.qty_damaged += qty;
    row.loss += qty * unitCost;
    products.set(id, row);
  }
  const items = [...products.values()].sort((a, b) => b.loss - a.loss);
  let returnQuery = createAdminClient(c.env).from("customer_return_items")
    .select("id,qty,product:products(id,name),customer_return:customer_returns!inner(id,tenant_id,transaction_id,created_at)")
    .eq("item_condition", "DAMAGED").eq("customer_return.tenant_id", user.tenant_id);
  if (from) returnQuery = returnQuery.gte("customer_return.created_at", from);
  if (to) returnQuery = returnQuery.lte("customer_return.created_at", to);
  const { data: returnRows, error: returnError } = await returnQuery
    .order("created_at", { referencedTable: "customer_returns", ascending: false }).limit(100);
  if (returnError) return c.json({ success: false, message: "Gagal memuat retur pelanggan rusak." }, 500);
  const customer_return_damaged = (returnRows ?? []).map(row => {
    const product = Array.isArray(row.product) ? row.product[0] : row.product;
    const customerReturn = Array.isArray(row.customer_return) ? row.customer_return[0] : row.customer_return;
    return { id: row.id, qty: Number(row.qty), created_at: customerReturn?.created_at ?? null, return_id: customerReturn?.id ?? null, transaction_id: customerReturn?.transaction_id ?? null, product: product ? { id: product.id, name: product.name } : null };
  }).sort((a, b) => {
    const aTime = a.created_at ? Date.parse(a.created_at) : 0;
    const bTime = b.created_at ? Date.parse(b.created_at) : 0;
    return bTime - aTime;
  });
  return c.json({ success: true, data: { total_qty: items.reduce((sum, row) => sum + row.qty_damaged, 0), total_loss: items.reduce((sum, row) => sum + row.loss, 0), items, customer_return_damaged } });
});

routes.route("/", reconciliationActivityRoutes);

export default routes;
