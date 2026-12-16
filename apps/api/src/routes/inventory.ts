import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";

const inventoryRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const inboundSchema = z.object({
  location_id: z.string().uuid(), product_id: z.string().uuid(),
  qty_input: z.number().int().min(1).max(1_000_000),
  use_purchase_unit: z.boolean().default(false), notes: z.string().trim().max(200).optional()
});
const transferSchema = z.object({
  from_location_id: z.string().uuid(), to_location_id: z.string().uuid(),
  notes: z.string().trim().max(200).optional(),
  items: z.array(z.object({ product_id: z.string().uuid(), qty: z.number().int().min(1).max(1_000_000) })).min(1).max(200)
});

inventoryRoutes.post("/inbound", async (c) => {
  const { user } = c.get("auth");
  if (!["OWNER", "WAREHOUSE_ADMIN"].includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const parsed = inboundSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data stok masuk tidak valid." }, 400);
  const { data, error } = await createAdminClient(c.env).rpc("process_stock_inbound", {
    p_tenant_id: user.tenant_id, p_location_id: parsed.data.location_id, p_product_id: parsed.data.product_id,
    p_qty_input: parsed.data.qty_input, p_use_purchase_unit: parsed.data.use_purchase_unit,
    p_notes: parsed.data.notes ?? null, p_user_id: user.id
  });
  if (error) return c.json({ success: false, message: /Lokasi|Produk|Stok|Pengguna|Usaha/.test(error.message) ? error.message : "Gagal memproses stok masuk." }, 400);
  return c.json({ success: true, data }, 201);
});

inventoryRoutes.post("/transfer", async (c) => {
  const { user, subscription } = c.get("auth");
  if (!["OWNER", "WAREHOUSE_ADMIN"].includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  if (subscription.plan?.allow_stock_transfer !== true) return c.json({ success: false, message: "Paket langganan Anda belum mendukung fitur transfer stok antar lokasi." }, 403);
  const parsed = transferSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data transfer tidak valid." }, 400);
  const { data, error } = await createAdminClient(c.env).rpc("process_stock_transfer", {
    p_tenant_id: user.tenant_id, p_from_location_id: parsed.data.from_location_id,
    p_to_location_id: parsed.data.to_location_id, p_notes: parsed.data.notes ?? null,
    p_items: parsed.data.items, p_user_id: user.id
  });
  if (error) return c.json({ success: false, message: /Lokasi|Produk|Stok|Pengguna|Usaha|sama/.test(error.message) ? error.message : "Gagal memproses transfer stok." }, 400);
  return c.json({ success: true, data }, 201);
});

inventoryRoutes.get("/ledgers", async (c) => {
  const { user } = c.get("auth");
  const admin = createAdminClient(c.env);
  let query = admin.from("stock_ledgers").select("*").eq("tenant_id", user.tenant_id)
    .order("created_at", { ascending: false }).limit(200);
  const locationFilter = c.req.query("location_id");
  const productFilter = c.req.query("product_id");
  if (["CASHIER", "SALES"].includes(user.role)) {
    if (!user.assigned_location_id) return c.json({ success: true, data: [] });
    query = query.eq("location_id", user.assigned_location_id);
  } else if (!["OWNER", "WAREHOUSE_ADMIN"].includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  if (locationFilter) query = query.eq("location_id", locationFilter);
  if (productFilter) query = query.eq("product_id", productFilter);
  const { data, error } = await query;
  if (error) return c.json({ success: false, message: "Gagal memuat riwayat stok." }, 500);
  const rows = data ?? [];
  const productIds = [...new Set(rows.map((r) => r.product_id))];
  const locationIds = [...new Set(rows.map((r) => r.location_id))];
  const userIds = [...new Set(rows.map((r) => r.created_by).filter(Boolean))];
  const [products, locations, users] = await Promise.all([
    productIds.length ? admin.from("products").select("id, sku, name").eq("tenant_id", user.tenant_id).in("id", productIds) : Promise.resolve({ data: [], error: null }),
    locationIds.length ? admin.from("locations").select("id, name, type").eq("tenant_id", user.tenant_id).in("id", locationIds) : Promise.resolve({ data: [], error: null }),
    userIds.length ? admin.from("users").select("id, name").eq("tenant_id", user.tenant_id).in("id", userIds) : Promise.resolve({ data: [], error: null })
  ]);
  if (products.error || locations.error || users.error) return c.json({ success: false, message: "Gagal melengkapi informasi mutasi stok." }, 500);
  const pMap = new Map((products.data ?? []).map((p) => [p.id, p]));
  const lMap = new Map((locations.data ?? []).map((l) => [l.id, l]));
  const uMap = new Map((users.data ?? []).map((u) => [u.id, u]));
  return c.json({ success: true, data: rows.map((r) => ({
    ...r, product: pMap.get(r.product_id) ?? null, location: lMap.get(r.location_id) ?? null,
    actor: r.created_by ? uMap.get(r.created_by) ?? null : null
  })) });
});

export default inventoryRoutes;
