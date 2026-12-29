import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import { mapCheckoutRpcError, mapCustomerReturnRpcError, mapVoidRpcError } from "../lib/checkout-policy.mjs";
import type { Bindings, Variables } from "../types";
import { queryInBatches } from "../lib/query-in-batches.mjs";
import { consumeRateLimit, rateLimitResponse } from "../middleware/rate-limit.mjs";
import { getIdempotencyKey, runIdempotent } from "../lib/idempotency";

const txRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const checkoutSchema = z.object({
  location_id: z.string().uuid().optional(), customer_name: z.string().trim().max(120).optional().nullable(),
  customer_phone: z.string().trim().max(30).optional().nullable(),
  payment_method: z.enum(["CASH", "TRANSFER", "QRIS", "CREDIT"]),
  customer_id: z.string().uuid().optional().nullable(),
  due_date: z.string().date().optional().nullable(),
  cash_received: z.number().finite().min(0).max(999_999_999_999.99).optional().nullable(),
  offline_sync_id: z.string().trim().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/),
  is_offline_sync: z.boolean().optional().default(false),
  items: z.array(z.object({ product_id: z.string().uuid(), qty: z.number().int().min(1).max(1_000_000), selling_price: z.number().finite().min(0).max(999_999_999_999.99) })).min(1).max(200)
}).superRefine((value, context) => {
  if (value.payment_method === "CREDIT" && !value.customer_id) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["customer_id"], message: "Pelanggan wajib dipilih untuk transaksi kredit." });
  }
});

txRoutes.get("/verify/:token", async (c) => {
  const rate = consumeRateLimit("receipt-verify", c.req.header("CF-Connecting-IP"), 30, 60_000);
  if (!rate.allowed) return rateLimitResponse(c, rate.retryAfterSeconds);
  const token = c.req.param("token");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(token)) {
    return c.json({ success: false, message: "Kode verifikasi nota tidak valid." }, 400, { "Cache-Control": "no-store" });
  }
  const { data, error } = await createAdminClient(c.env).rpc("verify_transaction_receipt", { p_token: token });
  if (error) {
    console.error("Receipt verification lookup failed", { operation: "transactions.receipt.verify", code: error.code ?? "unknown", status: 503 });
    return c.json({ success: false, message: "Verifikasi nota sedang tidak tersedia." }, 503, { "Cache-Control": "no-store" });
  }
  if (!data) return c.json({ success: false, message: "Nota tidak ditemukan atau kode verifikasi tidak cocok." }, 404, { "Cache-Control": "no-store" });
  return c.json({ success: true, data }, 200, { "Cache-Control": "no-store, max-age=0" });
});

