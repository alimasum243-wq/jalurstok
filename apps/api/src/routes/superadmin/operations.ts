import { Hono } from "hono";
import type { Bindings, Variables } from "../../types";
import { createAdminClient } from "../../lib/supabase";
import { z } from "zod";
import { PLATFORM_ANNOUNCEMENTS_COLUMNS, PLATFORM_SETTINGS_COLUMNS, SUPPORT_REPORTS_ADMIN_COLUMNS } from "../../lib/query-columns";
import { audit, requireAudit, uuidParam } from "./shared";

const superRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

superRoutes.get("/reports", async (c) => {
  const status = c.req.query("status");
  const auditFailure = await requireAudit(c, "VIEW_SUPPORT_REPORTS_REQUESTED", undefined, { status: status ?? null });
  if (auditFailure) return auditFailure;
  const admin = createAdminClient(c.env);
  let query = admin.from("support_reports").select(SUPPORT_REPORTS_ADMIN_COLUMNS).order("created_at", { ascending: false }).limit(200);
  if (status && ["NEW", "IN_PROGRESS", "FIXED", "CLOSED"].includes(status)) query = query.eq("status", status);
  const category = c.req.query("category");
  if (category && ["SUGGESTION", "ISSUE", "UI_UX", "OTHER"].includes(category)) query = query.eq("category", category);
  const { data, error } = await query;
  if (error) return c.json({ success: false, message: "Gagal memuat laporan pelanggan. Pastikan migration Control Panel sudah diterapkan." }, 500);
  return c.json({ success: true, data: data ?? [] });
});

superRoutes.patch("/reports/:id", async (c) => {
  const parsedReportId = z.string().uuid().safeParse(c.req.param("id"));
  if (!parsedReportId.success) return c.json({ success: false, message: "ID laporan tidak valid." }, 400);
  const reportId = parsedReportId.data;
  const auditFailure = await requireAudit(c, "UPDATE_SUPPORT_REPORT_REQUESTED", undefined, { report_id: reportId });
  if (auditFailure) return auditFailure;
  const body = await c.req.json<{ status?: unknown; admin_notes?: unknown }>().catch(() => null);
  if (!body || (body.status !== undefined && !["NEW", "IN_PROGRESS", "FIXED", "CLOSED"].includes(String(body.status))) || (body.admin_notes !== undefined && (typeof body.admin_notes !== "string" || body.admin_notes.length > 2000))) {
    return c.json({ success: false, message: "Pembaruan laporan tidak valid." }, 400);
  }
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (body.status !== undefined) update.status = body.status;
  if (body.admin_notes !== undefined) update.admin_notes = body.admin_notes;
  const { data, error } = await createAdminClient(c.env).from("support_reports").update(update).eq("id", reportId).select("id, status, admin_notes, category").maybeSingle();
  if (error) return c.json({ success: false, message: "Gagal memperbarui laporan." }, 500);
  if (!data) return c.json({ success: false, message: "Laporan tidak ditemukan." }, 404);
  if (!(await audit(c, "UPDATE_SUPPORT_REPORT_SUCCEEDED", undefined, { report_id: data.id, status: data.status }))) {
    return c.json({ success: false, message: "Perubahan tersimpan, tetapi pencatatan hasil audit gagal. Periksa log keamanan." }, 503);
  }
  return c.json({ success: true, data });
});

const announcementBaseSchema = z.object({
  title: z.string().trim().min(2).max(160), body: z.string().trim().min(1).max(10000),
  severity: z.enum(["INFO","WARNING","MAINTENANCE"]), is_active: z.boolean().default(true),
  starts_at: z.string().datetime({ offset: true }).nullable().optional(), ends_at: z.string().datetime({ offset: true }).nullable().optional()
}).strict();
const announcementSchema = announcementBaseSchema.refine(v => !v.starts_at || !v.ends_at || Date.parse(v.starts_at) <= Date.parse(v.ends_at));
const announcementPatchSchema = announcementBaseSchema.partial().strict()
  .refine(v => Object.keys(v).length > 0)
  .refine(v => !v.starts_at || !v.ends_at || Date.parse(v.starts_at) <= Date.parse(v.ends_at));
const settingsPatchSchema = z.object({
  brand_name: z.string().trim().min(1).max(100).optional(),
  support_whatsapp: z.string().trim().max(30).nullable().optional(),
  default_trial_days: z.number().int().min(1).max(90).optional(),
  maintenance_notice: z.string().trim().max(2000).nullable().optional(),
  allow_public_signup: z.boolean().optional(),
  payment_accounts: z.array(z.object({
    id: z.string().trim().min(1).max(80),
    type: z.enum(["BANK", "EWALLET"]),
    provider: z.string().trim().min(1).max(50),
    account_number: z.string().trim().min(3).max(50),
    account_name: z.string().trim().min(1).max(100),
    active: z.boolean()
  }).strict()).max(10).optional(),
  payment_qris_payload: z.string().trim().max(1000).refine(value => value.startsWith("000201"), "Payload QRIS harus diawali 000201.").nullable().optional(),
  payment_note: z.string().trim().max(500).nullable().optional()
}).strict().refine(v => Object.keys(v).length > 0);

