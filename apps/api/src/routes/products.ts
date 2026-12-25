import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";
import { writeTenantAuditLog } from "../lib/tenant-audit";
import { PRODUCT_SELECT_COLUMNS } from "../lib/query-columns";
import { buildProductDuplicateIndex, findProductDuplicate, normalizeDuplicateText } from "../lib/product-import-rules.mjs";
import { consumeRateLimit, rateLimitResponse } from "../middleware/rate-limit.mjs";


const productRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

const productFields = {
  sku: z.string().trim().min(1).max(64),
  barcode: z.preprocess(value => typeof value === "string" && value.trim() === "" ? null : value, z.string().trim().max(64).nullable().optional()),
  brand: z.preprocess(value => typeof value === "string" && value.trim() === "" ? null : value, z.string().trim().max(100).nullable().optional()),
  oem_code: z.preprocess(value => typeof value === "string" && value.trim() === "" ? null : value, z.string().trim().max(120).nullable().optional()),
  compatible_models: z.preprocess(value => typeof value === "string" && value.trim() === "" ? null : value, z.string().trim().max(500).nullable().optional()),
  name: z.string().trim().min(2).max(160),
  base_unit: z.string().trim().min(1).max(32).default("PCS"),
  purchase_unit: z.preprocess(value => typeof value === "string" && value.trim() === "" ? null : value, z.string().trim().max(32).nullable().optional()),
  conversion_rate: z.number().int().min(1).max(1_000_000).default(1),
  cost_price: z.number().finite().min(0).max(1_000_000_000_000),
  retail_price: z.number().finite().min(0).max(1_000_000_000_000),
  wholesale_price: z.number().finite().min(0).max(1_000_000_000_000).optional().nullable(),
  wholesale_min_qty: z.number().int().min(1).max(1_000_000).optional().nullable(),
  min_stock: z.number().int().min(0).max(2147483647).default(0),
  reorder_qty: z.number().int().min(1).max(2147483647).optional().nullable(),
  is_active: z.boolean().default(true),
  is_pinned: z.boolean().optional()
};
const validateWholesalePair = (value: { wholesale_price?: number | null; wholesale_min_qty?: number | null }, context: z.RefinementCtx) => {
  const hasPriceField = Object.prototype.hasOwnProperty.call(value, "wholesale_price");
  const hasMinimumField = Object.prototype.hasOwnProperty.call(value, "wholesale_min_qty");
  const hasPrice = value.wholesale_price != null;
  const hasMinimum = value.wholesale_min_qty != null;
  if (hasPriceField !== hasMinimumField || hasPrice !== hasMinimum) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: hasPrice ? ["wholesale_min_qty"] : ["wholesale_price"],
      message: "Harga grosir dan minimal jumlah grosir harus diisi berpasangan."
    });
  }
};
const productSchema = z.object(productFields).superRefine(validateWholesalePair);
const productPatchFields = Object.fromEntries(Object.entries(productFields).filter(([key]) => key !== "cost_price")) as Omit<typeof productFields, "cost_price">;
const productPatchSchema = z.object(productPatchFields).partial().superRefine(validateWholesalePair);
const costPriceSchema = z.number().finite().min(0).max(1_000_000_000_000);
const productQuotaMessage = (limit: number) => "Paket saat ini membatasi " + limit.toLocaleString("id-ID") + " produk aktif. Upgrade paket untuk menambahkan produk.";
async function checkProductQuota(admin: ReturnType<typeof createAdminClient>, tenantId: string, planId: string, additional: number) {
  const { data: plan, error: planError } = await admin.from("subscription_plans").select("max_products").eq("id", planId).maybeSingle();
  if (planError || !plan) return { error: true as const };
  const { count, error } = await admin.from("products").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("is_active", true);
  if (error) return { error: true as const };
  return { error: false as const, limit: plan.max_products as number, count: count ?? 0, allowed: (count ?? 0) + additional <= plan.max_products };
}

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

  const includeInactive = canViewAllLocations && c.req.query("include_inactive") === "true";
  let query = admin
    .from("products")
    .select(PRODUCT_SELECT_COLUMNS)
    .eq("tenant_id", user.tenant_id)
    .order("is_pinned", { ascending: false }).order("name");
  if (!includeInactive) query = query.eq("is_active", true);

  if (c.req.query("page") !== undefined) {
    query = query.range((page - 1) * limit, page * limit - 1);
  } else {
    query = query.limit(limit);
  }

  if (q) {
    query = query.or(`name.ilike.%${q}%,sku.ilike.%${q}%,barcode.eq.${q},oem_code.ilike.%${q}%,compatible_models.ilike.%${q}%`);
  }

  const { data: products, error } = await query;
  if (error) {
    return c.json({ success: false, message: "Gagal memuat produk." }, 500);
  }

  const stockMap: Record<string, number> = {};
  if (locationId) {
    const pageSize = 1000;
    let offset = 0;
    while (true) {
      const { data: stocks, error: stockError } = await admin
        .from("location_stocks")
        .select("product_id, quantity")
        .eq("tenant_id", user.tenant_id)
        .eq("location_id", locationId)
        .range(offset, offset + pageSize - 1);
      if (stockError) {
        return c.json({ success: false, message: "Gagal memuat stok produk." }, 500);
      }
      const page = stocks ?? [];
      for (const stock of page) stockMap[stock.product_id] = stock.quantity;
      if (page.length < pageSize) break;
      offset += pageSize;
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
  if (parsed.data.is_active) {
    const quota = await checkProductQuota(admin, user.tenant_id, c.get("auth").subscription.plan_id, 1);
    if (quota.error) return c.json({ success: false, message: "Kuota produk paket belum dapat diverifikasi." }, 500);
    if (!quota.allowed) return c.json({ success: false, message: productQuotaMessage(quota.limit) }, 403);
  }
  const { data, error } = await admin
    .from("products")
    .insert({ ...parsed.data, tenant_id: user.tenant_id })
    .select(PRODUCT_SELECT_COLUMNS)
    .single();

  if (error) {
    if (error.message.includes("QUOTA_EXCEEDED_PRODUCTS")) {
      const limit = Number(error.message.match(/QUOTA_EXCEEDED_PRODUCTS:(\d+)/)?.[1]);
      return c.json({ success: false, message: Number.isFinite(limit) ? productQuotaMessage(limit) : "Kuota produk aktif paket Anda sudah penuh. Upgrade paket untuk menambahkan produk." }, 403);
    }
    if (error.code === "23505") {
      const barcodeDuplicate = error.message.includes("products_tenant_active_barcode_uidx");
      return c.json({ success: false, message: barcodeDuplicate ? "Barcode sudah digunakan oleh produk aktif lain." : "SKU sudah digunakan." }, 409);
    }
    return c.json({ success: false, message: "Gagal menyimpan produk." }, 500);
  }
  if (!(await writeTenantAuditLog(c.env, { tenantId: user.tenant_id, actorUserId: user.id, action: "PRODUCT_CREATED", entityType: "product", entityId: data.id, summary: "Produk ditambahkan: " + data.name, metadata: { sku: data.sku, cost_price: data.cost_price, retail_price: data.retail_price, wholesale_price: data.wholesale_price, is_active: data.is_active } }))) return c.json({ success: false, message: "Produk tersimpan, tetapi audit gagal dicatat." }, 503);
  return c.json({ success: true, data }, 201);
});

