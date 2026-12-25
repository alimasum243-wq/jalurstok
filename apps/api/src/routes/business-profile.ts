import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";
import { writeTenantAuditLog } from "../lib/tenant-audit";
import { parseQris } from "../lib/qris-emv";

const routes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const BUCKET = "tenant-logos";
const MAX_LOGO_BYTES = 1024 * 1024;

function imageExtension(bytes: Uint8Array): "png" | "jpg" | "webp" | null {
  if (bytes.length >= 8 &&
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "png";
  if (bytes.length >= 3 &&
      bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (bytes.length >= 12 &&
      String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
      String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "webp";
  return null;
}

function previousObjectPath(url: string | null, tenantId: string, kind: "logo" | "qris" = "logo"): string | null {
  if (!url) return null;
  try {
    const pathname = new URL(url).pathname;
    const marker = `/storage/v1/object/public/${BUCKET}/`;
    const index = pathname.indexOf(marker);
    if (index < 0) return null;
    const path = decodeURIComponent(pathname.slice(index + marker.length));
    if (!path.startsWith(`${tenantId}/`)) return null;
    const isQrisPath = path.startsWith(`${tenantId}/qris-`);
    return kind === "qris" ? (isQrisPath ? path : null) : (!isQrisPath ? path : null);
  } catch {
    return null;
  }
}


const paymentAccountSchema = z.object({
  id: z.string().trim().min(1).max(64),
  type: z.enum(["BANK", "EWALLET"]),
  provider: z.string().trim().min(1).max(50),
  account_number: z.string().trim().min(3).max(50),
  account_name: z.string().trim().min(1).max(100),
  active: z.boolean()
}).strict();
const paymentInfoSchema = z.object({
  payment_accounts: z.array(paymentAccountSchema).max(10),
  payment_note: z.string().trim().max(500).nullable()
}).strict();

routes.patch("/payment-info", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Hanya pemilik usaha yang dapat mengubah informasi pembayaran." }, 403);
  const parsed = paymentInfoSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data rekening dan catatan pembayaran tidak valid." }, 400);
  const ids = parsed.data.payment_accounts.map(account => account.id);
  if (new Set(ids).size !== ids.length) return c.json({ success: false, message: "ID rekening tidak boleh duplikat." }, 400);
  const paymentNote = parsed.data.payment_note?.trim() || null;
  const admin = createAdminClient(c.env);
  const { data, error } = await admin.from("tenants").update({
    payment_accounts: parsed.data.payment_accounts, payment_note: paymentNote
  }).eq("id", user.tenant_id).select("payment_accounts,payment_note").maybeSingle();
  if (error) return c.json({ success: false, message: "Gagal menyimpan informasi pembayaran toko." }, 500);
  if (!data) return c.json({ success: false, message: "Usaha tidak ditemukan." }, 404);
  const audited = await writeTenantAuditLog(c.env, {
    tenantId: user.tenant_id, actorUserId: user.id, action: "BUSINESS_PAYMENT_INFO_UPDATED",
    entityType: "tenant", entityId: user.tenant_id, summary: "Informasi pembayaran toko diperbarui.",
    metadata: { payment_account_count: parsed.data.payment_accounts.length, payment_note_updated: true }
  });
  if (!audited) return c.json({ success: false, message: "Informasi pembayaran tersimpan, tetapi audit gagal dicatat. Hubungi administrator." }, 503);
  return c.json({ success: true, data: { payment_accounts: data.payment_accounts, payment_note: data.payment_note } });
});

routes.patch("/name", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Hanya pemilik usaha yang dapat mengubah nama usaha." }, 403);

  const body = await c.req.json<{ business_name?: unknown }>().catch(() => null);
  if (!body || typeof body.business_name !== "string") {
    return c.json({ success: false, message: "Nama usaha wajib diisi." }, 400);
  }

  const businessName = body.business_name.trim();
  if (businessName.length < 2 || businessName.length > 120 || /[\u0000-\u001f\u007f]/.test(businessName)) {
    return c.json({ success: false, message: "Nama usaha harus 2–120 karakter dan tidak boleh mengandung karakter kontrol." }, 400);
  }

  const admin = createAdminClient(c.env);
  const { data, error } = await admin.from("tenants")
    .update({ business_name: businessName })
    .eq("id", user.tenant_id)
    .select("business_name")
    .maybeSingle<{ business_name: string }>();

  if (error) {
    console.error("Business name update failed", { operation: "business.name.update", code: error.code ?? "unknown", status: 500 });
    return c.json({ success: false, message: "Gagal menyimpan nama usaha." }, 500);
  }
  if (!data) return c.json({ success: false, message: "Usaha tidak ditemukan." }, 404);
  const audited = await writeTenantAuditLog(c.env, {
    tenantId: user.tenant_id, actorUserId: user.id, action: "BUSINESS_NAME_UPDATED",
    entityType: "tenant", entityId: user.tenant_id, summary: "Nama usaha diperbarui.",
    metadata: { business_name_updated: true }
  });
  if (!audited) return c.json({ success: false, message: "Nama usaha diperbarui, tetapi audit gagal dicatat. Hubungi administrator." }, 503);

  return c.json({ success: true, data: { business_name: data.business_name } });
});

routes.patch("/contact", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Hanya pemilik usaha yang dapat mengubah kontak dan alamat toko." }, 403);
  const body = await c.req.json<{ phone?: unknown; address?: unknown }>().catch(() => null);
  if (!body || (body.phone !== undefined && body.phone !== null && typeof body.phone !== "string") ||
      (body.address !== undefined && body.address !== null && typeof body.address !== "string")) {
    return c.json({ success: false, message: "Nomor telepon dan alamat harus berupa teks." }, 400);
  }
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const address = typeof body.address === "string" ? body.address.trim() : "";
  if (phone.length > 30 || /[\u0000-\u001f\u007f]/.test(phone) ||
      address.length > 240 || /[\u0000-\u001f\u007f]/.test(address)) {
    return c.json({ success: false, message: "Nomor telepon maksimal 30 karakter dan alamat maksimal 240 karakter." }, 400);
  }
  const admin = createAdminClient(c.env);
  const { data, error } = await admin.from("tenants").update({
    phone: phone || null, address: address || null
  }).eq("id", user.tenant_id).select("phone,address").maybeSingle();
  if (error) return c.json({ success: false, message: "Gagal menyimpan alamat dan nomor telepon toko." }, 500);
  if (!data) return c.json({ success: false, message: "Usaha tidak ditemukan." }, 404);
  const audited = await writeTenantAuditLog(c.env, {
    tenantId: user.tenant_id, actorUserId: user.id, action: "BUSINESS_CONTACT_UPDATED",
    entityType: "tenant", summary: "Nomor telepon dan alamat usaha diperbarui.",
    metadata: { phone_updated: true, address_updated: true }
  });
  if (!audited) return c.json({ success: false, message: "Profil diperbarui, tetapi audit gagal dicatat. Hubungi administrator." }, 503);
  return c.json({ success: true, data: { phone: data.phone, address: data.address } });
});

