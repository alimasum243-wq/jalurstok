import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";
import { queryInBatches } from "../lib/query-in-batches.mjs";

const routes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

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
  const admin = createAdminClient(c.env);
  const { data, error } = await admin.from("tenant_audit_logs")
    .select("id,tenant_id,actor_user_id,action,entity_type,entity_id,summary,metadata,created_at")
    .eq("tenant_id", user.tenant_id).order("created_at", { ascending: false }).limit(100);
  if (error) return c.json({ success: false, message: "Gagal memuat riwayat audit." }, 500);
  const ids = [...new Set((data ?? []).map(row => row.actor_user_id).filter(Boolean))] as string[];
  const actors = await queryInBatches(ids, batch => admin.from("users").select("id,name,role").eq("tenant_id", user.tenant_id).in("id", batch));
  if (actors.error) return c.json({ success: false, message: "Gagal melengkapi pelaku aktivitas." }, 500);
  const byId = new Map((actors.data ?? []).map(actor => [actor.id, actor]));
  return c.json({ success: true, data: (data ?? []).map(row => ({ ...row, actor: row.actor_user_id ? byId.get(row.actor_user_id) ?? null : null })) });
});

routes.get("/owner/summary", async (c) => {
  const { user } = c.get("auth");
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
  return c.json({ success: true, data: data as Record<string, unknown> });
});

routes.get("/owner/expenses", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Akses ditolak." }, 403);
  const from = c.req.query("from");
  const to = c.req.query("to");
  if ((from && !isValidDateOnly(from)) || (to && !isValidDateOnly(to)) || (from && to && from > to)) {
    return c.json({ success: false, message: "Periode pengeluaran tidak valid." }, 400);
  }
  let query = createAdminClient(c.env).from("operating_expenses")
    .select("id,expense_date,category,description,amount,payment_method,created_at")
    .eq("tenant_id", user.tenant_id).order("expense_date", { ascending: false })
    .order("created_at", { ascending: false }).limit(100);
  if (from) query = query.gte("expense_date", from);
  if (to) query = query.lte("expense_date", to);
  const { data, error } = await query;
  if (error) return c.json({ success: false, message: "Gagal memuat catatan pengeluaran." }, 500);
  return c.json({ success: true, data: data ?? [] });
});

routes.post("/owner/expenses", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Akses ditolak." }, 403);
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
  const { user } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Akses ditolak." }, 403);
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
  const { user } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Akses ditolak." }, 403);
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
  const { user } = c.get("auth");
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
  const { user } = c.get("auth");
  if (!["OWNER", "SALES"].includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const admin = createAdminClient(c.env);
  let query = admin.from("sales_deposits").select("*,sales_user:users!sales_deposits_sales_user_id_fkey(id,name),location:locations!sales_deposits_sales_location_id_fkey(id,name)")
    .eq("tenant_id", user.tenant_id).order("deposit_date", { ascending: false }).limit(100);
  if (user.role === "SALES") query = query.eq("sales_user_id", user.id).eq("sales_location_id", user.assigned_location_id ?? "");
  const { data, error } = await query;
  if (error) return c.json({ success: false, message: "Gagal memuat setoran Sales." }, 500);
  return c.json({ success: true, data: data ?? [] });
});