productRoutes.patch("/:id", async (c) => {
  const { user } = c.get("auth");
  if (!["OWNER", "WAREHOUSE_ADMIN"].includes(user.role)) {
    return c.json({ success: false, message: "Akses ditolak." }, 403);
  }

  const requestBody = await c.req.json().catch(() => null);
  const requestData = requestBody && typeof requestBody === "object" && !Array.isArray(requestBody)
    ? requestBody as Record<string, unknown>
    : null;
  const parsed = productPatchSchema.safeParse(requestBody);
  const hasCostPrice = Boolean(requestData && Object.prototype.hasOwnProperty.call(requestData, "cost_price"));
  const parsedCostPrice = hasCostPrice ? costPriceSchema.safeParse(requestData?.cost_price) : null;
  if (!parsed.success || (hasCostPrice && !parsedCostPrice?.success)) {
    return c.json({ success: false, message: "Data pembaruan tidak valid." }, 400);
  }

  const patch = parsed.data;
  if (Object.keys(patch).length === 0 && !hasCostPrice) {
    return c.json({ success: false, message: "Data pembaruan tidak valid." }, 400);
  }

  const admin = createAdminClient(c.env);
  const { data: current, error: currentError } = await admin
    .from("products")
    .select(PRODUCT_SELECT_COLUMNS)
    .eq("id", c.req.param("id"))
    .eq("tenant_id", user.tenant_id)
    .maybeSingle();

  if (currentError) return c.json({ success: false, message: "Gagal memeriksa HPP produk." }, 500);
  if (!current) return c.json({ success: false, message: "Produk tidak ditemukan." }, 404);
  if (patch.is_active === true && !current.is_active) {
    const quota = await checkProductQuota(admin, user.tenant_id, c.get("auth").subscription.plan_id, 1);
    if (quota.error) return c.json({ success: false, message: "Kuota produk paket belum dapat diverifikasi." }, 500);
    if (!quota.allowed) return c.json({ success: false, message: productQuotaMessage(quota.limit) }, 403);
  }

  const requestedCostPrice = parsedCostPrice?.success ? parsedCostPrice.data : null;
  if (hasCostPrice && requestedCostPrice !== Number(current.cost_price)) {
    return c.json({ success: false, message: "HPP dikelola otomatis melalui Pembelian atau Stok Masuk." }, 403);
  }

  const unitChanged = (patch.conversion_rate !== undefined && patch.conversion_rate !== current.conversion_rate)
    || (patch.purchase_unit !== undefined && patch.purchase_unit !== current.purchase_unit);
  if (unitChanged) {
    const { data: openPurchaseItems, error: purchaseError } = await admin
      .from("stock_purchase_items")
      .select("id,stock_purchases!inner(id)")
      .eq("product_id", c.req.param("id"))
      .eq("stock_purchases.tenant_id", user.tenant_id)
      .in("stock_purchases.status", ["DRAFT", "ORDERED", "PARTIAL"])
      .limit(1);
    if (purchaseError) return c.json({ success: false, message: "Gagal memeriksa PO terbuka." }, 500);
    if (openPurchaseItems?.length) {
      return c.json({ success: false, message: "Satuan beli atau konversi tidak dapat diubah selama masih ada PO terbuka." }, 409);
    }
  }

  if (Object.keys(patch).length === 0) return c.json({ success: true, data: current });

  const { data, error } = await admin
    .from("products")
    .update(patch)
    .eq("id", c.req.param("id"))
    .eq("tenant_id", user.tenant_id)
    .select(PRODUCT_SELECT_COLUMNS)
    .single();

  if (error?.code === "23505") {
    return c.json({ success: false, message: error.message.includes("products_tenant_active_barcode_uidx")
      ? "Barcode sudah digunakan oleh produk aktif lain." : "SKU sudah digunakan." }, 409);
  }
  if (error?.message.includes("QUOTA_EXCEEDED_PRODUCTS")) {
    const limit = Number(error.message.match(/QUOTA_EXCEEDED_PRODUCTS:(\d+)/)?.[1]);
    return c.json({ success: false, message: Number.isFinite(limit) ? productQuotaMessage(limit) : "Kuota produk aktif paket Anda sudah penuh. Upgrade paket untuk menambahkan produk." }, 403);
  }
  if (error || !data) {
    return c.json({ success: false, message: "Produk tidak ditemukan." }, 404);
  }
  const changed = Object.keys(patch);
  if (!(await writeTenantAuditLog(c.env, { tenantId: user.tenant_id, actorUserId: user.id, action: "PRODUCT_UPDATED", entityType: "product", entityId: data.id, summary: "Produk diperbarui: " + data.name, metadata: { changed_fields: changed, cost_price: data.cost_price, retail_price: data.retail_price, wholesale_price: data.wholesale_price, is_active: data.is_active } }))) return c.json({ success: false, message: "Produk diperbarui, tetapi audit gagal dicatat." }, 503);
  return c.json({ success: true, data });
});

