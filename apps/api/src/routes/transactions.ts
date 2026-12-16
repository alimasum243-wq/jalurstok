import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";

const txRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const checkoutSchema = z.object({
  location_id: z.string().uuid().optional(), customer_name: z.string().trim().max(120).optional().nullable(),
  customer_phone: z.string().trim().max(30).optional().nullable(),
  payment_method: z.enum(["CASH", "TRANSFER", "QRIS"]),
  offline_sync_id: z.string().trim().min(1).max(64).optional().nullable(),
  items: z.array(z.object({ product_id: z.string().uuid(), qty: z.number().int().min(1).max(1_000_000), selling_price: z.number().finite().min(0).max(1_000_000_000_000) })).min(1).max(200)
});

txRoutes.post("/checkout", async (c) => {
  const { user, location } = c.get("auth");
  const parsed = checkoutSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data transaksi tidak valid." }, 400);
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
  let cashierShiftId: string | null = null;
  if (user.role === "CASHIER") {
    const { data: activeShift, error: shiftError } = await admin.from("cashier_shifts").select("id")
      .eq("tenant_id", user.tenant_id).eq("cashier_id", user.id).eq("location_id", assignedLocationId!).eq("status", "OPEN").maybeSingle();
    if (shiftError) return c.json({ success: false, message: "Gagal memeriksa shift kasir." }, 500);
    if (!activeShift) return c.json({ success: false, message: "Buka shift terlebih dahulu sebelum melakukan transaksi." }, 409);
    cashierShiftId = activeShift.id;
  }
  const { data: targetLocation, error: locationError } = await admin.from("locations")
    .select("id, is_locked").eq("tenant_id", user.tenant_id).eq("id", locationId).maybeSingle();
  if (locationError) return c.json({ success: false, message: "Gagal memeriksa lokasi transaksi." }, 500);
  if (!targetLocation) return c.json({ success: false, message: "Lokasi tidak ditemukan pada usaha ini." }, 404);
  if (targetLocation.is_locked) return c.json({ success: false, message: "Lokasi sedang dikunci (Shift Lock)." }, 423);
  const ids = [...new Set(parsed.data.items.map((i) => i.product_id))];
  const { data: products, error: productError } = await admin.from("products")
    .select("id, retail_price, wholesale_price, wholesale_min_qty, is_active")
    .eq("tenant_id", user.tenant_id).in("id", ids);
  if (productError) return c.json({ success: false, message: "Gagal memeriksa harga produk." }, 500);
  const productMap = new Map((products ?? []).map((p) => [p.id, p]));
  for (const item of parsed.data.items) {
    const p = productMap.get(item.product_id);
    if (!p || !p.is_active) return c.json({ success: false, message: "Produk tidak ditemukan atau tidak aktif." }, 400);
    const expected = p.wholesale_price != null && p.wholesale_min_qty != null && item.qty >= p.wholesale_min_qty
      ? Number(p.wholesale_price) : Number(p.retail_price);
    if (Number(item.selling_price) !== expected) return c.json({ success: false, message: "Harga jual tidak sesuai daftar harga produk." }, 400);
  }
  const invoiceNumber = "INV-" + Date.now() + "-" + crypto.randomUUID().slice(0, 8);
  const { data, error } = await admin.rpc("process_sale_transaction", {
    p_tenant_id: user.tenant_id, p_location_id: locationId, p_user_id: user.id,
    p_invoice_number: invoiceNumber, p_customer_name: parsed.data.customer_name ?? null,
    p_customer_phone: parsed.data.customer_phone ?? null, p_payment_method: parsed.data.payment_method,
    p_offline_sync_id: parsed.data.offline_sync_id ?? null, p_items: parsed.data.items
  });
  if (error) return c.json({ success: false, message: /Stok|Produk|Harga|Lokasi|Pengguna|Usaha/.test(error.message) ? error.message : "Transaksi gagal diproses." }, 400);
  if (cashierShiftId && data?.transaction_id) {
    const { error: attachError } = await admin.from("transactions").update({ cashier_shift_id: cashierShiftId })
      .eq("id", data.transaction_id).eq("tenant_id", user.tenant_id).eq("user_id", user.id);
    if (attachError) return c.json({ success: false, message: "Transaksi tersimpan tetapi gagal ditautkan ke shift. Hubungi Owner sebelum mengulangi pembayaran." }, 500);
  }
  return c.json({ success: true, data }, 201);
});

txRoutes.get("/summary", async (c) => {
  const { user } = c.get("auth");
  if (!["OWNER", "WAREHOUSE_ADMIN", "CASHIER", "SALES"].includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const jakartaOffsetMs = 7 * 60 * 60 * 1000;
  const jakartaNow = new Date(Date.now() + jakartaOffsetMs);
  const start = new Date(Date.UTC(jakartaNow.getUTCFullYear(), jakartaNow.getUTCMonth(), jakartaNow.getUTCDate()) - jakartaOffsetMs);
  let query = createAdminClient(c.env).from("transactions").select("total_amount")
    .eq("tenant_id", user.tenant_id).gte("created_at", start.toISOString());
  if (["CASHIER", "SALES"].includes(user.role)) {
    if (!user.assigned_location_id) return c.json({ success: true, data: { total: 0, count: 0 } });
    query = query.eq("location_id", user.assigned_location_id);
  }
  const { data, error } = await query.limit(10000);
  if (error) return c.json({ success: false, message: "Gagal memuat ringkasan omzet." }, 500);
  const rows = data ?? [];
  return c.json({ success: true, data: { total: rows.reduce((sum, row) => sum + Number(row.total_amount || 0), 0), count: rows.length } });
});

txRoutes.get("/", async (c) => {
  const { user } = c.get("auth");
  const admin = createAdminClient(c.env);
  let query = admin.from("transactions").select("*, transaction_items(*)").eq("tenant_id", user.tenant_id)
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
    locationIds.length ? admin.from("locations").select("id, name").eq("tenant_id", user.tenant_id).in("id", locationIds) : Promise.resolve({ data: [], error: null }),
    userIds.length ? admin.from("users").select("id, name").eq("tenant_id", user.tenant_id).in("id", userIds) : Promise.resolve({ data: [], error: null }),
    productIds.length ? admin.from("products").select("id, name, sku").eq("tenant_id", user.tenant_id).in("id", productIds) : Promise.resolve({ data: [], error: null })
  ]);
  if (locations.error || users.error || products.error) return c.json({ success: false, message: "Gagal melengkapi detail transaksi." }, 500);
  const lMap = new Map((locations.data ?? []).map((v) => [v.id, v]));
  const uMap = new Map((users.data ?? []).map((v) => [v.id, v]));
  const pMap = new Map((products.data ?? []).map((v) => [v.id, v]));
  return c.json({ success: true, data: rows.map((r) => ({
    ...r, location: lMap.get(r.location_id) ?? null, cashier: uMap.get(r.user_id) ?? null,
    transaction_items: (r.transaction_items ?? []).map((i: { product_id: string }) => ({ ...i, product: pMap.get(i.product_id) ?? null }))
  })) });
});

export default txRoutes;