txRoutes.post("/checkout", async (c) => {
  const { user, location } = c.get("auth");
  const rate = consumeRateLimit("pos-checkout", user.id + ":" + (c.req.header("CF-Connecting-IP") ?? ""), 60, 60_000);
  if (!rate.allowed) return rateLimitResponse(c, rate.retryAfterSeconds);
  const requestBody = await c.req.json().catch(() => null);
  if (!requestBody || typeof requestBody !== "object" || Array.isArray(requestBody)) {
    return c.json({ success: false, message: "Data transaksi tidak valid." }, 400);
  }
  if ((requestBody as Record<string, unknown>).is_offline_sync === true) {
    return c.json({ success: false, code: "ONLINE_ONLY", message: "Transaksi offline tidak didukung. Hubungkan perangkat ke internet lalu buat transaksi kembali." }, 400);
  }
  const body = requestBody as Record<string, unknown>;
  const bodyKey = typeof body.offline_sync_id === "string" ? body.offline_sync_id.trim() : "";
  const headerKey = c.req.header("Idempotency-Key")?.trim() ?? "";
  const offlineSyncId = bodyKey || headerKey;
  if (!offlineSyncId) {
    return c.json({ success: false, code: "IDEMPOTENCY_KEY_REQUIRED", message: "Kunci idempotensi wajib dikirim melalui offline_sync_id atau header Idempotency-Key." }, 400);
  }
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(offlineSyncId)) {
    return c.json({ success: false, code: "IDEMPOTENCY_KEY_INVALID", message: "Format kunci idempotensi tidak valid (8–64 karakter: huruf, angka, garis bawah, atau tanda hubung)." }, 400);
  }
  const parsed = checkoutSchema.safeParse({ ...body, offline_sync_id: offlineSyncId });
  if (!parsed.success) return c.json({ success: false, message: "Data transaksi tidak valid." }, 400);
  const privileged = user.role === "OWNER";
  const assignedOnly = ["WAREHOUSE_ADMIN", "CASHIER", "SALES"].includes(user.role);
  const assignedLocationId = location?.id ?? user.assigned_location_id;
  if (!privileged && !assignedOnly) return c.json({ success: false, message: "Akses ditolak." }, 403);
  if (assignedOnly && !assignedLocationId) return c.json({ success: false, message: "Akun belum ditugaskan ke lokasi." }, 403);
  const requestedLocationId = parsed.data.location_id;
  if (assignedOnly && requestedLocationId && requestedLocationId !== assignedLocationId) {
    return c.json({ success: false, message: "Lokasi transaksi tidak sesuai penugasan." }, 403);
  }
  const locationId = assignedOnly ? assignedLocationId! : requestedLocationId ?? location?.id;
  if (!locationId) return c.json({ success: false, message: "Pilih lokasi transaksi terlebih dahulu." }, 400);
  const admin = createAdminClient(c.env);
  if (parsed.data.payment_method === "QRIS") {
    const { data: tenantPaymentSettings, error: tenantPaymentSettingsError } = await admin
      .from("tenants")
      .select("qris_image_url,qris_payload")
      .eq("id", user.tenant_id)
      .maybeSingle();
    if (tenantPaymentSettingsError) {
      return c.json({ success: false, message: "Gagal memeriksa pengaturan QRIS toko." }, 500);
    }
    if (!tenantPaymentSettings?.qris_image_url?.trim() && !tenantPaymentSettings?.qris_payload?.trim()) {
      return c.json({ success: false, message: "QRIS toko belum diatur. Atur foto atau kode QRIS di Profil & Struk terlebih dahulu." }, 400);
    }
  }
  if (parsed.data.payment_method === "CREDIT") {
    const subscription = c.get("auth").subscription;
    if (!["SALES_PRO", "WHOLESALE"].includes(subscription.plan_id) || subscription.plan?.allow_stock_transfer !== true) {
      return c.json({ success: false, message: "Transaksi kredit tersedia pada paket Bisnis & Sales Kanvas atau Grosir." }, 403);
    }
    const { data, error } = await admin.rpc("process_sale_checkout_credit_v1", {
      p_tenant_id: user.tenant_id, p_location_id: locationId, p_user_id: user.id,
      p_customer_id: parsed.data.customer_id, p_due_date: parsed.data.due_date ?? null,
      p_offline_sync_id: parsed.data.offline_sync_id, p_items: parsed.data.items,
      p_is_offline_sync: false
    });
    if (error) {
      const failure = mapCheckoutRpcError(error.message);
      console.error("POS credit checkout RPC failed", { operation: "transactions.checkout.credit", code: error.code ?? "unknown", status: failure.status });
      return c.json({ success: false, ...failure }, failure.status);
    }
    return c.json({ success: true, data: data as Record<string, unknown> }, 201);
  }
  const { data, error } = await admin.rpc("process_sale_checkout_v2", {
    p_tenant_id: user.tenant_id, p_location_id: locationId, p_user_id: user.id,
    p_customer_name: parsed.data.customer_name ?? null,
    p_customer_phone: parsed.data.customer_phone ?? null, p_payment_method: parsed.data.payment_method,
    p_offline_sync_id: parsed.data.offline_sync_id, p_items: parsed.data.items,
    p_is_offline_sync: false, p_cash_received: parsed.data.payment_method === "CASH" ? parsed.data.cash_received ?? null : null
  });
  if (error) {
    const failure = mapCheckoutRpcError(error.message);
    console.error("POS checkout RPC failed", { operation: "transactions.checkout", code: error.code ?? "unknown", status: failure.status });
    return c.json({ success: false, ...failure }, failure.status);
  }
  return c.json({ success: true, data: data as Record<string, unknown> }, 201);
});