const importRowSchema = z.object({
  sku: z.string().trim().min(1).max(64),
  barcode: z.string().trim().max(64).optional().nullable(),
  nama_produk: z.string().trim().min(2).max(160),
  merek: z.string().trim().max(100).optional().nullable(),
  satuan_dasar: z.string().trim().min(1).max(32).default("PCS"),
  satuan_beli: z.string().trim().max(32).optional().nullable(),
  isi_per_satuan_beli: z.number().finite().int().min(1).max(1_000_000).default(1),
  harga_modal: z.number().finite().min(0).max(1_000_000_000_000),
  harga_ecer: z.number().finite().min(0).max(1_000_000_000_000),
  harga_grosir: z.number().finite().min(0).max(1_000_000_000_000).optional().nullable(),
  min_qty_grosir: z.number().finite().int().min(1).max(1_000_000).optional().nullable(),
  aktif: z.enum(["YA", "TIDAK"]).default("YA")
}).superRefine((row, context) => {
  const hasWholesalePrice = row.harga_grosir != null;
  const hasWholesaleMinimum = row.min_qty_grosir != null;
  if (hasWholesalePrice !== hasWholesaleMinimum) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: hasWholesalePrice ? ["min_qty_grosir"] : ["harga_grosir"],
      message: "Harga grosir dan minimal jumlah grosir harus diisi berpasangan."
    });
  }
});

