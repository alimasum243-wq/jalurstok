import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";
import { writeTenantAuditLog } from "../lib/tenant-audit";


const productRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

const productSchema = z.object({
  sku: z.string().trim().min(1).max(64),
  barcode: z.string().trim().max(64).optional().nullable(),
  brand: z.string().trim().max(100).optional().nullable(),
  name: z.string().trim().min(2).max(160),
  base_unit: z.string().trim().min(1).max(32).default("PCS"),
  purchase_unit: z.string().trim().max(32).optional().nullable(),
  conversion_rate: z.number().int().min(1).max(1_000_000).default(1),
  cost_price: z.number().finite().min(0).max(1_000_000_000_000),
  retail_price: z.number().finite().min(0).max(1_000_000_000_000),
  wholesale_price: z.number().finite().min(0).max(1_000_000_000_000).optional().nullable(),
  wholesale_min_qty: z.number().int().min(1).max(1_000_000).optional().nullable(),
  is_active: z.boolean().default(true)
});

productRoutes.get("/", async (c) => {
  const { user } = c.get("auth");
  if (!["OWNER", "WAREHOUSE_ADMIN", "CASHIER", "SALES"].includes(user.role)) {
    return c.json({ success: false, message: "Akses ditolak." }, 403);
  }

  const requestedLocationId = c.req.query("location_id");
  const canViewAllLocations = ["OWNER", "WAREHOUSE_ADMIN"].includes(user.role);
  const locationId = canViewAllLocations
    ? requestedLocationId || user.assigned_location_id
    : user.assigned_location_id;

  if (requestedLocationId && !canViewAllLocations && requestedLocationId !== user.assigned_location_id) {
    return c.json({ success: false, message: "Akses lokasi ditolak." }, 403);
  }

  const admin = createAdminClient(c.env);
  if (locationId) {
    const { data: location, error: locationError } = await admin
      .from("locations")
      .select("id")
      .eq("id", locationId)
      .eq("tenant_id", user.tenant_id)
      .maybeSingle();

    if (locationError) {
      return c.json({ success: false, message: "Gagal memeriksa lokasi." }, 500);
    }
    if (!location) {
      return c.json({ success: false, message: "Lokasi tidak ditemukan." }, 404);
    }
  }

  const requestedLimit = Number(c.req.query("limit"));
  const requestedPage = Number(c.req.query("page"));
  const limit = Number.isInteger(requestedLimit) && requestedLimit > 0 ? Math.min(requestedLimit, 1000) : 1000;
  const page = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;

  const q = (c.req.query("q") ?? "")
    .trim()
    .replace(/[,.()%_*\\'"]/g, " ")
    .slice(0, 80)
    .trim();

  let query = admin
    .from("products")
    .select("*")
    .eq("tenant_id", user.tenant_id)
    .eq("is_active", true)
    .order("name");

  if (c.req.query("page") !== undefined) {
    query = query.range((page - 1) * limit, page * limit - 1);
  } else {
    query = query.limit(limit);
  }

  if (q) {
    query = query.or(`name.ilike.%${q}%,sku.ilike.%${q}%,barcode.eq.${q}`);
  }

  const { data: products, error } = await query;
  if (error) {
    return c.json({ success: false, message: "Gagal memuat produk." }, 500);
  }

  const stockMap: Record<string, number> = {};
  if (locationId) {
    const { data: stocks, error: stockError } = await admin
      .from("location_stocks")
      .select("product_id, quantity")
      .eq("tenant_id", user.tenant_id)
      .eq("location_id", locationId);

    if (stockError) {
      return c.json({ success: false, message: "Gagal memuat stok produk." }, 500);
    }
    for (const stock of stocks ?? []) {
      stockMap[stock.product_id] = stock.quantity;
    }
  }

  const items = (products ?? []).map((product) => {
    const { cost_price, ...safeProduct } = product;
    return {
      ...(canViewAllLocations ? product : safeProduct),
      stock_qty: locationId ? (stockMap[product.id] ?? 0) : null
    };
  });

  return c.json({ success: true, data: items });
});

productRoutes.post("/", async (c) => {
  const { user } = c.get("auth");
  if (!["OWNER", "WAREHOUSE_ADMIN"].includes(user.role)) {
    return c.json({ success: false, message: "Akses ditolak." }, 403);
  }

  const parsed = productSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ success: false, message: "Data produk tidak valid." }, 400);
  }

  const admin = createAdminClient(c.env);
  const { data, error } = await admin
    .from("products")
    .insert({ ...parsed.data, tenant_id: user.tenant_id })
    .select("*")
    .single();

  if (error) {
    return c.json({ success: false, message: error.code === "23505" ? "SKU sudah digunakan." : "Gagal menyimpan produk." }, 400);
  }
  if (!(await writeTenantAuditLog(c.env, { tenantId: user.tenant_id, actorUserId: user.id, action: "PRODUCT_CREATED", entityType: "product", entityId: data.id, summary: "Produk ditambahkan: " + data.name, metadata: { sku: data.sku, cost_price: data.cost_price, retail_price: data.retail_price, wholesale_price: data.wholesale_price, is_active: data.is_active } }))) return c.json({ success: false, message: "Produk tersimpan, tetapi audit gagal dicatat." }, 503);
  return c.json({ success: true, data }, 201);
});

productRoutes.patch("/:id", async (c) => {
  const { user } = c.get("auth");
  if (!["OWNER", "WAREHOUSE_ADMIN"].includes(user.role)) {
    return c.json({ success: false, message: "Akses ditolak." }, 403);
  }

  const parsed = productSchema.partial().safeParse(await c.req.json().catch(() => null));
  if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) {
    return c.json({ success: false, message: "Data pembaruan tidak valid." }, 400);
  }

  const admin = createAdminClient(c.env);
  const { data, error } = await admin
    .from("products")
    .update(parsed.data)
    .eq("id", c.req.param("id"))
    .eq("tenant_id", user.tenant_id)
    .select("*")
    .single();

  if (error || !data) {
    return c.json({ success: false, message: "Produk tidak ditemukan." }, 404);
  }
  const changed = Object.keys(parsed.data);
  if (!(await writeTenantAuditLog(c.env, { tenantId: user.tenant_id, actorUserId: user.id, action: "PRODUCT_UPDATED", entityType: "product", entityId: data.id, summary: "Produk diperbarui: " + data.name, metadata: { changed_fields: changed, cost_price: data.cost_price, retail_price: data.retail_price, wholesale_price: data.wholesale_price, is_active: data.is_active } }))) return c.json({ success: false, message: "Produk diperbarui, tetapi audit gagal dicatat." }, 503);
  return c.json({ success: true, data });
});

export default productRoutes;
