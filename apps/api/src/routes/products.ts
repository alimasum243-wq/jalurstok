import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";
import { writeTenantAuditLog } from "../lib/tenant-audit";
import { detectProductDuplicate, normalizeProductText } from "../lib/product-import.mjs";

const productRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const allowedRoles = ["OWNER", "WAREHOUSE_ADMIN"];
const productSchema = z.object({
  sku: z.string().trim().min(1).max(64),
  barcode: z.string().trim().max(64).optional().nullable(),
  name: z.string().trim().min(2).max(160),
  brand: z.string().trim().max(80).optional().nullable(),
  base_unit: z.string().trim().min(1).max(32).default("PCS"),
  purchase_unit: z.string().trim().max(32).optional().nullable(),
  conversion_rate: z.number().int().min(1).max(1_000_000).default(1),
  cost_price: z.number().finite().min(0).max(1_000_000_000_000),
  retail_price: z.number().finite().min(0).max(1_000_000_000_000),
  wholesale_price: z.number().finite().min(0).max(1_000_000_000_000).optional().nullable(),
  wholesale_min_qty: z.number().int().min(1).max(1_000_000).optional().nullable(),
  is_active: z.boolean().default(true)
}).superRefine((value, context) => {
  if ((value.wholesale_price == null) !== (value.wholesale_min_qty == null)) {
    context.addIssue({ code: "custom", message: "Harga grosir dan minimal jumlah grosir harus diisi bersamaan." });
  }
  if (value.purchase_unit && value.conversion_rate < 2) {
    context.addIssue({ code: "custom", message: "Isi per satuan beli minimal 2 jika satuan pembelian diisi." });
  }
});
const importRowSchema = z.object({
  sku: z.string().trim().min(1).max(64),
  barcode: z.string().trim().max(64).optional().nullable(),
  name: z.string().trim().min(2).max(160),
  brand: z.string().trim().max(80).optional().nullable(),
  base_unit: z.string().trim().min(1).max(32),
  cost_price: z.number().finite().min(0).max(1_000_000_000_000),
  retail_price: z.number().finite().min(0).max(1_000_000_000_000),
  purchase_unit: z.string().trim().max(32).optional().nullable(),
  conversion_rate: z.number().int().min(1).max(1_000_000).optional().default(1),
  wholesale_price: z.number().finite().min(0).max(1_000_000_000_000).optional().nullable(),
  wholesale_min_qty: z.number().int().min(1).max(1_000_000).optional().nullable()
}).superRefine((value, context) => {
  if ((value.wholesale_price == null) !== (value.wholesale_min_qty == null)) context.addIssue({ code: "custom", message: "Harga grosir dan minimal jumlah grosir harus diisi bersamaan." });
  if (value.purchase_unit && value.conversion_rate < 2) context.addIssue({ code: "custom", message: "Isi per satuan beli minimal 2 jika satuan pembelian diisi." });
});
type ImportRow = z.infer<typeof importRowSchema>;
type ProductRecord = { id: string; sku: string; barcode: string | null; name: string; brand: string | null; base_unit: string; is_active: boolean };
async function getTenantProducts(admin: ReturnType<typeof createAdminClient>, tenantId: string): Promise<ProductRecord[]> {
  const result: ProductRecord[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await admin.from("products").select("id,sku,barcode,name,brand,base_unit,is_active").eq("tenant_id", tenantId).order("id").range(offset, offset + 999);
    if (error) throw new Error("Gagal memeriksa katalog produk usaha.");
    result.push(...((data ?? []) as ProductRecord[]));
    if (!data || data.length < 1000) break;
  }
  return result;
}
async function ensureProductImportAudit(admin: ReturnType<typeof createAdminClient>, env: Bindings, tenantId: string, actorUserId: string, batchId: string, summary: Record<string, unknown>): Promise<boolean> {
  const { data, error } = await admin.from("tenant_audit_logs").select("id").eq("tenant_id", tenantId).eq("action", "PRODUCT_BULK_IMPORTED").eq("entity_type", "product_import_batch").eq("entity_id", batchId).limit(1).maybeSingle();
  if (error) return false;
  if (data) return true;
  const inserted = Number(summary.inserted ?? 0), skipped = Number(summary.skipped ?? 0), failed = Number(summary.failed ?? 0);
  return writeTenantAuditLog(env, { tenantId, actorUserId, action: "PRODUCT_BULK_IMPORTED", entityType: "product_import_batch", entityId: batchId, summary: `Import produk: ${inserted} ditambahkan, ${skipped} dilewati, ${failed} gagal.`, metadata: summary });
}