txRoutes.get("/summary", async (c) => {
  const { user } = c.get("auth");
  if (!["OWNER", "WAREHOUSE_ADMIN", "CASHIER", "SALES"].includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const jakartaOffsetMs = 7 * 60 * 60 * 1000;
  const jakartaNow = new Date(Date.now() + jakartaOffsetMs);
  const start = new Date(Date.UTC(jakartaNow.getUTCFullYear(), jakartaNow.getUTCMonth(), jakartaNow.getUTCDate()) - jakartaOffsetMs);
  let locationId: string | null = null;
  if (["WAREHOUSE_ADMIN", "CASHIER", "SALES"].includes(user.role)) {
    if (!user.assigned_location_id) return c.json({ success: true, data: { total: 0, count: 0 } });
    locationId = user.assigned_location_id;
  }
  const { data, error } = await createAdminClient(c.env).rpc("transactions_daily_summary_v1", {
    p_tenant_id: user.tenant_id,
    p_start: start.toISOString(),
    p_location_id: locationId
  });
  if (error || !data) return c.json({ success: false, message: "Gagal memuat ringkasan omzet." }, 500);
  const summary = data as { total?: number | string; count?: number | string };
  return c.json({ success: true, data: { total: Number(summary.total ?? 0), count: Number(summary.count ?? 0) } });
});


const customerReturnSchema = z.object({
  idempotency_key: z.string().optional(),
  return_location_id: z.string().uuid(),
  reason: z.string().trim().min(1).max(500),
  settlement_type: z.enum(["CASH_REFUND", "NON_CASH_REFUND", "EXCHANGE"]),
  refund_payment_method: z.enum(["CASH", "NON_CASH"]).optional().nullable(),
  items: z.array(z.object({ transaction_item_id: z.string().uuid(), qty: z.number().int().positive().max(1_000_000), item_condition: z.enum(["SELLABLE", "DAMAGED"]).default("SELLABLE") })).min(1).max(200)
}).superRefine((value, context) => {
  const valid = (value.settlement_type === "CASH_REFUND" && value.refund_payment_method === "CASH")
    || (value.settlement_type === "NON_CASH_REFUND" && value.refund_payment_method === "NON_CASH")
    || (value.settlement_type === "EXCHANGE" && value.refund_payment_method == null);
  if (!valid) context.addIssue({ code: z.ZodIssueCode.custom, path: ["refund_payment_method"], message: "Metode pengembalian dana tidak sesuai jenis penyelesaian." });
});

txRoutes.post("/:id/returns", async (c) => {
  const { user, location } = c.get("auth");
  if (!["OWNER", "WAREHOUSE_ADMIN", "CASHIER"].includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const id = z.string().uuid().safeParse(c.req.param("id"));
  const parsed = customerReturnSchema.safeParse(await c.req.json().catch(() => null));
  if (!id.success || !parsed.success) return c.json({ success: false, message: "Data retur tidak valid." }, 400);
  const assignedLocationId = location?.id ?? user.assigned_location_id;
  if (user.role !== "OWNER" && (!assignedLocationId || parsed.data.return_location_id !== assignedLocationId)) return c.json({ success: false, message: "Lokasi retur harus sesuai penugasan akun." }, 403);
  const admin = createAdminClient(c.env);
  const { data: targetLocation, error: locationError } = await admin.from("locations").select("id,is_locked").eq("tenant_id", user.tenant_id).eq("id", parsed.data.return_location_id).maybeSingle();
  if (locationError) return c.json({ success: false, message: "Gagal memeriksa lokasi retur." }, 500);
  if (!targetLocation) return c.json({ success: false, message: "Lokasi retur tidak ditemukan." }, 404);
  if (targetLocation.is_locked) return c.json({ success: false, message: "Lokasi retur sedang dikunci." }, 409);
  const key=getIdempotencyKey(c,parsed.data);if(key.error)return c.json({success:false,message:key.error},400);
  if(!key.key)return c.json({success:false,code:"IDEMPOTENCY_KEY_REQUIRED",message:"Idempotency-Key wajib diisi untuk retur pembeli."},400);
  const payload={transaction_id:id.data,...parsed.data};
  const result=await runIdempotent(admin,user,"transactions.return",key.key,payload,async()=>{const {data,error}=await admin.rpc("process_customer_return",{
    p_tenant_id:user.tenant_id,p_user_id:user.id,p_transaction_id:id.data,
    p_return_location_id:parsed.data.return_location_id,p_reason:parsed.data.reason,p_items:parsed.data.items,
    p_settlement_type: parsed.data.settlement_type, p_refund_payment_method: parsed.data.refund_payment_method ?? null
  });if(error){const failure=mapCustomerReturnRpcError(error.message);return {status:failure.status,body:{success:false,...(failure.code?{code:failure.code}:{}),message:failure.message}};}return {status:201,body:{success:true,data}};});
  return c.json(result.body,result.status as 200|201|400|409|500);
});

txRoutes.post("/:id/void", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Hanya Pemilik yang dapat membatalkan transaksi." }, 403);
  const id = z.string().uuid().safeParse(c.req.param("id"));
  const body = z.object({ idempotency_key: z.string().optional(), reason: z.string().trim().min(1).max(500) }).safeParse(await c.req.json().catch(() => null));
  if (!id.success || !body.success) return c.json({ success: false, message: "ID transaksi dan alasan pembatalan wajib valid." }, 400);
  const admin=createAdminClient(c.env);const key=getIdempotencyKey(c,body.data);if(key.error)return c.json({success:false,message:key.error},400);
  const payload={transaction_id:id.data,...body.data};
  const result=await runIdempotent(admin,user,"transactions.void",key.key,payload,async()=>{const {data,error}=await admin.rpc("void_sale_transaction",{
    p_tenant_id:user.tenant_id,p_transaction_id:id.data,p_user_id:user.id,p_reason:body.data.reason
  });if(error){const failure=mapVoidRpcError(error.message);return {status:failure.status,body:{success:false,...(failure.code?{code:failure.code}:{}),message:failure.message}};}return {status:200,body:{success:true,data}};});
  return c.json(result.body,result.status as 200|400|409|500);
});

txRoutes.get("/", async (c) => {
  const { user } = c.get("auth");
  const admin = createAdminClient(c.env);
  const rawSearch = (c.req.query("q") ?? "").replace(/[^\p{L}\p{N}\s+@#/-]/gu, " ").trim().slice(0, 80);
  const rawLimit = Number(c.req.query("limit") ?? 50), rawOffset = Number(c.req.query("offset") ?? 0);
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 50;
  const offset = Number.isInteger(rawOffset) && rawOffset >= 0 ? Math.min(rawOffset, 1_000_000) : 0;
  const paymentMethod = c.req.query("payment_method");
  if (paymentMethod && !["CASH", "TRANSFER", "QRIS", "CREDIT", "NON_CASH"].includes(paymentMethod)) return c.json({ success: false, message: "Filter metode pembayaran tidak valid." }, 400);
  let query = admin.from("transactions").select("id,location_id,user_id,invoice_number,customer_name,customer_phone,total_amount,payment_method,created_at,verification_token,cash_received,change_amount,voided_at,void_reason,voided_by,transaction_items(id,product_id,selling_price,qty,subtotal),customer_returns(id,reason,settlement_type,total_refund,created_at,customer_return_items(transaction_item_id,qty,refund_subtotal))").eq("tenant_id", user.tenant_id)
    .order("created_at", { ascending: false }).range(offset, offset + limit);
  if (["WAREHOUSE_ADMIN", "CASHIER", "SALES"].includes(user.role)) {
    if (!user.assigned_location_id) return c.json({ success: true, data: [], pagination: { limit, offset, has_more: false } });
    query = query.eq("location_id", user.assigned_location_id);
  } else if (user.role !== "OWNER") return c.json({ success: false, message: "Akses ditolak." }, 403);
  if (rawSearch) query = user.role === "WAREHOUSE_ADMIN"
    ? query.or("invoice_number.ilike.%"+rawSearch+"%,customer_name.ilike.%"+rawSearch+"%")
    : query.or("invoice_number.ilike.%"+rawSearch+"%,customer_name.ilike.%"+rawSearch+"%,customer_phone.ilike.%"+rawSearch+"%");
  if (paymentMethod === "NON_CASH") query = query.in("payment_method", ["TRANSFER", "QRIS"]);
  else if (paymentMethod) query = query.eq("payment_method", paymentMethod);
  const { data, error } = await query;
  if (error) return c.json({ success: false, message: "Gagal memuat transaksi." }, 500);
  const fetchedRows = data ?? [];
  const rows = fetchedRows.slice(0, limit);
  const pagination = { limit, offset, has_more: fetchedRows.length > limit };
  const locationIds = [...new Set(rows.map((r) => r.location_id))];
  const userIds = [...new Set(rows.map((r) => r.user_id))];
  const productIds = [...new Set(rows.flatMap((r) => (r.transaction_items ?? []).map((i: { product_id: string }) => i.product_id)))];
  const creditTxIds = rows.filter((r) => r.payment_method === "CREDIT").map((r) => r.id);
  const [locations, users, products, receivables] = await Promise.all([
    queryInBatches(locationIds, batch => admin.from("locations").select("id, name").eq("tenant_id", user.tenant_id).in("id", batch)),
    queryInBatches(userIds, batch => admin.from("users").select("id, name").eq("tenant_id", user.tenant_id).in("id", batch)),
    queryInBatches(productIds, batch => admin.from("products").select("id, name, sku").eq("tenant_id", user.tenant_id).in("id", batch)),
    creditTxIds.length
      ? queryInBatches(creditTxIds, batch => admin.from("customer_receivables").select("transaction_id,total_amount,paid_amount,due_date,status").eq("tenant_id", user.tenant_id).neq("status", "VOID").in("transaction_id", batch))
      : Promise.resolve({ data: [], error: null })
  ]);
  if (locations.error || users.error || products.error || receivables.error) return c.json({ success: false, message: "Gagal melengkapi detail transaksi." }, 500);
  const lMap = new Map(locations.data.map((v) => [v.id, v]));
  const uMap = new Map(users.data.map((v) => [v.id, v]));
  const pMap = new Map(products.data.map((v) => [v.id, v]));
  const rMap = new Map((receivables.data as Array<{ transaction_id: string; total_amount: number; paid_amount: number; due_date: string | null; status: string }>).map((v) => [v.transaction_id, v]));
  return c.json({ success: true, data: rows.map((r) => {
    const receivable = r.payment_method === "CREDIT" ? rMap.get(r.id) ?? null : null;
    return {
      ...r,
      customer_phone: user.role === "WAREHOUSE_ADMIN" ? null : r.customer_phone,
      receivable: receivable ? {
        status: receivable.status,
        due_date: receivable.due_date,
        total_amount: Number(receivable.total_amount),
        paid_amount: Number(receivable.paid_amount),
        remaining_amount: Math.max(0, Number(receivable.total_amount) - Number(receivable.paid_amount))
      } : null,
      assigned_location_id: user.assigned_location_id ?? null, location: lMap.get(r.location_id) ?? null, cashier: uMap.get(r.user_id) ?? null,
      transaction_items: (r.transaction_items ?? []).map((i: { product_id: string }) => ({ ...i, product: pMap.get(i.product_id) ?? null }))
    };
  }), pagination });
});

export default txRoutes;
