import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import { mapCheckoutRpcError } from "../lib/checkout-policy.mjs";
import type { Bindings, Variables } from "../types";
import { queryInBatches } from "../lib/query-in-batches.mjs";

const txRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const checkoutSchema = z.object({
  location_id: z.string().uuid().optional(), customer_name: z.string().trim().max(120).optional().nullable(),
  customer_phone: z.string().trim().max(30).optional().nullable(),
  payment_method: z.enum(["CASH", "TRANSFER", "QRIS"]),
  cash_received: z.number().finite().min(0).max(1_000_000_000_000).optional().nullable(),
  offline_sync_id: z.string().trim().min(1).max(64).optional().nullable(),
  is_offline_sync: z.boolean().optional().default(false),
  items: z.array(z.object({ product_id: z.string().uuid(), qty: z.number().int().min(1).max(1_000_000), selling_price: z.number().finite().min(0).max(1_000_000_000_000) })).min(1).max(200)
}).superRefine((value, context) => {
  if (value.is_offline_sync && !value.offline_sync_id?.trim()) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["offline_sync_id"], message: "ID sinkronisasi offline wajib diisi." });
  }
});

txRoutes.get("/verify/:token", async (c) => {
  const token = c.req.param("token");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(token)) {
    return c.json({ success: false, message: "Kode verifikasi nota tidak valid." }, 400, { "Cache-Control": "no-store" });
  }
  const { data, error } = await createAdminClient(c.env).rpc("verify_transaction_receipt", { p_token: token });
  if (error) {
    console.error("Receipt verification lookup failed", { code: error.code });
    return c.json({ success: false, message: "Verifikasi nota sedang tidak tersedia." }, 503, { "Cache-Control": "no-store" });
  }
  if (!data) return c.json({ success: false, message: "Nota tidak ditemukan atau kode verifikasi tidak cocok." }, 404, { "Cache-Control": "no-store" });
  return c.json({ success: true, data }, 200, { "Cache-Control": "no-store, max-age=0" });
});

