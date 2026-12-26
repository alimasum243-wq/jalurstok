import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import { getIdempotencyKey, runIdempotent } from "../lib/idempotency";
import { writeTenantAuditLog } from "../lib/tenant-audit";
import type { Bindings, Variables } from "../types";

const routes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const FEATURE_MESSAGE = "Fitur Buku Piutang tersedia di paket Bisnis & Sales Kanvas atau Grosir.";
const customerSchema = z.object({
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(30).nullable().optional(),
  address: z.string().trim().max(300).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  is_active: z.boolean().optional()
});
const receivableSchema = z.object({
  customer_id: z.string().uuid(),
  transaction_id: z.string().uuid().nullable().optional(),
  reference_label: z.string().trim().min(1).max(120),
  total_amount: z.number().finite().positive().max(999999999999.99),
  due_date: z.string().date().nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional()
});
const paymentSchema = z.object({
  amount: z.number().finite().positive().max(999999999999.99),
  payment_method: z.enum(["CASH", "TRANSFER", "QRIS"]),
  paid_at: z.string().datetime().optional(),
  notes: z.string().trim().max(500).nullable().optional()
});
const uuidSchema = z.string().uuid();
function guard(c: any) {
  const auth = c.get("auth");
  if (auth.user.role !== "OWNER") return c.json({ success: false, message: "Hanya Pemilik yang dapat mengakses Buku Piutang." }, 403);
  if (!["SALES_PRO", "WHOLESALE"].includes(auth.subscription.plan_id) || auth.subscription.plan?.allow_stock_transfer !== true) {
    return c.json({ success: false, message: FEATURE_MESSAGE }, 403);
  }
  return null;
}
function todayWib(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
}
function safeSearch(value: string) { return value.replace(/[^\p{L}\p{N}\s+@#/-]/gu, " ").trim().slice(0, 80); }
function pageNumber(value: string | undefined, fallback: number, maximum: number) { const parsed = Number(value); return Number.isInteger(parsed) && parsed >= 0 ? Math.min(parsed, maximum) : fallback; }

routes.get("/customers-lite", async (c) => {
  const { user, subscription } = c.get("auth");
  if (!["OWNER", "CASHIER", "SALES"].includes(user.role)) {
    return c.json({ success: false, message: "Akses ditolak." }, 403);
  }
  if (!["SALES_PRO", "WHOLESALE"].includes(subscription.plan_id) || subscription.plan?.allow_stock_transfer !== true) {
    return c.json({ success: false, message: FEATURE_MESSAGE }, 403);
  }
  const search = safeSearch(c.req.query("q") ?? "");
  let query = createAdminClient(c.env).from("customers").select("id,name,phone")
    .eq("tenant_id", user.tenant_id).eq("is_active", true).order("name", { ascending: true }).limit(100);
  if (search) query = query.or("name.ilike.%" + search + "%,phone.ilike.%" + search + "%");
  const { data, error } = await query;
  if (error) return c.json({ success: false, message: "Gagal memuat pelanggan." }, 500);
  return c.json({ success: true, data: data ?? [] });
});

routes.use("*", async (c, next) => {
  const denied = guard(c);
  if (denied) return denied;
  await next();
});

routes.get("/eligible-transactions", async (c) => {
  const { user } = c.get("auth");
  const limit = pageNumber(c.req.query("limit"), 50, 199) || 50;
  const offset = pageNumber(c.req.query("offset"), 0, 1_000_000);
  const search = safeSearch(c.req.query("q") ?? "");
  const { data, error } = await createAdminClient(c.env).rpc("list_eligible_receivable_transactions_v2", {
    p_tenant_id: user.tenant_id, p_search: search || null, p_limit: limit + 1, p_offset: offset
  });
  if (error) return c.json({ success: false, message: "Gagal memuat nota POS yang belum tertaut." }, 500);
  const rows = data ?? [];
  return c.json({ success: true, data: rows.slice(0, limit), pagination: { limit, offset, has_more: rows.length > limit } });
});

routes.get("/customers", async (c) => {
  const { user } = c.get("auth");
  const admin = createAdminClient(c.env);
  const search = safeSearch(c.req.query("q") ?? "");
  const activeOnly = c.req.query("active_only") === "true";
  const limit = pageNumber(c.req.query("limit"), 50, 100) || 50;
  const offset = pageNumber(c.req.query("offset"), 0, 1_000_000);
  let query = admin.from("customers").select("id,name,phone,address,notes,is_active,created_at,updated_at")
    .eq("tenant_id", user.tenant_id).order("name", { ascending: true }).range(offset, offset + limit);
  if (activeOnly) query = query.eq("is_active", true);
  if (search) query = query.or("name.ilike.%"+search+"%,phone.ilike.%"+search+"%");
  const { data, error } = await query;
  if (error) return c.json({ success: false, message: "Gagal memuat pelanggan." }, 500);
  const pageRows = (data ?? []).slice(0, limit);
  const hasMore = (data ?? []).length > limit;
  const ids = pageRows.map(row => row.id);
  const { data: debts, error: debtError } = ids.length
    ? await admin.from("customer_receivables").select("customer_id,total_amount,paid_amount,status")
      .eq("tenant_id", user.tenant_id).in("customer_id", ids).in("status", ["UNPAID","PARTIAL"])
    : { data: [], error: null };
  if (debtError) return c.json({ success: false, message: "Gagal memuat saldo piutang pelanggan." }, 500);
  const totals = new Map<string, number>();
  for (const debt of debts ?? []) totals.set(debt.customer_id, (totals.get(debt.customer_id) ?? 0) + Number(debt.total_amount) - Number(debt.paid_amount));
  return c.json({ success: true, data: pageRows.map(row => ({ ...row, outstanding_amount: totals.get(row.id) ?? 0 })), pagination: { limit, offset, has_more: hasMore } });
});

routes.post("/customers", async (c) => {
  const { user } = c.get("auth");
  const parsed = customerSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data pelanggan tidak valid." }, 400);
  const admin = createAdminClient(c.env);
  const { data, error } = await admin.from("customers").insert({
    tenant_id: user.tenant_id, name: parsed.data.name, phone: parsed.data.phone ?? null,
    address: parsed.data.address ?? null, notes: parsed.data.notes ?? null, created_by: user.id
  }).select("id,name,phone,address,notes,is_active,created_at,updated_at").single();
  if (error || !data) return c.json({ success: false, message: "Gagal menyimpan pelanggan." }, 500);
  return c.json({ success: true, data }, 201);
});

routes.patch("/customers/:id", async (c) => {
  const { user } = c.get("auth");
  const id = uuidSchema.safeParse(c.req.param("id"));
  const parsed = customerSchema.partial().safeParse(await c.req.json().catch(() => null));
  if (!id.success || !parsed.success || Object.keys(parsed.data).length === 0) return c.json({ success: false, message: "Data pelanggan tidak valid." }, 400);
  const { data, error } = await createAdminClient(c.env).from("customers").update({
    ...parsed.data, updated_at: new Date().toISOString()
  }).eq("tenant_id", user.tenant_id).eq("id", id.data)
    .select("id,name,phone,address,notes,is_active,updated_at").maybeSingle();
  if (error) return c.json({ success: false, message: "Gagal memperbarui pelanggan." }, 500);
  if (!data) return c.json({ success: false, message: "Pelanggan tidak ditemukan." }, 404);
  return c.json({ success: true, data });
});

routes.get("/", async (c) => {
  const { user } = c.get("auth");
  const admin = createAdminClient(c.env);
  const status = c.req.query("status");
  const customerId = c.req.query("customer_id");
  const overdue = c.req.query("overdue") === "true";
  const search = safeSearch(c.req.query("q") ?? "");
  const limit = pageNumber(c.req.query("limit"), 50, 100) || 50;
  const offset = pageNumber(c.req.query("offset"), 0, 1_000_000);
  const today = todayWib();
  let query = admin.from("customer_receivables")
    .select("id,customer_id,transaction_id,reference_label,total_amount,paid_amount,due_date,status,notes,created_at,updated_at,customer:customers(id,name,phone)")
    .eq("tenant_id", user.tenant_id).order("created_at", { ascending: false }).range(offset, offset + limit);
  if (status && ["UNPAID","PARTIAL","PAID","VOID"].includes(status)) query = query.eq("status", status);
  if (customerId) {
    const valid = uuidSchema.safeParse(customerId);
    if (!valid.success) return c.json({ success: false, message: "Filter pelanggan tidak valid." }, 400);
    query = query.eq("customer_id", valid.data);
  }
  if (overdue) query = query.in("status", ["UNPAID","PARTIAL"]).lt("due_date", today);
  if (search) {
    const { data: matched, error: matchError } = await admin.from("customers").select("id")
      .eq("tenant_id", user.tenant_id).or("name.ilike.%"+search+"%,phone.ilike.%"+search+"%").limit(100);
    if (matchError) return c.json({ success: false, message: "Gagal mencari pelanggan." }, 500);
    const ids = (matched ?? []).map(row => row.id);
    const clauses = ["reference_label.ilike.%"+search+"%"];
    if (ids.length) clauses.push("customer_id.in.("+ids.join(",")+")");
    query = query.or(clauses.join(","));
  }
  const summaryOnly = c.req.query("summary_only") === "true";
  const [{ data, error }, { data: summary, error: summaryError }] = await Promise.all([
    summaryOnly ? Promise.resolve({ data: [], error: null }) : query,
    admin.rpc("customer_receivables_summary_v1", { p_tenant_id: user.tenant_id, p_today: today })
  ]);
  if (error || summaryError) return c.json({ success: false, message: "Gagal memuat buku piutang." }, 500);
  const rows = data ?? [];
  return c.json({ success: true, data: rows.slice(0, limit), summary, pagination: { limit, offset, has_more: rows.length > limit } });
});

routes.post("/", async (c) => {
  const { user } = c.get("auth");
  const parsed = receivableSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data piutang tidak valid." }, 400);
  const admin = createAdminClient(c.env);
  const { data: customer, error: customerError } = await admin.from("customers").select("id")
    .eq("tenant_id", user.tenant_id).eq("id", parsed.data.customer_id).maybeSingle();
  if (customerError) return c.json({ success: false, message: "Gagal memeriksa pelanggan." }, 500);
  if (!customer) return c.json({ success: false, message: "Pelanggan tidak ditemukan." }, 404);
  let linkedTransaction: { id: string; invoice_number: string; total_amount: number | string; voided_at: string | null } | null = null;
  if (parsed.data.transaction_id) {
    const { data: tx, error: txError } = await admin.from("transactions").select("id,invoice_number,total_amount,voided_at,payment_method")
      .eq("tenant_id", user.tenant_id).eq("id", parsed.data.transaction_id).maybeSingle();
    if (txError) return c.json({ success: false, message: "Gagal memeriksa nota transaksi." }, 500);
    if (!tx) return c.json({ success: false, message: "Nota transaksi tidak ditemukan." }, 404);
    if (tx.voided_at) return c.json({ success: false, message: "Nota yang sudah dibatalkan tidak dapat dijadikan piutang." }, 400);
    if (tx.payment_method !== "CREDIT") return c.json({ success: false, message: "Hanya nota penjualan Kredit / Kasbon yang dapat ditautkan ke Buku Piutang. Gunakan pencatatan piutang manual untuk tagihan di luar nota kredit." }, 400);
    linkedTransaction = tx;
  }
  const { data, error } = await admin.from("customer_receivables").insert({
    tenant_id: user.tenant_id, customer_id: parsed.data.customer_id,
    transaction_id: linkedTransaction?.id ?? null,
    reference_label: linkedTransaction?.invoice_number ?? parsed.data.reference_label,
    total_amount: linkedTransaction ? Number(linkedTransaction.total_amount) : parsed.data.total_amount,
    due_date: parsed.data.due_date ?? null,
    notes: parsed.data.notes ?? null, created_by: user.id
  }).select("id,customer_id,transaction_id,reference_label,total_amount,paid_amount,due_date,status,notes,created_by,created_at,updated_at").single();
  if (error?.code === "23505" && error.message?.includes("customer_receivables_tx_uidx")) return c.json({ success: false, message: "Nota transaksi ini sudah tercatat di Buku Piutang." }, 409);
  if (error || !data) return c.json({ success: false, message: "Gagal mencatat piutang." }, 500);
  if (!(await writeTenantAuditLog(c.env, { tenantId: user.tenant_id, actorUserId: user.id, action: "RECEIVABLE_CREATED", entityType: "customer_receivable", entityId: data.id, summary: "Piutang baru dicatat: " + data.reference_label, metadata: { customer_id: data.customer_id, total_amount: data.total_amount } }))) {
    return c.json({ success: false, message: "Piutang tersimpan, tetapi audit gagal dicatat." }, 503);
  }
  return c.json({ success: true, data }, 201);
});

routes.post("/:id/payments", async (c) => {
  const { user } = c.get("auth");
  const id = uuidSchema.safeParse(c.req.param("id"));
  const parsed = paymentSchema.safeParse(await c.req.json().catch(() => null));
  if (!id.success || !parsed.success) return c.json({ success: false, message: "Data pembayaran piutang tidak valid." }, 400);
  const key = getIdempotencyKey(c, parsed.data);
  if (key.error) return c.json({ success: false, message: key.error }, 400);
  if (!key.key) return c.json({ success: false, message: "Header Idempotency-Key wajib diisi." }, 400);
  const admin = createAdminClient(c.env);
  const payload = { receivable_id: id.data, ...parsed.data };
  const result = await runIdempotent(admin, user, "receivables.payment", key.key, payload, async () => {
    const { data, error } = await admin.rpc("record_customer_receivable_payment_v1", {
      p_tenant_id: user.tenant_id, p_receivable_id: id.data, p_amount: parsed.data.amount,
      p_payment_method: parsed.data.payment_method, p_paid_at: parsed.data.paid_at ?? null,
      p_notes: parsed.data.notes ?? null, p_user_id: user.id
    });
    if (error) {
      const message = error.message ?? "";
      if (message.includes("RECEIVABLE_OVERPAYMENT")) return { status: 400, body: { success: false, code: "RECEIVABLE_OVERPAYMENT", message: "Pembayaran melebihi sisa piutang." } };
      if (message.includes("RECEIVABLE_NOT_FOUND")) return { status: 404, body: { success: false, message: "Piutang tidak ditemukan." } };
      if (message.includes("RECEIVABLE_NOT_PAYABLE")) return { status: 409, body: { success: false, message: "Piutang sudah lunas atau dibatalkan." } };
      return { status: 400, body: { success: false, message: "Pembayaran piutang gagal dicatat." } };
    }
    const audited = await writeTenantAuditLog(c.env, { tenantId: user.tenant_id, actorUserId: user.id, action: "RECEIVABLE_PAYMENT_RECORDED", entityType: "customer_receivable", entityId: id.data, summary: "Pembayaran piutang berhasil dicatat.", metadata: { amount: parsed.data.amount, payment_method: parsed.data.payment_method } });
    if (!audited) console.error("Receivable payment audit failed after successful RPC", { receivable_id: id.data });
    return { status: 201, body: { success: true, data } };
  });
  return c.json(result.body, result.status as 200|201|400|404|409|500|503);
});

routes.get("/:id/payments", async (c) => {
  const { user } = c.get("auth");
  const id = uuidSchema.safeParse(c.req.param("id"));
  if (!id.success) return c.json({ success: false, message: "ID piutang tidak valid." }, 400);
  const admin = createAdminClient(c.env);
  const { data: receivable, error: receivableError } = await admin.from("customer_receivables").select("id")
    .eq("tenant_id", user.tenant_id).eq("id", id.data).maybeSingle();
  if (receivableError) return c.json({ success: false, message: "Gagal memeriksa piutang." }, 500);
  if (!receivable) return c.json({ success: false, message: "Piutang tidak ditemukan." }, 404);
  const { data, error } = await admin.from("customer_receivable_payments").select("id,amount,payment_method,paid_at,notes,created_at")
    .eq("tenant_id", user.tenant_id).eq("receivable_id", id.data).order("paid_at", { ascending: false }).limit(200);
  if (error) return c.json({ success: false, message: "Gagal memuat histori pembayaran." }, 500);
  return c.json({ success: true, data: data ?? [] });
});

routes.post("/:id/void", async (c) => {
  const { user } = c.get("auth");
  const id = uuidSchema.safeParse(c.req.param("id"));
  if (!id.success) return c.json({ success: false, message: "ID piutang tidak valid." }, 400);
  const admin = createAdminClient(c.env);
  const { data: existing, error: existingError } = await admin.from("customer_receivables")
    .select("id,transaction_id,status,paid_amount").eq("tenant_id", user.tenant_id).eq("id", id.data).maybeSingle();
  if (existingError) return c.json({ success: false, message: "Gagal memeriksa data piutang." }, 500);
  if (!existing) return c.json({ success: false, message: "Piutang tidak ditemukan." }, 404);
  if (existing.transaction_id) return c.json({ success: false, message: "Piutang dari transaksi penjualan tidak dapat dibatalkan langsung. Gunakan pembatalan transaksi penjualan." }, 409);
  const { data, error } = await admin.from("customer_receivables").update({
    status: "VOID", updated_at: new Date().toISOString()
  }).eq("tenant_id", user.tenant_id).eq("id", id.data).is("transaction_id", null).eq("status", "UNPAID").eq("paid_amount", 0)
    .select("id,reference_label,status,paid_amount").maybeSingle();
  if (error) return c.json({ success: false, message: "Gagal membatalkan piutang." }, 500);
  if (!data) return c.json({ success: false, message: "Hanya piutang belum dibayar yang dapat dibatalkan." }, 409);
  if (!(await writeTenantAuditLog(c.env, { tenantId: user.tenant_id, actorUserId: user.id, action: "RECEIVABLE_VOIDED", entityType: "customer_receivable", entityId: data.id, summary: "Piutang dibatalkan: " + data.reference_label }))) console.error("Receivable void audit failed after successful update", { receivable_id: data.id });
  return c.json({ success: true, data });
});

export default routes;