superRoutes.get("/announcements",async c=>{
  const auditFailure=await requireAudit(c,"VIEW_PLATFORM_ANNOUNCEMENTS_REQUESTED");if(auditFailure)return auditFailure;
  const {data,error}=await createAdminClient(c.env).from("platform_announcements").select(PLATFORM_ANNOUNCEMENTS_COLUMNS).order("created_at",{ascending:false});
  if(error)return c.json({success:false,message:"Gagal memuat pengumuman."},500);return c.json({success:true,data:data??[]});
});
superRoutes.post("/announcements",async c=>{
  const parsed=announcementSchema.safeParse(await c.req.json().catch(()=>null));if(!parsed.success)return c.json({success:false,message:"Data pengumuman tidak valid."},400);
  const auditFailure=await requireAudit(c,"CREATE_PLATFORM_ANNOUNCEMENT_REQUESTED",undefined,{severity:parsed.data.severity});if(auditFailure)return auditFailure;
  const {data,error}=await createAdminClient(c.env).from("platform_announcements").insert({...parsed.data,created_by:c.get("platformAdmin").id}).select(PLATFORM_ANNOUNCEMENTS_COLUMNS).single();
  if(error)return c.json({success:false,message:"Gagal membuat pengumuman."},500);
  if(!(await audit(c,"CREATE_PLATFORM_ANNOUNCEMENT_SUCCEEDED",undefined,{announcement_id:data.id})))return c.json({success:false,message:"Pengumuman dibuat tetapi audit gagal."},503);
  return c.json({success:true,data},201);
});
superRoutes.patch("/announcements/:id",async c=>{
  const id=uuidParam.safeParse(c.req.param("id")),parsed=announcementPatchSchema.safeParse(await c.req.json().catch(()=>null));
  if(!id.success||!parsed.success)return c.json({success:false,message:"Perubahan pengumuman tidak valid."},400);
  const auditFailure=await requireAudit(c,"UPDATE_PLATFORM_ANNOUNCEMENT_REQUESTED",undefined,{announcement_id:id.data});if(auditFailure)return auditFailure;
  const {data,error}=await createAdminClient(c.env).from("platform_announcements").update({...parsed.data,updated_at:new Date().toISOString()}).eq("id",id.data).select(PLATFORM_ANNOUNCEMENTS_COLUMNS).maybeSingle();
  if(error)return c.json({success:false,message:"Gagal memperbarui pengumuman."},500);if(!data)return c.json({success:false,message:"Pengumuman tidak ditemukan."},404);
  if(!(await audit(c,"UPDATE_PLATFORM_ANNOUNCEMENT_SUCCEEDED",undefined,{announcement_id:id.data})))return c.json({success:false,message:"Pengumuman berubah tetapi audit gagal."},503);
  return c.json({success:true,data});
});
superRoutes.delete("/announcements/:id",async c=>{
  const id=uuidParam.safeParse(c.req.param("id"));if(!id.success)return c.json({success:false,message:"ID pengumuman tidak valid."},400);
  const auditFailure=await requireAudit(c,"DELETE_PLATFORM_ANNOUNCEMENT_REQUESTED",undefined,{announcement_id:id.data});if(auditFailure)return auditFailure;
  const {data,error}=await createAdminClient(c.env).from("platform_announcements").delete().eq("id",id.data).select("id").maybeSingle();
  if(error)return c.json({success:false,message:"Gagal menghapus pengumuman."},500);if(!data)return c.json({success:false,message:"Pengumuman tidak ditemukan."},404);
  if(!(await audit(c,"DELETE_PLATFORM_ANNOUNCEMENT_SUCCEEDED",undefined,{announcement_id:id.data})))return c.json({success:false,message:"Pengumuman dihapus tetapi audit gagal."},503);
  return c.json({success:true,data});
});
superRoutes.get("/settings",async c=>{
  const auditFailure=await requireAudit(c,"VIEW_PLATFORM_SETTINGS_REQUESTED");if(auditFailure)return auditFailure;
  const {data,error}=await createAdminClient(c.env).from("platform_settings").select(PLATFORM_SETTINGS_COLUMNS).limit(1).maybeSingle();
  if(error)return c.json({success:false,message:"Gagal memuat pengaturan platform."},500);return c.json({success:true,data});
});
superRoutes.patch("/settings",async c=>{
  const parsed=settingsPatchSchema.safeParse(await c.req.json().catch(()=>null));if(!parsed.success)return c.json({success:false,message:"Pengaturan platform tidak valid."},400);
  const auditFailure=await requireAudit(c,"UPDATE_PLATFORM_SETTINGS_REQUESTED",undefined,{fields:Object.keys(parsed.data)});if(auditFailure)return auditFailure;
  const admin=createAdminClient(c.env),actor=c.get("platformAdmin").id;
  const {data:existing,error:readError}=await admin.from("platform_settings").select("id").limit(1).maybeSingle();
  if(readError)return c.json({success:false,message:"Gagal membaca pengaturan platform."},500);
  const result=existing?await admin.from("platform_settings").update({...parsed.data,updated_by:actor,updated_at:new Date().toISOString()}).eq("id",existing.id).select(PLATFORM_SETTINGS_COLUMNS).single()
    :await admin.from("platform_settings").insert({...parsed.data,updated_by:actor}).select(PLATFORM_SETTINGS_COLUMNS).single();
  if(result.error)return c.json({success:false,message:"Gagal menyimpan pengaturan platform."},500);
  if(!(await audit(c,"UPDATE_PLATFORM_SETTINGS_SUCCEEDED",undefined,{fields:Object.keys(parsed.data)})))return c.json({success:false,message:"Pengaturan tersimpan tetapi audit gagal."},503);
  return c.json({success:true,data:result.data});
});

export default superRoutes;