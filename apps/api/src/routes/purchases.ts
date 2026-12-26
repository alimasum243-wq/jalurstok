import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";
import { getIdempotencyKey, runIdempotent } from "../lib/idempotency";

const purchaseRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const supplierSchema = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(30).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable()
});
const purchaseSchema = z.object({
  idempotency_key: z.string().optional(),
  location_id: z.string().uuid(),
  supplier_id: z.string().uuid().optional().nullable(),
  supplier_invoice: z.string().trim().max(80).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  shipping_cost: z.number().finite().min(0).max(999_999_999_999.99).optional().default(0),
  items: z.array(z.object({
    product_id: z.string().uuid(),
    qty_input: z.number().int().min(1).max(1_000_000),
    use_purchase_unit: z.boolean().default(false),
    unit_cost: z.number().finite().positive().max(999_999_999_999.99).optional().nullable()
  })).min(1).max(200)
});
function purchaseBusinessError(message: string, fallback: string): { message: string; conflict: boolean } {
  const rules: Array<[RegExp, string, boolean]> = [
    [/^Usaha tidak ditemukan|^Langganan/, "Status usaha atau langganan tidak memenuhi syarat.", false],
    [/^Pengguna tidak berhak/, "Akun Anda tidak memiliki izin untuk operasi pembelian.", false],
    [/^Lokasi penerima tidak ditemukan/, "Lokasi penerima tidak ditemukan.", false],
    [/^Lokasi penerima sedang dikunci/, "Lokasi penerima sedang dikunci.", true],
    [/^Pemasok tidak ditemukan/, "Pemasok tidak ditemukan atau tidak aktif.", false],
    [/^Produk .*tidak ditemukan|^Produk ini tidak memiliki satuan/, "Produk tidak tersedia atau data satuannya belum lengkap.", false],
    [/^Jumlah hasil konversi|^Jumlah penerimaan/, "Jumlah penerimaan melebihi batas yang diizinkan.", false],
    [/^Penerimaan melebihi sisa/, "Jumlah penerimaan melebihi sisa pesanan.", true],
    [/^Status pesanan tidak dapat menerima|^Pesanan pembelian tidak ditemukan/, "Pesanan tidak dapat menerima barang pada status saat ini.", true],
    [/^Produk .*duplikat|^Data .*tidak valid|^Detail barang .*tidak valid/, "Data barang pembelian tidak valid.", false],
    [/^Saldo stok melebihi batas|^Saldo stok melebihi batas atau data tenant/, "Saldo stok melebihi batas atau data tenant tidak konsisten.", true],
    [/^Produk pesanan tidak boleh duplikat/, "Produk dalam pesanan tidak boleh duplikat.", false],
    [/^Harga beli wajib diisi/, "Harga beli wajib diisi jika ongkos kirim lebih dari 0.", false],
    [/^Landed cost sudah dikunci/, "Landed cost sudah dikunci setelah penerimaan barang dimulai.", true],
    [/^Ongkos kirim tidak boleh lebih kecil/, "Ongkos kirim tidak boleh lebih kecil dari biaya yang sudah dialokasikan sebelumnya.", false],
    [/^Ongkos kirim pembelian tersedia/, "Ongkos kirim pembelian tersedia pada paket Pro dan Wholesale.", false]
  ];
  const match = rules.find(([pattern]) => pattern.test(message));
  return match ? { message: match[1], conflict: match[2] } : { message: fallback, conflict: false };
}

const allowed = (role: string) => ["OWNER", "WAREHOUSE_ADMIN"].includes(role);
function isAssignedLocation(user: { role: string; assigned_location_id?: string | null }, locationId: string): boolean {
  return user.role !== "WAREHOUSE_ADMIN" || Boolean(user.assigned_location_id && user.assigned_location_id === locationId);
}
const purchaseOrderSchema = purchaseSchema.extend({
  expected_date: z.string().date().optional().nullable(),
  status: z.enum(["DRAFT", "ORDERED"]).default("ORDERED")
});
const receiveSchema = z.object({
  idempotency_key: z.string().optional(),
  notes: z.string().trim().max(2000).optional().nullable(),
  shipping_cost: z.number().finite().min(0).max(999_999_999_999.99).optional(),
  items: z.array(z.object({
    product_id: z.string().uuid(),
    qty_receive_base: z.number().int().min(1).max(2147483647)
  })).min(1).max(200)
});

