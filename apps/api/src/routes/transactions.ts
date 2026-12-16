import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";

const txRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

const checkoutSchema = z.object({
  location_id: z.string().uuid().optional(),
  customer_name: z.string().trim().max(120).optional().nullable(),
  customer_phone: z.string().trim().max(30).optional().nullable(),
  payment_method: z.enum(["CASH", "TRANSFER", "QRIS"]),
  offline_sync_id: z.string().trim().min(1).max(64).optional().nullable(),
  items: z.array(z.object({
    product_id: z.string().uuid(),
    qty: z.number().int().min(1).max(1_000_000),
    selling_price: z.number().finite().min(0).max(1_000_000_000_000)
  })).min(1).max(200)
});

txRoutes.post("/checkout", async (c) => {
  const { user, location } = c.get("auth");
  const locationId = location?.id;

  if (!locationId) {
    return c.json({ success: false, message: "Lokasi tidak aktif." }, 400);
  }
  if (location.is_locked) {
    return c.json({ success: false, message: "Lokasi sedang dikunci (Shift Lock)." }, 423);
  }

  const parsed = checkoutSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ success: false, message: "Data transaksi tidak valid." }, 400);
  }
  if (parsed.data.location_id && parsed.data.location_id !== locationId) {
    return c.json({ success: false, message: "Lokasi transaksi tidak sesuai penugasan." }, 403);
  }

  const invoiceNumber = `INV-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
  const { data, error } = await createAdminClient(c.env).rpc("process_sale_transaction", {
    p_tenant_id: user.tenant_id,
    p_location_id: locationId,
    p_user_id: user.id,
    p_invoice_number: invoiceNumber,
    p_customer_name: parsed.data.customer_name ?? null,
    p_customer_phone: parsed.data.customer_phone ?? null,
    p_payment_method: parsed.data.payment_method,
    p_offline_sync_id: parsed.data.offline_sync_id ?? null,
    p_items: parsed.data.items
  });

  if (error) {
    const safeMessage = /Stok|Produk|Harga|Lokasi|Pengguna|Usaha/.test(error.message)
      ? error.message
      : "Transaksi gagal diproses.";
    return c.json({ success: false, message: safeMessage }, 400);
  }

  return c.json({ success: true, data }, 201);
});

txRoutes.get("/", async (c) => {
  const { user } = c.get("auth");
  const admin = createAdminClient(c.env);
  let query = admin
    .from("transactions")
    .select("*, transaction_items(*)")
    .eq("tenant_id", user.tenant_id)
    .order("created_at", { ascending: false })
    .limit(50);

  if (user.role === "CASHIER" || user.role === "SALES") {
    if (!user.assigned_location_id) {
      return c.json({ success: true, data: [] });
    }
    query = query.eq("location_id", user.assigned_location_id);
  } else if (!["OWNER", "WAREHOUSE_ADMIN"].includes(user.role)) {
    return c.json({ success: false, message: "Akses ditolak." }, 403);
  }

  const { data, error } = await query;
  if (error) {
    return c.json({ success: false, message: "Gagal memuat transaksi." }, 500);
  }
  return c.json({ success: true, data: data ?? [] });
});

export default txRoutes;