routes.post("/logo", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Hanya pemilik usaha yang dapat mengubah logo." }, 403);

  const body = await c.req.parseBody().catch(() => null);
  const file = body && body.logo;
  if (!(file instanceof File)) return c.json({ success: false, message: "Pilih file logo terlebih dahulu." }, 400);
  if (file.size < 1 || file.size > MAX_LOGO_BYTES) {
    return c.json({ success: false, message: "Ukuran logo maksimal 1 MB." }, 400);
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const extension = imageExtension(bytes);
  if (!extension) {
    return c.json({ success: false, message: "Format logo harus PNG, JPG, atau WebP yang valid." }, 400);
  }

  const admin = createAdminClient(c.env);
  const { data: current, error: currentError } = await admin.from("tenants")
    .select("logo_url").eq("id", user.tenant_id).maybeSingle<{ logo_url: string | null }>();
  if (currentError) return c.json({ success: false, message: "Gagal memeriksa profil usaha." }, 500);
  if (!current) return c.json({ success: false, message: "Usaha tidak ditemukan." }, 404);

  const objectPath = `${user.tenant_id}/${crypto.randomUUID()}.${extension}`;
  const { error: uploadError } = await admin.storage.from(BUCKET).upload(objectPath, bytes, {
    contentType: extension === "png" ? "image/png" : extension === "jpg" ? "image/jpeg" : "image/webp",
    cacheControl: "3600",
    upsert: false
  });
  if (uploadError) {
    console.error("Business logo upload failed", { operation: "business.logo.upload", code: "unknown", status: 500 });
    return c.json({ success: false, message: "Gagal mengunggah logo. Coba kembali." }, 500);
  }

  const { data: updated, error: updateError } = await admin.from("tenants")
    .update({ logo_url: admin.storage.from(BUCKET).getPublicUrl(objectPath).data.publicUrl })
    .eq("id", user.tenant_id)
    .select("logo_url")
    .single<{ logo_url: string }>();

  if (updateError || !updated) {
    await admin.storage.from(BUCKET).remove([objectPath]);
    return c.json({ success: false, message: "Gagal menyimpan logo pada profil usaha." }, 500);
  }

  const oldPath = previousObjectPath(current.logo_url, user.tenant_id);
  if (oldPath && oldPath !== objectPath) {
    const { error } = await admin.storage.from(BUCKET).remove([oldPath]);
    if (error) console.error("Previous business logo cleanup failed", { operation: "business.logo.cleanup_previous", code: "unknown", status: 200 });
  }

  const audited = await writeTenantAuditLog(c.env, {
    tenantId: user.tenant_id, actorUserId: user.id, action: "BUSINESS_LOGO_UPDATED",
    entityType: "tenant", entityId: user.tenant_id, summary: "Logo usaha diperbarui.",
    metadata: { logo_updated: true }
  });
  if (!audited) return c.json({ success: false, message: "Logo diperbarui, tetapi audit gagal dicatat. Hubungi administrator." }, 503);
  return c.json({ success: true, data: { logo_url: updated.logo_url } });
});