routes.post("/sales-deposits", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "SALES" || !user.assigned_location_id) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const parsed = depositSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Jumlah setoran tidak valid." }, 400);
  const admin = createAdminClient(c.env);
  const start = jakartaDayStart();
  const { data: txs, error: txError } = await admin.from("transactions").select("total_amount,payment_method")
    .eq("tenant_id", user.tenant_id).eq("location_id", user.assigned_location_id).eq("user_id", user.id).is("voided_at", null).gte("created_at", start).limit(10000);
  if (txError) return c.json({ success: false, message: "Gagal menghitung penjualan hari ini." }, 500);
  const rows = txs ?? [];
  const todayEnd = new Date(new Date(start).getTime() + 24 * 60 * 60 * 1000).toISOString();
  const { data: returns, error: returnError } = await admin.from("customer_returns")
    .select("total_refund,settlement_type,transaction:transactions!customer_returns_transaction_id_fkey!inner(tenant_id,location_id,user_id,voided_at)")
    .eq("tenant_id", user.tenant_id)
    .eq("transaction.tenant_id", user.tenant_id)
    .eq("transaction.location_id", user.assigned_location_id)
    .eq("transaction.user_id", user.id)
    .is("transaction.voided_at", null)
    .gte("created_at", start).lt("created_at", todayEnd).limit(10000);
  if (returnError) return c.json({ success: false, message: "Gagal menghitung retur pembeli hari ini." }, 500);
  const returnRows = returns ?? [];
  const cashRefunds = returnRows.filter(row => row.settlement_type === "CASH_REFUND")
    .reduce((sum, row) => sum + Number(row.total_refund || 0), 0);
  const nonCashRefunds = returnRows.filter(row => row.settlement_type === "NON_CASH_REFUND")
    .reduce((sum, row) => sum + Number(row.total_refund || 0), 0);
  const grossCash = rows.filter(x => x.payment_method === "CASH").reduce((sum, x) => sum + Number(x.total_amount || 0), 0);
  const grossNonCash = rows.filter(x => x.payment_method !== "CASH").reduce((sum, x) => sum + Number(x.total_amount || 0), 0);
  const cash = Math.max(0, grossCash - cashRefunds);
  const nonCash = Math.max(0, grossNonCash - nonCashRefunds);
  if (parsed.data.deposit_amount > cash) return c.json({ success: false, message: "Jumlah setoran tidak boleh melebihi penerimaan tunai hari ini." }, 400);
  const today = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const { data: existing } = await admin.from("sales_deposits").select("id,status").eq("tenant_id", user.tenant_id).eq("sales_user_id", user.id).eq("deposit_date", today).maybeSingle();
  if (existing && existing.status !== "NEEDS_CORRECTION") return c.json({ success: false, message: "Setoran hari ini sudah dikirim dan sedang menunggu pemeriksaan." }, 409);
  const values = { tenant_id: user.tenant_id, sales_user_id: user.id, sales_location_id: user.assigned_location_id, deposit_date: today, sales_total: cash + nonCash, cash_received: cash, non_cash_received: nonCash, deposit_amount: parsed.data.deposit_amount, notes: parsed.data.notes ?? null, status: "PENDING", reviewed_by: null, reviewed_at: null, review_note: null };
  const result = existing
    ? await admin.from("sales_deposits").update(values).eq("id", existing.id).eq("tenant_id", user.tenant_id).select("*").single()
    : await admin.from("sales_deposits").insert(values).select("*").single();
  if (result.error) return c.json({ success: false, message: result.error.code === "23505" ? "Setoran hari ini sudah dikirim. Muat ulang status setoran sebelum mencoba kembali." : "Gagal mengirim setoran Sales." }, result.error.code === "23505" ? 409 : 500);
  return c.json({ success: true, data: result.data }, 201);
});

routes.patch("/sales-deposits/:id/review", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Akses ditolak." }, 403);
  const parsed = reviewSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Status pemeriksaan tidak valid." }, 400);
  const admin = createAdminClient(c.env);
  const { data, error } = await admin.from("sales_deposits").update({ status: parsed.data.status, review_note: parsed.data.review_note ?? null, reviewed_by: user.id, reviewed_at: new Date().toISOString() })
    .eq("id", c.req.param("id")).eq("tenant_id", user.tenant_id).eq("status", "PENDING").select("*").maybeSingle();
  if (error || !data) return c.json({ success: false, message: "Setoran tidak ditemukan atau sudah diperiksa." }, 404);
  const { writeTenantAuditLog } = await import("../lib/tenant-audit");
  const audited = await writeTenantAuditLog(c.env, { tenantId: user.tenant_id, actorUserId: user.id, action: "SALES_DEPOSIT_REVIEWED", entityType: "sales_deposit", entityId: data.id, summary: "Setoran Sales diperiksa: " + data.status, metadata: { status: data.status, review_note: data.review_note } });
  if (!audited) return c.json({ success: false, message: "Setoran diperbarui, tetapi audit gagal dicatat. Hubungi administrator." }, 503);
  return c.json({ success: true, data });
});

export default routes;