function validateRows(rows: unknown[], existing: ProductRecord[]) {
  const seenSku = new Set<string>();
  const seenBarcode = new Set<string>();
  return rows.map((raw, index) => {
    const excelRow = index + 2;
    const parsed = importRowSchema.safeParse(raw);
    if (!parsed.success) return { excel_row: excelRow, status: "VALIDATION_ERROR", import_allowed: false, reasons: parsed.error.issues.map(issue => issue.message), product: null, data: raw };
    const row = parsed.data;
    const duplicate = detectProductDuplicate(row, existing, seenSku, seenBarcode);
    const sku = normalizeProductText(row.sku);
    const barcode = normalizeProductText(row.barcode);
    if (sku) seenSku.add(sku);
    if (barcode) seenBarcode.add(barcode);
    return { excel_row: excelRow, status: duplicate.status, import_allowed: duplicate.status === "READY", reasons: duplicate.reason ? [duplicate.reason] : [], product: duplicate.product ? { id: duplicate.product.id, sku: duplicate.product.sku, name: duplicate.product.name, brand: duplicate.product.brand, base_unit: duplicate.product.base_unit, is_active: duplicate.product.is_active } : null, data: row };
  });
}

productRoutes.get("/", async (c) => {
  const { user } = c.get("auth");
  if (![...allowedRoles, "CASHIER", "SALES"].includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const requestedLocationId = c.req.query("location_id");
  const canViewAllLocations = allowedRoles.includes(user.role);
  const locationId = canViewAllLocations ? requestedLocationId || user.assigned_location_id : user.assigned_location_id;
  if (requestedLocationId && !canViewAllLocations && requestedLocationId !== user.assigned_location_id) return c.json({ success: false, message: "Akses lokasi ditolak." }, 403);
  const admin = createAdminClient(c.env);
  if (locationId) {
    const { data: location, error } = await admin.from("locations").select("id").eq("id", locationId).eq("tenant_id", user.tenant_id).maybeSingle();
    if (error) return c.json({ success: false, message: "Gagal memeriksa lokasi." }, 500);
    if (!location) return c.json({ success: false, message: "Lokasi tidak ditemukan." }, 404);
  }
  const q = (c.req.query("q") ?? "").trim().replace(/[,.()%_*\\'"]/g, " ").slice(0, 80).trim();
  const limit = Math.min(500, Math.max(1, Number.parseInt(c.req.query("limit") ?? "500", 10) || 500));
  const offset = Math.max(0, Number.parseInt(c.req.query("offset") ?? "0", 10) || 0);
  let query = admin.from("products").select("*", { count: "exact" }).eq("tenant_id", user.tenant_id).eq("is_active", true).order("name").range(offset, offset + limit - 1);
  if (q) query = query.or(`name.ilike.%${q}%,sku.ilike.%${q}%,barcode.eq.${q}`);
  const { data: products, error, count } = await query;
  if (error) return c.json({ success: false, message: "Gagal memuat produk." }, 500);
  const stockMap: Record<string, number> = {};
  if (locationId && products?.length) {
    const { data: stocks, error: stockError } = await admin.from("location_stocks").select("product_id,quantity").eq("tenant_id", user.tenant_id).eq("location_id", locationId).in("product_id", products.map(product => product.id));
    if (stockError) return c.json({ success: false, message: "Gagal memuat stok produk." }, 500);
    for (const stock of stocks ?? []) stockMap[stock.product_id] = stock.quantity;
  }
  const items = (products ?? []).map(product => {
    const { cost_price, ...safe } = product;
    return { ...(canViewAllLocations ? product : safe), stock_qty: locationId ? stockMap[product.id] ?? 0 : null };
  });
  return c.json({ success: true, data: items, pagination: { limit, offset, total: count ?? items.length, has_more: offset + items.length < (count ?? items.length) } });
});

productRoutes.post("/import/preview", async c => {
  const { user } = c.get("auth");
  if (!allowedRoles.includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const body = await c.req.json().catch(() => null) as { rows?: unknown } | null;
  if (!body || !Array.isArray(body.rows) || body.rows.length < 1 || body.rows.length > 1000) return c.json({ success: false, message: "File harus berisi 1–1.000 baris produk." }, 400);
  try {
    const rows = validateRows(body.rows, await getTenantProducts(createAdminClient(c.env), user.tenant_id));
    const counts = { ready: rows.filter(row => row.status === "READY").length, duplicates: rows.filter(row => ["DUPLICATE_SKU", "DUPLICATE_BARCODE"].includes(row.status)).length, review: rows.filter(row => ["POSSIBLE_DUPLICATE", "SIMILAR_NAME"].includes(row.status)).length, errors: rows.filter(row => row.status === "VALIDATION_ERROR").length };
    return c.json({ success: true, data: { rows, counts } });
  } catch (error) {
    return c.json({ success: false, message: error instanceof Error ? error.message : "Gagal memeriksa produk." }, 500);
  }
});

productRoutes.post("/import/commit", async c => {
  const { user } = c.get("auth");
  if (!allowedRoles.includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const body = await c.req.json().catch(() => null) as { idempotency_key?: string; rows?: unknown; decisions?: Record<string, boolean> } | null;
  if (!body || !z.string().uuid().safeParse(body.idempotency_key).success || !Array.isArray(body.rows) || body.rows.length < 1 || body.rows.length > 1000) return c.json({ success: false, message: "Kunci idempotensi atau data import tidak valid." }, 400);
  const admin = createAdminClient(c.env);
  const key = body.idempotency_key!;
  const { data: previous, error: lookupError } = await admin.from("product_import_batches").select("*").eq("tenant_id", user.tenant_id).eq("idempotency_key", key).maybeSingle();
  if (lookupError) return c.json({ success: false, message: "Gagal memeriksa riwayat import." }, 500);
  if (previous) {
    if (previous.summary?.status === "PROCESSING") return c.json({ success: false, message: "Import dengan kunci ini masih diproses. Tunggu sebentar lalu coba kembali." }, 409);
    if (!(await ensureProductImportAudit(admin, c.env, user.tenant_id, previous.actor_user_id ?? user.id, previous.id, previous.summary ?? {}))) return c.json({ success: false, message: "Import sudah selesai, tetapi audit belum tersimpan. Coba kembali." }, 503);
    return c.json({ success: true, data: previous.summary, idempotent_replay: true });
  }
  const validated = validateRows(body.rows, await getTenantProducts(admin, user.tenant_id));
  const { data: batch, error: batchError } = await admin.from("product_import_batches").insert({ tenant_id: user.tenant_id, actor_user_id: user.id, idempotency_key: key, source_type: "XLSX", total_rows: validated.length, summary: { status: "PROCESSING" } }).select("id").single();
  if (batchError || !batch) {
    const { data: raced } = await admin.from("product_import_batches").select("id,actor_user_id,summary").eq("tenant_id", user.tenant_id).eq("idempotency_key", key).maybeSingle();
    if (raced?.summary?.status === "PROCESSING") return c.json({ success: false, message: "Import dengan kunci ini masih diproses. Tunggu sebentar lalu coba kembali." }, 409);
    if (raced) {
      if (!(await ensureProductImportAudit(admin, c.env, user.tenant_id, raced.actor_user_id ?? user.id, raced.id, raced.summary ?? {}))) return c.json({ success: false, message: "Import sudah selesai, tetapi audit belum tersimpan. Coba kembali." }, 503);
      return c.json({ success: true, data: raced.summary, idempotent_replay: true });
    }
    return c.json({ success: false, message: "Import belum dapat dimulai. Silakan coba kembali." }, 503);
  }
  let inserted = 0, skipped = 0, failed = 0;
  const failures: Array<{ excel_row: number; sku: string; message: string }> = [];
  const importedRows: number[] = [];
  for (const row of validated) {
    if (row.status === "VALIDATION_ERROR") { failed++; failures.push({ excel_row: row.excel_row, sku: "", message: row.reasons.join(" ") }); continue; }
    if (["DUPLICATE_SKU", "DUPLICATE_BARCODE"].includes(row.status)) { skipped++; continue; }
    if (["POSSIBLE_DUPLICATE", "SIMILAR_NAME"].includes(row.status) && body.decisions?.[String(row.excel_row)] !== true) { skipped++; continue; }
    const parsed = importRowSchema.safeParse(row.data);
    if (!parsed.success) { failed++; failures.push({ excel_row: row.excel_row, sku: "", message: parsed.error.issues.map(issue => issue.message).join(" ") }); continue; }
    const { data, error } = await admin.from("products").insert({ ...parsed.data, tenant_id: user.tenant_id, is_active: true }).select("id").single();
    if (error?.code === "23505") { skipped++; }
    else if (error || !data) { failed++; failures.push({ excel_row: row.excel_row, sku: parsed.data.sku, message: "Produk gagal disimpan." }); }
    else { inserted++; importedRows.push(row.excel_row); }
  }
  const summary = { status: "COMPLETED", batch_id: batch.id, total: validated.length, inserted, skipped, failed, imported_rows: importedRows, failures };
  const { error: updateError } = await admin.from("product_import_batches").update({ inserted_count: inserted, skipped_count: skipped, failed_count: failed, summary }).eq("id", batch.id).eq("tenant_id", user.tenant_id);
  if (updateError) return c.json({ success: false, message: "Produk diproses tetapi laporan batch gagal disimpan. Hubungi administrator.", data: summary }, 503);
  const audited = await ensureProductImportAudit(admin, c.env, user.tenant_id, user.id, batch.id, summary);
  if (!audited) return c.json({ success: false, message: "Import selesai tetapi audit gagal dicatat.", data: summary }, 503);
  return c.json({ success: true, data: summary }, 201);
});

productRoutes.post("/", async c => {
  const { user } = c.get("auth");
  if (!allowedRoles.includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const parsed = productSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data produk tidak valid." }, 400);
  const { data, error } = await createAdminClient(c.env).from("products").insert({ ...parsed.data, tenant_id: user.tenant_id }).select("*").single();
  if (error || !data) return c.json({ success: false, message: error?.code === "23505" ? "SKU sudah digunakan." : "Gagal menyimpan produk." }, 400);
  if (!(await writeTenantAuditLog(c.env, { tenantId: user.tenant_id, actorUserId: user.id, action: "PRODUCT_CREATED", entityType: "product", entityId: data.id, summary: "Produk ditambahkan: " + data.name, metadata: { sku: data.sku, cost_price: data.cost_price, retail_price: data.retail_price, wholesale_price: data.wholesale_price, is_active: data.is_active } }))) return c.json({ success: false, message: "Produk tersimpan, tetapi audit gagal dicatat." }, 503);
  return c.json({ success: true, data }, 201);
});

productRoutes.patch("/:id", async c => {
  const { user } = c.get("auth");
  if (!allowedRoles.includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const parsed = productSchema.partial().safeParse(await c.req.json().catch(() => null));
  if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) return c.json({ success: false, message: "Data pembaruan tidak valid." }, 400);
  const { data, error } = await createAdminClient(c.env).from("products").update(parsed.data).eq("id", c.req.param("id")).eq("tenant_id", user.tenant_id).select("*").single();
  if (error || !data) return c.json({ success: false, message: "Produk tidak ditemukan." }, 404);
  const changed = Object.keys(parsed.data);
  if (!(await writeTenantAuditLog(c.env, { tenantId: user.tenant_id, actorUserId: user.id, action: "PRODUCT_UPDATED", entityType: "product", entityId: data.id, summary: "Produk diperbarui: " + data.name, metadata: { changed_fields: changed, cost_price: data.cost_price, retail_price: data.retail_price, wholesale_price: data.wholesale_price, is_active: data.is_active } }))) return c.json({ success: false, message: "Produk diperbarui, tetapi audit gagal dicatat." }, 503);
  return c.json({ success: true, data });
});

export default productRoutes;