routes.delete("/logo", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Hanya pemilik usaha yang dapat mengubah logo." }, 403);

  const admin = createAdminClient(c.env);
  const { data: current, error: currentError } = await admin.from("tenants")
    .select("logo_url").eq("id", user.tenant_id).maybeSingle<{ logo_url: string | null }>();
  if (currentError) return c.json({ success: false, message: "Gagal memeriksa profil usaha." }, 500);
  if (!current) return c.json({ success: false, message: "Usaha tidak ditemukan." }, 404);

  const { error: updateError } = await admin.from("tenants").update({ logo_url: null }).eq("id", user.tenant_id);
  if (updateError) return c.json({ success: false, message: "Gagal menghapus logo dari profil usaha." }, 500);

  const oldPath = previousObjectPath(current.logo_url, user.tenant_id);
  if (oldPath) {
    const { error } = await admin.storage.from(BUCKET).remove([oldPath]);
    if (error) console.error("Business logo storage cleanup failed", { operation: "business.logo.cleanup", code: "unknown", status: 200 });
  }
  const audited = await writeTenantAuditLog(c.env, {
    tenantId: user.tenant_id, actorUserId: user.id, action: "BUSINESS_LOGO_DELETED",
    entityType: "tenant", entityId: user.tenant_id, summary: "Logo usaha dihapus.",
    metadata: { logo_removed: true }
  });
  if (!audited) return c.json({ success: false, message: "Logo dihapus, tetapi audit gagal dicatat. Hubungi administrator." }, 503);
  return c.json({ success: true, data: { logo_url: null } });
});


routes.post("/qris-image", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Hanya pemilik usaha yang dapat mengubah QRIS toko." }, 403);
  const body = await c.req.parseBody().catch(() => null);
  const file = body && body.qris_image;
  if (!(file instanceof File)) return c.json({ success: false, message: "Pilih foto QRIS terlebih dahulu." }, 400);
  if (file.size < 1 || file.size > MAX_LOGO_BYTES) return c.json({ success: false, message: "Ukuran foto QRIS maksimal 1 MB." }, 400);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const extension = imageExtension(bytes);
  if (!extension) return c.json({ success: false, message: "Format foto QRIS harus PNG, JPG, atau WebP yang valid." }, 400);
  const admin = createAdminClient(c.env);
  const { data: current, error: currentError } = await admin.from("tenants").select("qris_image_url").eq("id", user.tenant_id).maybeSingle<{ qris_image_url: string | null }>();
  if (currentError) return c.json({ success: false, message: "Gagal memeriksa pengaturan QRIS." }, 500);
  if (!current) return c.json({ success: false, message: "Usaha tidak ditemukan." }, 404);
  const objectPath = `${user.tenant_id}/qris-${crypto.randomUUID()}.${extension}`;
  const { error: uploadError } = await admin.storage.from(BUCKET).upload(objectPath, bytes, { contentType: extension === "png" ? "image/png" : extension === "jpg" ? "image/jpeg" : "image/webp", cacheControl: "3600", upsert: false });
  if (uploadError) return c.json({ success: false, message: "Gagal mengunggah foto QRIS." }, 500);
  const imageUrl = admin.storage.from(BUCKET).getPublicUrl(objectPath).data.publicUrl;
  const { data: updated, error: updateError } = await admin.from("tenants").update({ qris_image_url: imageUrl }).eq("id", user.tenant_id).select("qris_image_url").single<{ qris_image_url: string }>();
  if (updateError || !updated) {
    await admin.storage.from(BUCKET).remove([objectPath]);
    return c.json({ success: false, message: "Gagal menyimpan foto QRIS pada profil usaha." }, 500);
  }
  const oldPath = previousObjectPath(current.qris_image_url, user.tenant_id, "qris");
  if (oldPath && oldPath !== objectPath) {
    const { error } = await admin.storage.from(BUCKET).remove([oldPath]);
    if (error) console.error("Previous QRIS image cleanup failed", { operation: "business.qris.cleanup_previous", code: "unknown", status: 200 });
  }
  const audited = await writeTenantAuditLog(c.env, { tenantId: user.tenant_id, actorUserId: user.id, action: "BUSINESS_QRIS_IMAGE_UPDATED", entityType: "tenant", entityId: user.tenant_id, summary: "Foto QRIS toko diperbarui.", metadata: { qris_image_updated: true } });
  if (!audited) return c.json({ success: false, message: "Foto QRIS diperbarui, tetapi audit gagal dicatat. Hubungi administrator." }, 503);
  return c.json({ success: true, data: { qris_image_url: updated.qris_image_url } });
});