txRoutes.post("/checkout", async (c) => {
  const { user, location } = c.get("auth");
  const parsed = checkoutSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data transaksi tidak valid." }, 400);
  if (parsed.data.is_offline_sync) return c.json({ success: false, code: "ONLINE_ONLY", message: "Transaksi offline tidak didukung. Hubungkan perangkat ke internet lalu buat transaksi kembali." }, 400);
  const privileged = ["OWNER", "WAREHOUSE_ADMIN"].includes(user.role);
  const assignedOnly = ["CASHIER", "SALES"].includes(user.role);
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
  const authenticatedLocation = assignedOnly && location?.id === locationId ? location : null;
  let targetLocation = authenticatedLocation;
  if (!targetLocation) {
    const { data, error: locationError } = await admin.from("locations")
      .select("id, is_locked").eq("tenant_id", user.tenant_id).eq("id", locationId).maybeSingle();
    if (locationError) return c.json({ success: false, message: "Gagal memeriksa lokasi transaksi." }, 500);
    if (!data) return c.json({ success: false, message: "Lokasi tidak ditemukan pada usaha ini." }, 404);
    targetLocation = data;
  }
  if (targetLocation.is_locked) return c.json({ success: false, code: "TRANSACTION_CONFLICT", message: "Lokasi sedang dikunci (Shift Lock)." }, 409);
  const ids = [...new Set(parsed.data.items.map((i) => i.product_id))];
  const productsResult = await queryInBatches(ids, batch => admin.from("products")
    .select("id, retail_price, wholesale_price, wholesale_min_qty, is_active")
    .eq("tenant_id", user.tenant_id).in("id", batch));
  if (productsResult.error) return c.json({ success: false, message: "Gagal memeriksa harga produk." }, 500);
  const productMap = new Map(productsResult.data.map((p) => [p.id, p]));
  for (const item of parsed.data.items) {
    const p = productMap.get(item.product_id);
    if (!p || !p.is_active) return c.json({ success: false, message: "Produk tidak ditemukan atau tidak aktif." }, 400);
    const expected = p.wholesale_price != null && p.wholesale_min_qty != null && item.qty >= p.wholesale_min_qty
      ? Number(p.wholesale_price) : Number(p.retail_price);
    if (Number(item.selling_price) !== expected) {
      return c.json({ success: false, code: "PRICE_MISMATCH", message: "Harga jual tidak sesuai daftar harga produk." }, 400);
    }
  }
  if (parsed.data.payment_method === "CASH" && parsed.data.cash_received != null && parsed.data.cash_received < parsed.data.items.reduce((sum, item) => sum + item.qty * item.selling_price, 0)) return c.json({ success: false, message: "Uang diterima tidak boleh kurang dari total transaksi." }, 400);
  const invoiceResult = await admin.rpc("next_tenant_invoice_number", { p_tenant_id: user.tenant_id });
  const invoiceNumber = !invoiceResult.error && typeof invoiceResult.data === "string" ? invoiceResult.data : "INV-" + Date.now() + "-" + crypto.randomUUID().slice(0, 8);
  const { data, error } = await admin.rpc("process_sale_transaction", {
    p_tenant_id: user.tenant_id, p_location_id: locationId, p_user_id: user.id,
    p_invoice_number: invoiceNumber, p_customer_name: parsed.data.customer_name ?? null,
    p_customer_phone: parsed.data.customer_phone ?? null, p_payment_method: parsed.data.payment_method,
    p_offline_sync_id: parsed.data.offline_sync_id ?? null, p_items: parsed.data.items,
    p_is_offline_sync: false
  });
  if (error) {
    console.error("POS checkout RPC failed", { code: error.code, message: error.message.slice(0, 200) });
    const failure = mapCheckoutRpcError(error.message);
    return c.json({ success: false, ...failure }, failure.status);
  }
  const transactionId = (data as { transaction_id?: string } | null)?.transaction_id;
  let verificationToken: string | null = null;
  if (transactionId && parsed.data.payment_method === "CASH" && parsed.data.cash_received != null) {
    const total = Number((data as { total_amount?: number } | null)?.total_amount ?? parsed.data.items.reduce((sum, item) => sum + item.qty * item.selling_price, 0));
    const { data: cashSnapshot, error: cashError } = await admin.from("transactions")
      .update({ cash_received: parsed.data.cash_received, change_amount: Math.max(0, parsed.data.cash_received - total) })
      .eq("tenant_id", user.tenant_id).eq("id", transactionId).select("verification_token").single();
    if (cashError) console.error("Checkout cash snapshot update failed", { code: cashError.code });
    verificationToken = cashSnapshot?.verification_token ?? null;
  } else if (transactionId) {
    const { data: verification, error: verificationError } = await admin.from("transactions").select("verification_token")
      .eq("tenant_id", user.tenant_id).eq("id", transactionId).maybeSingle();
    if (verificationError) console.error("Receipt verification token lookup failed", { code: verificationError.code });
    verificationToken = verification?.verification_token ?? null;
  }
  return c.json({ success: true, data: { ...(data as Record<string, unknown>), verification_token: verificationToken } }, 201);
});

