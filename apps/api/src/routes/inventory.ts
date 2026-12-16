import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";

const inventoryRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

const inboundSchema = z.object({
  location_id: z.string().uuid(),
  product_id: z.string().uuid(),
  qty_input: z.number().int().min(1),
  use_purchase_unit: z.boolean().default(false),
  notes: z.string().max(200).optional()
});

inventoryRoutes.post("/inbound", async (c) => {
  const { user } = c.get("auth");
  if (!["OWNER", "WAREHOUSE_ADMIN"].includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const parsed = inboundSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data stok masuk tidak valid." }, 400);

  const admin = createAdminClient(c.env);
  const { data: prod } = await admin.from("products").select("conversion_rate").eq("id", parsed.data.product_id).eq("tenant_id", user.tenant_id).single();
  if (!prod) return c.json({ success: false, message: "Produk tidak ditemukan." }, 404);

  const qtyBase = parsed.data.qty_input * (parsed.data.use_purchase_unit ? prod.conversion_rate : 1);
  const { data: curr } = await admin.from("location_stocks").select("quantity").eq("location_id", parsed.data.location_id).eq("product_id", parsed.data.product_id).maybeSingle();
  const newQty = (curr?.quantity ?? 0) + qtyBase;

  await admin.from("location_stocks").upsert({ tenant_id: user.tenant_id, location_id: parsed.data.location_id, product_id: parsed.data.product_id, quantity: newQty, updated_at: new Date().toISOString() }, { onConflict: "location_id,product_id" });
  await admin.from("stock_ledgers").insert({ tenant_id: user.tenant_id, location_id: parsed.data.location_id, product_id: parsed.data.product_id, reference_type: "INBOUND", qty_change: qtyBase, balance_after: newQty, notes: parsed.data.notes ?? "Stok masuk", created_by: user.id });

  return c.json({ success: true, data: { added_base_qty: qtyBase, balance_after: newQty } }, 201);
});

const transferSchema = z.object({
  from_location_id: z.string().uuid(),
  to_location_id: z.string().uuid(),
  notes: z.string().max(200).optional(),
  items: z.array(z.object({ product_id: z.string().uuid(), qty: z.number().int().min(1) })).min(1)
});

inventoryRoutes.post("/transfer", async (c) => {
  const { user } = c.get("auth");
  if (!["OWNER", "WAREHOUSE_ADMIN"].includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const parsed = transferSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data tidak valid." }, 400);
  const admin = createAdminClient(c.env);
  const { data: trf } = await admin.from("stock_transfers").insert({ tenant_id: user.tenant_id, from_location_id: parsed.data.from_location_id, to_location_id: parsed.data.to_location_id, notes: parsed.data.notes, created_by: user.id }).select("id").single();
  if (!trf) return c.json({ success: false, message: "Gagal transfer." }, 500);
  for (const item of parsed.data.items) {
    const { data: src } = await admin.from("location_stocks").select("quantity").eq("location_id", parsed.data.from_location_id).eq("product_id", item.product_id).maybeSingle();
    if ((src?.quantity ?? 0) < item.qty) return c.json({ success: false, message: "Stok kurang." }, 400);
    const sNew = (src?.quantity ?? 0) - item.qty;
    const { data: dst } = await admin.from("location_stocks").select("quantity").eq("location_id", parsed.data.to_location_id).eq("product_id", item.product_id).maybeSingle();
    const dNew = (dst?.quantity ?? 0) + item.qty;
    await admin.from("location_stocks").update({ quantity: sNew }).eq("location_id", parsed.data.from_location_id).eq("product_id", item.product_id);
    await admin.from("location_stocks").upsert({ tenant_id: user.tenant_id, location_id: parsed.data.to_location_id, product_id: item.product_id, quantity: dNew }, { onConflict: "location_id,product_id" });
  }
  return c.json({ success: true, data: { transfer_id: trf.id } }, 201);
});

inventoryRoutes.get("/ledgers", async (c) => {
  const { user } = c.get("auth");
  const { data } = await createAdminClient(c.env).from("stock_ledgers").select("*").eq("tenant_id", user.tenant_id).order("created_at", { ascending: false }).limit(100);
  return c.json({ success: true, data: data ?? [] });
});

export default inventoryRoutes;