routes.delete("/qris-image", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Hanya pemilik usaha yang dapat mengubah QRIS toko." }, 403);
  const admin = createAdminClient(c.env);
  const { data: current, error: currentError } = await admin.from("tenants").select("qris_image_url").eq("id", user.tenant_id).maybeSingle<{ qris_image_url: string | null }>();
  if (currentError) return c.json({ success: false, message: "Gagal memeriksa pengaturan QRIS." }, 500);
  if (!current) return c.json({ success: false, message: "Usaha tidak ditemukan." }, 404);
  const { error: updateError } = await admin.from("tenants").update({ qris_image_url: null }).eq("id", user.tenant_id);
  if (updateError) return c.json({ success: false, message: "Gagal menghapus foto QRIS." }, 500);
  const oldPath = previousObjectPath(current.qris_image_url, user.tenant_id, "qris");
  if (oldPath) {
    const { error } = await admin.storage.from(BUCKET).remove([oldPath]);
    if (error) console.error("QRIS image storage cleanup failed", { operation: "business.qris.cleanup", code: "unknown", status: 200 });
  }
  const audited = await writeTenantAuditLog(c.env, { tenantId: user.tenant_id, actorUserId: user.id, action: "BUSINESS_QRIS_IMAGE_DELETED", entityType: "tenant", entityId: user.tenant_id, summary: "Foto QRIS toko dihapus.", metadata: { qris_image_removed: true } });
  if (!audited) return c.json({ success: false, message: "Foto QRIS dihapus, tetapi audit gagal dicatat. Hubungi administrator." }, 503);
  return c.json({ success: true, data: { qris_image_url: null } });
});

routes.patch("/qris-payload", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Hanya pemilik usaha yang dapat mengubah payload QRIS." }, 403);
  const body = await c.req.json<{ qris_payload?: unknown }>().catch(() => null);
  if (!body || !(body.qris_payload === null || typeof body.qris_payload === "string")) return c.json({ success: false, message: "Payload QRIS harus berupa teks atau null." }, 400);
  const payload = typeof body.qris_payload === "string" ? body.qris_payload.trim() : null;
  const normalized = payload || null;
  let metadata = { merchantName: null as string | null, merchantCity: null as string | null };
  if (normalized) {
    const parsed = parseQris(normalized);
    if (!parsed.valid) return c.json({ success: false, message: parsed.error || "Payload QRIS tidak valid." }, 400);
    metadata = { merchantName: parsed.merchantName, merchantCity: parsed.merchantCity };
  }
  const admin = createAdminClient(c.env);
  const { data, error } = await admin.from("tenants").update({ qris_payload: normalized }).eq("id", user.tenant_id).select("id").maybeSingle();
  if (error) return c.json({ success: false, message: "Gagal menyimpan payload QRIS." }, 500);
  if (!data) return c.json({ success: false, message: "Usaha tidak ditemukan." }, 404);
  const audited = await writeTenantAuditLog(c.env, { tenantId: user.tenant_id, actorUserId: user.id, action: normalized ? "BUSINESS_QRIS_PAYLOAD_UPDATED" : "BUSINESS_QRIS_PAYLOAD_DELETED", entityType: "tenant", entityId: user.tenant_id, summary: normalized ? "Payload QRIS toko diperbarui." : "Payload QRIS toko dihapus.", metadata: { qris_payload_updated: Boolean(normalized) } });
  if (!audited) return c.json({ success: false, message: "Payload QRIS tersimpan, tetapi audit gagal dicatat. Hubungi administrator." }, 503);
  return c.json({ success: true, data: { qris_payload: normalized, merchant_name: metadata.merchantName, merchant_city: metadata.merchantCity } });
});

export default routes;