const importFieldLabels: Record<string, string> = {
  sku: "SKU", barcode: "Barcode", nama_produk: "Nama produk", merek: "Merek",
  satuan_dasar: "Satuan dasar", satuan_beli: "Satuan beli",
  isi_per_satuan_beli: "Isi per satuan beli", harga_modal: "Harga modal",
  harga_ecer: "Harga ecer", harga_grosir: "Harga grosir",
  min_qty_grosir: "Minimal jumlah grosir", aktif: "Status aktif"
};

function importIssueReason(issue: { path: PropertyKey[]; code: string; message?: string }): string {
  const field = String(issue.path[0] ?? "");
  const label = importFieldLabels[field] ?? "Data";
  if (issue.code === "invalid_type") return label + " wajib diisi atau menggunakan format yang benar.";
  if (issue.code === "too_small") return label + " belum memenuhi nilai minimum.";
  if (issue.code === "too_big") return label + " melebihi batas yang diizinkan.";
  if (issue.code === "invalid_value") return label + " memiliki pilihan yang tidak dikenali.";
  if (issue.code === "custom" && issue.message) return issue.message;
  return label + " tidak valid. Periksa kembali nilainya.";
}

function parseImportNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  if (typeof value === "number") return value;
  const raw = String(value).trim().replace(/\s/g, "");
  if (!raw) return undefined;
  const normalized = raw.includes(",")
    ? raw.replace(/\./g, "").replace(",", ".")
    : /^\d{1,3}(?:\.\d{3})+$/.test(raw)
      ? raw.replace(/\./g, "")
      : raw;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function normalizeImportInput(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const row = value as Record<string, unknown>;
  const text = (input: unknown) => input === null || input === undefined ? "" : String(input).trim();
  const active = text(row.aktif || "YA").toLocaleUpperCase("id-ID");
  return {
    sku: text(row.sku),
    barcode: text(row.barcode) || null,
    nama_produk: text(row.nama_produk),
    merek: text(row.merek) || null,
    satuan_dasar: text(row.satuan_dasar) || "PCS",
    satuan_beli: text(row.satuan_beli) || null,
    isi_per_satuan_beli: parseImportNumber(row.isi_per_satuan_beli) ?? 1,
    harga_modal: parseImportNumber(row.harga_modal),
    harga_ecer: parseImportNumber(row.harga_ecer),
    harga_grosir: parseImportNumber(row.harga_grosir),
    min_qty_grosir: parseImportNumber(row.min_qty_grosir),
    aktif: active
  };
}

function toImportProductData(row: z.infer<typeof importRowSchema>) {
  return {
    sku: row.sku,
    barcode: row.barcode || null,
    name: row.nama_produk,
    brand: row.merek || null,
    base_unit: row.satuan_dasar || "PCS",
    purchase_unit: row.satuan_beli || null,
    conversion_rate: row.isi_per_satuan_beli || 1,
    cost_price: row.harga_modal,
    retail_price: row.harga_ecer,
    wholesale_price: row.harga_grosir ?? null,
    wholesale_min_qty: row.min_qty_grosir ?? null,
    is_active: row.aktif === "YA"
  };
}


async function loadTenantProducts(admin: ReturnType<typeof createAdminClient>, tenantId: string) {
  const products: Array<{ id: string; sku: string; barcode: string | null; name: string; brand: string | null; base_unit: string; is_active: boolean }> = [];
  const pageSize = 1000;
  const maxRows = 100000;
  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const { data, error } = await admin.from("products")
      .select("id,sku,barcode,name,brand,base_unit,is_active")
      .eq("tenant_id", tenantId)
      .order("id")
      .range(offset, offset + pageSize - 1);
    if (error) return { data: [], error };
    const page = data ?? [];
    products.push(...page);
    if (page.length < pageSize) return { data: products, error: null };
  }
  return { data: [], error: new Error("Katalog terlalu besar untuk diperiksa sekaligus. Gunakan pencarian atau hubungi dukungan.") };
}

