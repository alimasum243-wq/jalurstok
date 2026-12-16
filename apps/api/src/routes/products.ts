import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";

const productRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

const productSchema = z.object({
  sku: z.string().trim().min(1).max(64),
  barcode: z.string().trim().max(64).optional().nullable(),
  name: z.string().trim().min(2).max(160),
  base_unit: z.string().trim().min(1).max(32).default("PCS"),
  purchase_unit: z.string().trim().max(32).optional().nullable(),
  conversion_rate: z.number().int().min(1).default(1),
  cost_price: z.number().min(0),
  retail_price: z.number().min(0),
  wholesale_price: z.number().min(0).optional().nullable(),
  wholesale_min_qty: z.number().int().min(1).optional().nullable(),
  is_active: z.boolean().default(true)
});

productRoutes.get("/", async (c) => {
  const { user } = c.get("auth");
  const q = c.req.query("q")?.trim();
  const locationId = c.req.query("location_id") || user.assigned_location_id;
  const admin = createAdminClient(c.env);

  let query = admin.from("products").select("*").eq("tenant_id", user.tenant_id).order("name");
  if (q) query = query.or(`name.ilike.%${q}%,sku.ilike.%${q}%,barcode.eq.${q}`);

  const { data: products, error } = await query;
  if (error) return c.json({ success: false, message: "Gagal memuat produk." }, 500);

  let stockMap: Record<string, number> = {};
  if (locationId) {
    const { data: stocks } = await admin.from("location_stocks").select("product_id, quantity").eq("tenant_id", user.tenant_id).eq("location_id", locationId);
    for (const s of stocks ?? []) stockMap[s.product_id] = s.quantity;
  }

  const items = (products ?? []).map((p) => ({ ...p, stock_qty: locationId ? (stockMap[p.id] ?? 0) : null }));
  return c.json({ success: true, data: items });
});

productRoutes.post("/", async (c) => {
  const { user } = c.get("auth");
  if (!["OWNER", "WAREHOUSE_ADMIN"].includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);

  const parsed = productSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data produk tidak valid." }, 400);

  const admin = createAdminClient(c.env);
  const { data, error } = await admin.from("products").insert({ ...parsed.data, tenant_id: user.tenant_id }).select("*").single();
  if (error) return c.json({ success: false, message: error.code === "23505" ? "SKU sudah digunakan." : "Gagal menyimpan produk." }, 400);
  return c.json({ success: true, data }, 201);
});

productRoutes.patch("/:id", async (c) => {
  const { user } = c.get("auth");
  if (!["OWNER", "WAREHOUSE_ADMIN"].includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);

  const parsed = productSchema.partial().safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data pembaruan tidak valid." }, 400);

  const admin = createAdminClient(c.env);
  const { data, error } = await admin.from("products").update(parsed.data).eq("id", c.req.param("id")).eq("tenant_id", user.tenant_id).select("*").single();
  if (error || !data) return c.json({ success: false, message: "Produk tidak ditemukan." }, 400);
  return c.json({ success: true, data });
});

export default productRoutes;
