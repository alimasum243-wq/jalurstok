import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";

const inventoryRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

const inboundSchema = z.object({
  location_id: z.string().uuid(),
  product_id: z.string().uuid(),
  qty_input: z.number().int().min(1).max(1_000_000),
  use_purchase_unit: z.boolean().default(false),
  notes: z.string().trim().max(200).optional()
});

inventoryRoutes.post("/inbound", async (c) => {
  const { user } = c.get("auth");
  if (!["OWNER", "WAREHOUSE_ADMIN"].includes(user.role)) {
    return c.json({ success: false, message: "Akses ditolak." }, 403);
  }

  const parsed = inboundSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ success: false, message: "Data stok masuk tidak valid." }, 400);
  }

  const { data, error } = await createAdminClient(c.env).rpc("process_stock_inbound", {
    p_tenant_id: user.tenant_id,
    p_location_id: parsed.data.location_id,
    p_product_id: parsed.data.product_id,
    p_qty_input: parsed.data.qty_input,
    p_use_purchase_unit: parsed.data.use_purchase_unit,
    p_notes: parsed.data.notes ?? null,
    p_user_id: user.id
  });

  if (error) {
    const message = /Lokasi|Produk|Stok|Pengguna|Usaha/.test(error.message)
      ? error.message
      : "Gagal memproses stok masuk.";
    return c.json({ success: false, message }, 400);
  }

  return c.json({ success: true, data }, 201);
});

const transferSchema = z.object({
  from_location_id: z.string().uuid(),
  to_location_id: z.string().uuid(),
  notes: z.string().trim().max(200).optional(),
  items: z.array(z.object({
    product_id: z.string().uuid(),
    qty: z.number().int().min(1).max(1_000_000)
  })).min(1).max(200)
});

inventoryRoutes.post("/transfer", async (c) => {
  const { user, subscription } = c.get("auth");
  if (!["OWNER", "WAREHOUSE_ADMIN"].includes(user.role)) {
    return c.json({ success: false, message: "Akses ditolak." }, 403);
  }

  if (subscription.plan?.allow_stock_transfer !== true) {
    return c.json({
      success: false,
      message: "Paket langganan Anda belum mendukung fitur transfer stok antar lokasi."
    }, 403);
  }

  const parsed = transferSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ success: false, message: "Data transfer tidak valid." }, 400);
  }

  const { data, error } = await createAdminClient(c.env).rpc("process_stock_transfer", {
    p_tenant_id: user.tenant_id,
    p_from_location_id: parsed.data.from_location_id,
    p_to_location_id: parsed.data.to_location_id,
    p_notes: parsed.data.notes ?? null,
    p_items: parsed.data.items,
    p_user_id: user.id
  });

  if (error) {
    const message = /Lokasi|Produk|Stok|Pengguna|Usaha|sama/.test(error.message)
      ? error.message
      : "Gagal memproses transfer stok.";
    return c.json({ success: false, message }, 400);
  }

  return c.json({ success: true, data }, 201);
});

inventoryRoutes.get("/ledgers", async (c) => {
  const { user } = c.get("auth");
  const admin = createAdminClient(c.env);
  let query = admin
    .from("stock_ledgers")
    .select("*")
    .eq("tenant_id", user.tenant_id)
    .order("created_at", { ascending: false })
    .limit(100);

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
    return c.json({ success: false, message: "Gagal memuat riwayat stok." }, 500);
  }

  return c.json({ success: true, data: data ?? [] });
});

export default inventoryRoutes;
