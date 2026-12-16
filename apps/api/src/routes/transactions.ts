import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";

const txRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

const checkoutSchema = z.object({
  location_id: z.string().uuid().optional(),
  customer_name: z.string().max(120).optional().nullable(),
  customer_phone: z.string().max(30).optional().nullable(),
  payment_method: z.enum(["CASH", "TRANSFER", "QRIS"]),
  offline_sync_id: z.string().max(64).optional().nullable(),
  items: z.array(z.object({ product_id: z.string().uuid(), qty: z.number().int().min(1), selling_price: z.number().min(0) })).min(1)
});

txRoutes.post("/checkout", async (c) => {
  const { user, location } = c.get("auth");
  const locId = location?.id;
  if (!locId) return c.json({ success: false, message: "Lokasi tidak aktif." }, 400);
  if (location?.is_locked) return c.json({ success: false, message: "Lokasi sedang dikunci (Shift Lock)." }, 423);
  const parsed = checkoutSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data transaksi tidak valid." }, 400);
  const inv = `INV-${Date.now()}`;
  const { data, error } = await createAdminClient(c.env).rpc("process_sale_transaction", {
    p_tenant_id: user.tenant_id, p_location_id: locId, p_user_id: user.id, p_invoice_number: inv,
    p_customer_name: parsed.data.customer_name ?? null, p_customer_phone: parsed.data.customer_phone ?? null,
    p_payment_method: parsed.data.payment_method, p_offline_sync_id: parsed.data.offline_sync_id ?? null,
    p_items: parsed.data.items
  });
  if (error) return c.json({ success: false, message: error.message }, 400);
  return c.json({ success: true, data }, 201);
});

txRoutes.get("/", async (c) => {
  const { user } = c.get("auth");
  const { data } = await createAdminClient(c.env).from("transactions").select("*, transaction_items(*)").eq("tenant_id", user.tenant_id).order("created_at", { ascending: false }).limit(50);
  return c.json({ success: true, data: data ?? [] });
});

export default txRoutes;