productRoutes.post("/import/preview", async (c) => {
  const { user } = c.get("auth");
  if (!["OWNER", "WAREHOUSE_ADMIN"].includes(user.role)) {
    return c.json({ success: false, message: "Hanya Pemilik dan Admin Gudang yang dapat mengimpor produk." }, 403);
  }

  const body = z.object({ rows: z.array(z.unknown()).min(1).max(5000) })
    .safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ success: false, message: "File Excel kosong atau berisi terlalu banyak baris (maksimal 5.000)." }, 400);

  const admin = createAdminClient(c.env);
  const catalog = await loadTenantProducts(admin, user.tenant_id);
  if (catalog.error) return c.json({ success: false, message: "Gagal memeriksa katalog produk sebelum import." }, 500);

  const existing = catalog.data;
  const duplicateIndex = buildProductDuplicateIndex(existing);
  const seenSku = new Map<string, number>();
  const seenBarcode = new Map<string, number>();

  const rows = body.data.rows.map((raw, index) => {
    const rowNumber = index + 2;
    const parsed = importRowSchema.safeParse(normalizeImportInput(raw));
    if (!parsed.success) {
      const reasons = parsed.error.issues.map(importIssueReason);
      return { row_number: rowNumber, status: "INVALID" as const, reasons, data: null, duplicate_type: null, product_id: null, product_label: null, duplicate_of_row: null };
    }

    const data = toImportProductData(parsed.data);
    const skuKey = normalizeDuplicateText(data.sku);
    const barcodeKey = normalizeDuplicateText(data.barcode);
    const duplicateOfSku = seenSku.get(skuKey);
    const duplicateOfBarcode = barcodeKey ? seenBarcode.get(barcodeKey) : undefined;
    if (!duplicateOfSku) seenSku.set(skuKey, rowNumber);
    if (barcodeKey && !duplicateOfBarcode) seenBarcode.set(barcodeKey, rowNumber);

    if (duplicateOfSku || duplicateOfBarcode) {
      return {
        row_number: rowNumber, status: "DUPLICATE" as const,
        reasons: [duplicateOfSku ? "SKU sama dengan baris " + duplicateOfSku + " pada file ini." : "Barcode sama dengan baris " + duplicateOfBarcode + " pada file ini."],
        data, duplicate_type: duplicateOfSku ? "EXACT_SKU" : "EXACT_BARCODE",
        product_id: null, product_label: null, duplicate_of_row: duplicateOfSku ?? duplicateOfBarcode ?? null
      };
    }

    const duplicate = findProductDuplicate(duplicateIndex, data);
    if (duplicate) {
      const type = duplicate.type;
      const isSimilar = type === "SIMILAR_NAME";
      const reason = type === "EXACT_SKU" ? "SKU sudah terdaftar, termasuk produk nonaktif."
        : type === "EXACT_BARCODE" ? "Barcode sudah digunakan produk lain."
        : type === "LIKELY_SAME" ? "Nama, merek, dan satuan cocok dengan produk yang sudah terdaftar."
        : "Nama produk sangat mirip dengan " + duplicate.product.name + " (SKU " + duplicate.product.sku + "). Pastikan bukan barang yang sama.";
      return {
        row_number: rowNumber,
        status: isSimilar ? "WARNING_SIMILAR" as const : "DUPLICATE" as const,
        reasons: [reason],
        data,
        duplicate_type: type,
        product_id: isSimilar ? null : duplicate.product.id,
        product_label: duplicate.product.name + " · " + duplicate.product.sku,
        duplicate_of_row: null
      };
    }

    return { row_number: rowNumber, status: "NEW" as const, reasons: [], data, duplicate_type: null, product_id: null, product_label: null, duplicate_of_row: null };
  });

  return c.json({
    success: true,
    data: {
      total_rows: rows.length,
      new_count: rows.filter(row => row.status === "NEW").length,
      duplicate_count: rows.filter(row => row.status === "DUPLICATE").length,
      warning_count: rows.filter(row => row.status === "WARNING_SIMILAR").length,
      invalid_count: rows.filter(row => row.status === "INVALID").length,
      rows
    }
  });
});

