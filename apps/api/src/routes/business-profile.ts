import { Hono } from "hono";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";

const routes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const BUCKET = "tenant-logos";
const MAX_LOGO_BYTES = 1024 * 1024;

function imageExtension(type: string, bytes: Uint8Array): "png" | "jpg" | "webp" | null {
  if (type === "image/png" && bytes.length >= 8 &&
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "png";
  if (type === "image/jpeg" && bytes.length >= 3 &&
      bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (type === "image/webp" && bytes.length >= 12 &&
      String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
      String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "webp";
  return null;
}

function previousObjectPath(url: string | null, tenantId: string): string | null {
  if (!url) return null;
  try {
    const pathname = new URL(url).pathname;
    const marker = `/storage/v1/object/public/${BUCKET}/`;
    const index = pathname.indexOf(marker);
    if (index < 0) return null;
    const path = decodeURIComponent(pathname.slice(index + marker.length));
    return path.startsWith(`${tenantId}/`) ? path : null;
  } catch {
    return null;
  }
}

routes.patch("/name", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Hanya pemilik usaha yang dapat mengubah nama usaha." }, 403);

  const body = await c.req.json<{ business_name?: unknown }>().catch(() => null);
  if (!body || typeof body.business_name !== "string") {
    return c.json({ success: false, message: "Nama usaha wajib diisi." }, 400);
  }

  const businessName = body.business_name.trim();
  if (businessName.length < 2 || businessName.length > 120 || /[\\u0000-\\u001f\\u007f]/.test(businessName)) {
    return c.json({ success: false, message: "Nama usaha harus 2–120 karakter dan tidak boleh mengandung karakter kontrol." }, 400);
  }

  const admin = createAdminClient(c.env);
  const { data, error } = await admin.from("tenants")
    .update({ business_name: businessName })
    .eq("id", user.tenant_id)
    .select("business_name")
    .maybeSingle<{ business_name: string }>();

  if (error) {
    console.error("Business name update failed", error.message);
    return c.json({ success: false, message: "Gagal menyimpan nama usaha." }, 500);
  }
  if (!data) return c.json({ success: false, message: "Usaha tidak ditemukan." }, 404);

  return c.json({ success: true, data: { business_name: data.business_name } });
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
  const extension = imageExtension(file.type, bytes);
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
    contentType: file.type,
    cacheControl: "3600",
    upsert: false
  });
  if (uploadError) {
    console.error("Business logo upload failed", uploadError.message);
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
    if (error) console.error("Previous business logo cleanup failed", error.message);
  }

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
    if (error) console.error("Business logo storage cleanup failed", error.message);
  }
  return c.json({ success: true, data: { logo_url: null } });
});

export default routes;