txRoutes.get("/summary", async (c) => {
  const { user } = c.get("auth");
  if (!["OWNER", "WAREHOUSE_ADMIN", "CASHIER", "SALES"].includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const jakartaOffsetMs = 7 * 60 * 60 * 1000;
  const jakartaNow = new Date(Date.now() + jakartaOffsetMs);
  const start = new Date(Date.UTC(jakartaNow.getUTCFullYear(), jakartaNow.getUTCMonth(), jakartaNow.getUTCDate()) - jakartaOffsetMs);
  let query = createAdminClient(c.env).from("transactions").select("total_amount")
    .eq("tenant_id", user.tenant_id).is("voided_at", null).gte("created_at", start.toISOString());
  if (["CASHIER", "SALES"].includes(user.role)) {
    if (!user.assigned_location_id) return c.json({ success: true, data: { total: 0, count: 0 } });
    query = query.eq("location_id", user.assigned_location_id);
  }
  const { data, error } = await query.limit(10000);
  if (error) return c.json({ success: false, message: "Gagal memuat ringkasan omzet." }, 500);
  const rows = data ?? [];
  let returnQuery = createAdminClient(c.env).from("customer_returns")
    .select("customer_return_items(refund_subtotal)")
    .eq("tenant_id", user.tenant_id).gte("created_at", start.toISOString());
  if (["CASHIER", "SALES"].includes(user.role)) {
    returnQuery = returnQuery.eq("return_location_id", user.assigned_location_id);
  }
  const { data: returnRows, error: returnError } = await returnQuery.limit(10000);
  if (returnError) return c.json({ success: false, message: "Gagal memuat ringkasan retur." }, 500);
  const returnedTotal = (returnRows ?? []).reduce((sum, row) =>
    sum + (row.customer_return_items ?? []).reduce((itemSum: number, item: { refund_subtotal: number | string }) =>
      itemSum + Number(item.refund_subtotal || 0), 0), 0);
  return c.json({ success: true, data: {
    total: rows.reduce((sum, row) => sum + Number(row.total_amount || 0), 0) - returnedTotal,
    count: rows.length
  } });
});


const customerReturnSchema = z.object({
  return_location_id: z.string().uuid(),
  reason: z.string().trim().min(1).max(500),
  settlement_type: z.enum(["CASH_REFUND", "NON_CASH_REFUND", "EXCHANGE"]),
  refund_payment_method: z.enum(["CASH", "NON_CASH"]).optional().nullable(),
  items: z.array(z.object({ transaction_item_id: z.string().uuid(), qty: z.number().int().positive().max(1_000_000) })).min(1).max(200)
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
  const { data, error } = await admin.rpc("process_customer_return", {
    p_tenant_id: user.tenant_id, p_user_id: user.id, p_transaction_id: id.data,
    p_return_location_id: parsed.data.return_location_id, p_reason: parsed.data.reason,
    p_items: parsed.data.items, p_settlement_type: parsed.data.settlement_type,
    p_refund_payment_method: parsed.data.refund_payment_method ?? null
  });
  if (error) return c.json({ success: false, message: error.message || "Retur gagal diproses." }, 400);
  return c.json({ success: true, data }, 201);
});

txRoutes.post("/:id/void", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Hanya Pemilik yang dapat membatalkan transaksi." }, 403);
  const id = z.string().uuid().safeParse(c.req.param("id"));
  const body = z.object({ reason: z.string().trim().min(1).max(500) }).safeParse(await c.req.json().catch(() => null));
  if (!id.success || !body.success) return c.json({ success: false, message: "ID transaksi dan alasan pembatalan wajib valid." }, 400);
  const { data, error } = await createAdminClient(c.env).rpc("void_sale_transaction", {
    p_tenant_id: user.tenant_id, p_transaction_id: id.data, p_user_id: user.id, p_reason: body.data.reason
  });
  if (error) return c.json({ success: false, message: /tidak ditemukan|sudah pernah|alasan|Owner|usaha|item/i.test(error.message) ? error.message : "Pembatalan transaksi gagal diproses." }, 400);
  return c.json({ success: true, data });
});

txRoutes.get("/", async (c) => {
  const { user } = c.get("auth");
  const admin = createAdminClient(c.env);
  let query = admin.from("transactions").select("*, transaction_items(*), customer_returns(*, customer_return_items(*))").eq("tenant_id", user.tenant_id)
    .order("created_at", { ascending: false }).limit(100);
  if (["CASHIER", "SALES"].includes(user.role)) {
    if (!user.assigned_location_id) return c.json({ success: true, data: [] });
    query = query.eq("location_id", user.assigned_location_id);
  } else if (!["OWNER", "WAREHOUSE_ADMIN"].includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const { data, error } = await query;
  if (error) return c.json({ success: false, message: "Gagal memuat transaksi." }, 500);
  const rows = data ?? [];
  const locationIds = [...new Set(rows.map((r) => r.location_id))];
  const userIds = [...new Set(rows.map((r) => r.user_id))];
  const productIds = [...new Set(rows.flatMap((r) => (r.transaction_items ?? []).map((i: { product_id: string }) => i.product_id)))];
  const [locations, users, products] = await Promise.all([
    queryInBatches(locationIds, batch => admin.from("locations").select("id, name").eq("tenant_id", user.tenant_id).in("id", batch)),
    queryInBatches(userIds, batch => admin.from("users").select("id, name").eq("tenant_id", user.tenant_id).in("id", batch)),
    queryInBatches(productIds, batch => admin.from("products").select("id, name, sku").eq("tenant_id", user.tenant_id).in("id", batch))
  ]);
  if (locations.error || users.error || products.error) return c.json({ success: false, message: "Gagal melengkapi detail transaksi." }, 500);
  const lMap = new Map(locations.data.map((v) => [v.id, v]));
  const uMap = new Map(users.data.map((v) => [v.id, v]));
  const pMap = new Map(products.data.map((v) => [v.id, v]));
  return c.json({ success: true, data: rows.map((r) => ({
    ...r, assigned_location_id: user.assigned_location_id ?? null, location: lMap.get(r.location_id) ?? null, cashier: uMap.get(r.user_id) ?? null,
    transaction_items: (r.transaction_items ?? []).map((i: { product_id: string }) => ({ ...i, product: pMap.get(i.product_id) ?? null }))
  })) });
});

export default txRoutes;