const importCommitSchema = z.object({
  idempotency_key: z.string().uuid(),
  location_id: z.string().uuid().nullable().optional(),
  duplicate_mode: z.enum(["SKIP", "UPDATE"]).default("SKIP"),
  rows: z.array(z.object({
    row_number: z.number().int().min(2).max(50001),
    status: z.enum(["NEW", "DUPLICATE", "WARNING_SIMILAR", "INVALID"]),
    action: z.enum(["INSERT", "UPDATE", "SKIP", "INVALID"]),
    product_id: z.string().uuid().nullable().optional(),
    data: z.unknown().optional(),
    initial_stock: z.number().int().min(0).max(1_000_000).optional().default(0),
    message: z.string().trim().max(500).optional()
  })).min(1).max(5000)
});

productRoutes.post("/import/commit", async (c) => {
  const { user } = c.get("auth");
  if (!["OWNER", "WAREHOUSE_ADMIN"].includes(user.role)) {
    return c.json({ success: false, message: "Hanya Pemilik dan Admin Gudang yang dapat mengimpor produk." }, 403);
  }

  const rate = consumeRateLimit("product-import-commit", user.id + ":" + (c.req.header("CF-Connecting-IP") ?? ""), 10, 5 * 60_000);
  if (!rate.allowed) return rateLimitResponse(c, rate.retryAfterSeconds);
  const parsed = importCommitSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Konfirmasi import produk tidak valid." }, 400);

  const rpcRows = [];
  for (const row of parsed.data.rows) {
    if (row.action === "INVALID" || row.status === "INVALID") {
      rpcRows.push({ row_number: row.row_number, action: "INVALID", message: row.message ?? "Data tidak valid." });
      continue;
    }
    if (row.action === "SKIP") {
      rpcRows.push({ row_number: row.row_number, action: "SKIP", message: row.message ?? "Produk dilewati sesuai pilihan." });
      continue;
    }
    if ((row.initial_stock ?? 0) > 0 && (row.status !== "NEW" || row.action !== "INSERT" || !parsed.data.location_id)) {
      return c.json({ success: false, message: "Stok awal hanya boleh untuk produk baru dan wajib memilih lokasi." }, 400);
    }
    const product = productSchema.safeParse(row.data);
    if (!product.success) {
      return c.json({ success: false, message: "Data produk pada baris " + row.row_number + " tidak valid." }, 400);
    }
    if (row.action === "UPDATE" && (!row.product_id || row.status !== "DUPLICATE")) {
      return c.json({ success: false, message: "Pilih produk yang cocok sebelum memperbarui baris " + row.row_number + "." }, 400);
    }
    if (row.action === "INSERT" && !["NEW", "WARNING_SIMILAR"].includes(row.status)) {
      return c.json({ success: false, message: "Baris " + row.row_number + " terdeteksi duplikat dan tidak boleh ditambahkan sebagai produk baru." }, 400);
    }
    rpcRows.push({
      row_number: row.row_number,
      action: row.action,
      product_id: row.product_id ?? null,
      data: product.data,
      initial_stock: row.status === "NEW" && row.action === "INSERT" ? row.initial_stock ?? 0 : 0,
      message: row.message ?? null
    });
  }

  const admin = createAdminClient(c.env);
  const newProducts = rpcRows.filter(row => row.action === "INSERT" && row.data?.is_active !== false).length;
  if (newProducts > 0) {
    const quota = await checkProductQuota(admin, user.tenant_id, c.get("auth").subscription.plan_id, newProducts);
    if (quota.error) return c.json({ success: false, message: "Kuota produk paket belum dapat diverifikasi." }, 500);
    if (!quota.allowed) return c.json({ success: false, message: productQuotaMessage(quota.limit) }, 403);
  }
  const { data, error } = await admin.rpc("commit_product_import_batch", {
    p_tenant_id: user.tenant_id,
    p_user_id: user.id,
    p_idempotency_key: parsed.data.idempotency_key,
    p_duplicate_mode: parsed.data.duplicate_mode,
    p_rows: rpcRows,
    p_location_id: parsed.data.location_id ?? null
  });
  if (error) {
    if (error.message.includes("QUOTA_EXCEEDED_PRODUCTS")) {
      return c.json({ success: false, message: "Import dibatalkan karena total produk aktif akan melebihi kuota paket. Tidak ada perubahan stok yang dilakukan." }, 403);
    }
    const message = /sedang diproses/i.test(error.message)
      ? "Import dengan permintaan ini masih diproses. Tunggu sebentar lalu periksa kembali."
      : "Import produk gagal disimpan. Tidak ada perubahan stok yang dilakukan.";
    return c.json({ success: false, message }, /sedang diproses/i.test(error.message) ? 409 : 400);
  }
  return c.json({ success: true, data });
});

export default productRoutes;