purchaseRoutes.get("/suppliers", async c => {
  const { user } = c.get("auth");
  if (!allowed(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const { data, error } = await createAdminClient(c.env).from("suppliers")
    .select("id,name,phone,notes,is_active,created_at")
    .eq("tenant_id", user.tenant_id).order("name").limit(500);
  if (error) return c.json({ success: false, message: "Gagal memuat daftar pemasok." }, 500);
  return c.json({ success: true, data: data ?? [] });
});

purchaseRoutes.post("/suppliers", async c => {
  const { user } = c.get("auth");
  if (!allowed(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const parsed = supplierSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data pemasok tidak valid." }, 400);
  const { data, error } = await createAdminClient(c.env).from("suppliers")
    .insert({ tenant_id: user.tenant_id, name: parsed.data.name, phone: parsed.data.phone ?? null, notes: parsed.data.notes ?? null })
    .select("id,name,phone,notes,is_active,created_at").single();
  if (error) return c.json({ success: false, message: "Gagal menyimpan pemasok." }, 400);
  return c.json({ success: true, data }, 201);
});

purchaseRoutes.patch("/suppliers", async c => {
  const { user } = c.get("auth");
  if (!allowed(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const parsed = supplierSchema.partial().extend({ id: z.string().uuid(), is_active: z.boolean().optional() })
    .refine(value => Object.keys(value).some(key => key !== "id"))
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data pemasok tidak valid." }, 400);
  const { id, ...changes } = parsed.data;
  const { data, error } = await createAdminClient(c.env).from("suppliers")
    .update(changes).eq("tenant_id", user.tenant_id).eq("id", id)
    .select("id,name,phone,notes,is_active,created_at").maybeSingle();
  if (error) return c.json({ success: false, message: "Gagal memperbarui pemasok." }, 400);
  if (!data) return c.json({ success: false, message: "Pemasok tidak ditemukan." }, 404);
  return c.json({ success: true, data });
});

purchaseRoutes.patch("/suppliers/:id", async c => {
  const { user } = c.get("auth");
  if (!allowed(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const supplierId = z.string().uuid().safeParse(c.req.param("id"));
  if (!supplierId.success) return c.json({ success: false, message: "ID pemasok tidak valid." }, 400);
  const parsed = supplierSchema.partial().extend({ is_active: z.boolean().optional() })
    .refine(value => Object.keys(value).length > 0)
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data pemasok tidak valid." }, 400);
  const { data, error } = await createAdminClient(c.env).from("suppliers")
    .update(parsed.data).eq("tenant_id", user.tenant_id).eq("id", supplierId.data)
    .select("id,name,phone,notes,is_active,created_at").maybeSingle();
  if (error) return c.json({ success: false, message: "Gagal memperbarui pemasok." }, 400);
  if (!data) return c.json({ success: false, message: "Pemasok tidak ditemukan." }, 404);
  return c.json({ success: true, data });
});

purchaseRoutes.get("/", async c => {
  const { user } = c.get("auth");
  if (!allowed(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const admin = createAdminClient(c.env);
  let purchaseQuery = admin.from("stock_purchases")
    .select("id,location_id,supplier_id,supplier_invoice,notes,total_cost,shipping_cost,shipping_cost_locked_at,created_by,created_at,status,expected_date,received_at,updated_at")
    .eq("tenant_id", user.tenant_id);
  if (user.role === "WAREHOUSE_ADMIN") {
    if (!user.assigned_location_id) return c.json({ success: true, data: [] });
    purchaseQuery = purchaseQuery.eq("location_id", user.assigned_location_id);
  }
  const { data: purchases, error } = await purchaseQuery.order("created_at", { ascending: false }).limit(100);
  if (error) return c.json({ success: false, message: "Gagal memuat riwayat pembelian." }, 500);
  const rows = purchases ?? [];
  const purchaseIds = rows.map(row => row.id);
  const supplierIds = [...new Set(rows.map(row => row.supplier_id).filter((id): id is string => Boolean(id)))];
  const locationIds = [...new Set(rows.map(row => row.location_id))];
  const [items, suppliers, locations] = await Promise.all([
    purchaseIds.length ? admin.from("stock_purchase_items").select("id,purchase_id,product_id,qty_input,use_purchase_unit,qty_base,qty_received_base,unit_cost_base,subtotal").in("purchase_id", purchaseIds) : Promise.resolve({ data: [], error: null }),
    supplierIds.length ? admin.from("suppliers").select("id,name").eq("tenant_id", user.tenant_id).in("id", supplierIds) : Promise.resolve({ data: [], error: null }),
    locationIds.length ? admin.from("locations").select("id,name").eq("tenant_id", user.tenant_id).in("id", locationIds) : Promise.resolve({ data: [], error: null })
  ]);
  if (items.error || suppliers.error || locations.error) return c.json({ success: false, message: "Gagal melengkapi riwayat pembelian." }, 500);
  const productIds = [...new Set((items.data ?? []).map(item => item.product_id))];
  const products = productIds.length
    ? await admin.from("products").select("id,name,sku,base_unit").eq("tenant_id", user.tenant_id).in("id", productIds)
    : { data: [], error: null };
  if (products.error) return c.json({ success: false, message: "Gagal memuat detail produk pembelian." }, 500);
  const supplierMap = new Map((suppliers.data ?? []).map(row => [row.id, row]));
  const locationMap = new Map((locations.data ?? []).map(row => [row.id, row]));
  const productMap = new Map((products.data ?? []).map(row => [row.id, row]));
  const itemMap = new Map<string, unknown[]>();
  for (const item of items.data ?? []) {
    const list = itemMap.get(item.purchase_id) ?? [];
    list.push({ ...item, product: productMap.get(item.product_id) ?? null });
    itemMap.set(item.purchase_id, list);
  }
  return c.json({ success: true, data: rows.map(row => ({
    ...row, supplier: row.supplier_id ? supplierMap.get(row.supplier_id) ?? null : null,
    location: locationMap.get(row.location_id) ?? null, items: itemMap.get(row.id) ?? []
  })) });
});

purchaseRoutes.post("/orders", async c => {
  const { user, subscription } = c.get("auth");
  if (!allowed(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const parsed = purchaseOrderSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data pesanan pembelian tidak valid." }, 400);
  if (!isAssignedLocation(user, parsed.data.location_id)) return c.json({ success: false, message: "Admin gudang hanya dapat mengelola pembelian di lokasi tugasnya." }, 403);
  if (parsed.data.shipping_cost > 0 && !["SALES_PRO", "WHOLESALE"].includes(subscription.plan_id)) return c.json({ success: false, message: "Ongkos kirim pembelian tersedia pada paket Pro dan Wholesale." }, 403);
  const admin=createAdminClient(c.env);const key=getIdempotencyKey(c,parsed.data);if(key.error)return c.json({success:false,message:key.error},400);
  const result=await runIdempotent(admin,user,"purchases.orders",key.key,parsed.data,async()=>{const {data,error}=await admin.rpc("create_purchase_order",{
    p_tenant_id:user.tenant_id,p_location_id:parsed.data.location_id,p_supplier_id:parsed.data.supplier_id??null,
    p_supplier_invoice:parsed.data.supplier_invoice??null,p_notes:parsed.data.notes??null,
    p_expected_date:parsed.data.expected_date??null,p_items:parsed.data.items,p_user_id:user.id,p_status:parsed.data.status,p_shipping_cost:parsed.data.shipping_cost
  });if(error){const mapped=purchaseBusinessError(error.message,"Pesanan pembelian gagal dibuat.");return {status:mapped.conflict?409:400,body:{success:false,message:mapped.message}};}return {status:201,body:{success:true,data}};});
  return c.json(result.body,result.status as 200|201|400|409|500);
});

purchaseRoutes.post("/:id/receive", async c => {
  const { user, subscription } = c.get("auth");
  if (!allowed(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const purchaseId = z.string().uuid().safeParse(c.req.param("id"));
  if (!purchaseId.success) return c.json({ success: false, message: "ID pembelian tidak valid." }, 400);
  if (user.role === "WAREHOUSE_ADMIN") {
    const { data: purchase, error: purchaseError } = await createAdminClient(c.env).from("stock_purchases")
      .select("location_id").eq("tenant_id", user.tenant_id).eq("id", purchaseId.data).maybeSingle();
    if (purchaseError) return c.json({ success: false, message: "Gagal memeriksa lokasi pesanan pembelian." }, 500);
    if (!purchase) return c.json({ success: false, message: "Pesanan pembelian tidak ditemukan." }, 404);
    if (!isAssignedLocation(user, purchase.location_id)) return c.json({ success: false, message: "Admin gudang hanya dapat memproses pembelian di lokasi tugasnya." }, 403);
  }
  const parsed = receiveSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data penerimaan barang tidak valid." }, 400);
  if (parsed.data.shipping_cost !== undefined && parsed.data.shipping_cost > 0 && !["SALES_PRO", "WHOLESALE"].includes(subscription.plan_id)) return c.json({ success: false, message: "Ongkos kirim pembelian tersedia pada paket Pro dan Wholesale." }, 403);
  const admin=createAdminClient(c.env);const key=getIdempotencyKey(c,parsed.data);if(key.error)return c.json({success:false,message:key.error},400);
  const payload={purchase_id:purchaseId.data,...parsed.data};
  const result=await runIdempotent(admin,user,"purchases.receive",key.key,payload,async()=>{const {data,error}=await admin.rpc("receive_stock_purchase_items",{
    p_tenant_id:user.tenant_id,p_purchase_id:purchaseId.data,p_items:parsed.data.items,p_user_id:user.id,p_notes:parsed.data.notes??null,p_shipping_cost:parsed.data.shipping_cost??null
  });if(error){const mapped=purchaseBusinessError(error.message,"Penerimaan barang gagal diproses.");return {status:mapped.conflict?409:400,body:{success:false,message:mapped.message}};}return {status:201,body:{success:true,data}};});
  return c.json(result.body,result.status as 200|201|400|409|500);
});

purchaseRoutes.patch("/:id/cancel", async c => {
  const { user } = c.get("auth");
  if (!allowed(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const purchaseId = z.string().uuid().safeParse(c.req.param("id"));
  if (!purchaseId.success) return c.json({ success: false, message: "ID pembelian tidak valid." }, 400);
  if (user.role === "WAREHOUSE_ADMIN") {
    const { data: purchase, error: purchaseError } = await createAdminClient(c.env).from("stock_purchases")
      .select("location_id").eq("tenant_id", user.tenant_id).eq("id", purchaseId.data).maybeSingle();
    if (purchaseError) return c.json({ success: false, message: "Gagal memeriksa lokasi pesanan pembelian." }, 500);
    if (!purchase) return c.json({ success: false, message: "Pesanan pembelian tidak ditemukan." }, 404);
    if (!isAssignedLocation(user, purchase.location_id)) return c.json({ success: false, message: "Admin gudang hanya dapat memproses pembelian di lokasi tugasnya." }, 403);
  }
  const { data, error } = await createAdminClient(c.env).rpc("cancel_purchase_order", {
    p_tenant_id: user.tenant_id,
    p_purchase_id: purchaseId.data,
    p_user_id: user.id
  });
  if (error) {
    const mapped = purchaseBusinessError(error.message, "Pesanan gagal dibatalkan.");
    return c.json({ success: false, message: mapped.message }, mapped.conflict ? 409 : 400);
  }
  return c.json({ success: true, data });
});

purchaseRoutes.post("/", async c => {
  const { user, subscription } = c.get("auth");
  if (!allowed(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const parsed = purchaseSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data pembelian tidak valid." }, 400);
  if (!isAssignedLocation(user, parsed.data.location_id)) return c.json({ success: false, message: "Admin gudang hanya dapat mengelola pembelian di lokasi tugasnya." }, 403);
  if (parsed.data.shipping_cost > 0 && !["SALES_PRO", "WHOLESALE"].includes(subscription.plan_id)) return c.json({ success: false, message: "Ongkos kirim pembelian tersedia pada paket Pro dan Wholesale." }, 403);
  const admin=createAdminClient(c.env);const key=getIdempotencyKey(c,parsed.data);if(key.error)return c.json({success:false,message:key.error},400);
  const result=await runIdempotent(admin,user,"purchases.direct",key.key,parsed.data,async()=>{const {data,error}=await admin.rpc("process_stock_purchase",{
    p_tenant_id:user.tenant_id,p_location_id:parsed.data.location_id,p_supplier_id:parsed.data.supplier_id??null,
    p_supplier_invoice:parsed.data.supplier_invoice??null,p_notes:parsed.data.notes??null,p_items:parsed.data.items,p_user_id:user.id,p_shipping_cost:parsed.data.shipping_cost
  });if(error){const mapped=purchaseBusinessError(error.message,"Pembelian gagal diproses.");return {status:mapped.conflict?409:400,body:{success:false,message:mapped.message}};}return {status:201,body:{success:true,data}};});
  return c.json(result.body,result.status as 200|201|400|409|500);
});

export default purchaseRoutes;
