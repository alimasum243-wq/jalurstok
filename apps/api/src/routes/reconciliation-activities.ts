import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import { writeTenantAuditLog } from "../lib/tenant-audit";
import { canAccess } from "../lib/entitlements";
import type { Bindings, Variables } from "../types";

const routes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const reconciliationInput = z.object({
  location_id: z.string().uuid(),
  opening_cash: z.number().finite().min(0).max(999999999999.99),
  actual_cash: z.number().finite().min(0).max(999999999999.99),
  actual_non_cash: z.number().finite().min(0).max(999999999999.99),
  notes: z.string().trim().max(2000).optional().nullable()
}).refine(value => [value.opening_cash,value.actual_cash,value.actual_non_cash].every(amount => Number(amount.toFixed(2)) === amount), "Nominal maksimal 2 angka desimal.");
const activityCreate = z.object({
  entity_type: z.enum(["PRODUCT","PURCHASE","SALES_DEPOSIT","RETURN","RECONCILIATION","OPNAME","GENERAL"]).optional().nullable(),
  entity_id: z.string().uuid().optional().nullable(),
  title: z.string().trim().min(1).max(160),
  notes: z.string().trim().max(4000).optional().nullable(),
  priority: z.enum(["LOW","NORMAL","HIGH"]).default("NORMAL"),
  due_date: z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/).optional().nullable(),
  assigned_to: z.string().uuid().optional().nullable()
});
const activityPatch = z.object({
  status: z.enum(["OPEN","DONE","CANCELLED"]).optional(),
  notes: z.string().trim().max(4000).optional().nullable()
}).refine(value => Object.keys(value).length > 0);
const validDate = (value: string) => {
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
};

routes.get("/reconciliations", async c => {
  const { user } = c.get("auth");
  if (!["OWNER","CASHIER"].includes(user.role)) return c.json({success:false,message:"Akses ditolak."},403);
  const admin = createAdminClient(c.env);
  let query = admin.from("cash_reconciliations")
    .select("id,location_id,reconciliation_date,opening_cash,cash_sales,cash_refunds,expected_cash,actual_cash,cash_difference,non_cash_sales,non_cash_refunds,expected_non_cash,actual_non_cash,non_cash_difference,status,notes,review_note,reviewed_at,created_at,location:locations(id,name)")
    .eq("tenant_id",user.tenant_id).order("reconciliation_date",{ascending:false}).limit(100);
  if (user.role === "CASHIER") {
    if (!user.assigned_location_id) return c.json({success:true,data:[]});
    query = query.eq("location_id",user.assigned_location_id);
  }
  const {data,error}=await query;
  if(error)return c.json({success:false,message:"Gagal memuat riwayat rekonsiliasi."},500);
  return c.json({success:true,data:data??[]});
});

routes.post("/reconciliations", async c => {
  const {user}=c.get("auth");
  if(!["OWNER","CASHIER"].includes(user.role))return c.json({success:false,message:"Akses ditolak."},403);
  const parsed=reconciliationInput.safeParse(await c.req.json().catch(()=>null));
  if(!parsed.success)return c.json({success:false,message:"Data tutup kasir tidak valid."},400);
  const {data,error}=await createAdminClient(c.env).rpc("submit_cash_reconciliation_v1",{
    p_tenant_id:user.tenant_id,p_user_id:user.id,p_location_id:parsed.data.location_id,
    p_opening_cash:parsed.data.opening_cash,p_actual_cash:parsed.data.actual_cash,
    p_actual_non_cash:parsed.data.actual_non_cash,p_notes:parsed.data.notes??null
  });
  if(error){
    const message=error.message??"";
    if(/sudah dibuat|belum diperiksa|duplikat/i.test(message))return c.json({success:false,message:"Rekonsiliasi hari ini sudah dibuat dan belum diperiksa."},409);
    if(/tidak valid|berhak|penugasan|ditemukan|dikunci|langganan|ditangguhkan/i.test(message))return c.json({success:false,message:"Data rekonsiliasi tidak valid atau akses lokasi tidak sesuai."},400);
    console.error("Cash reconciliation RPC failed",{code:error.code??"unknown"});
    return c.json({success:false,message:"Gagal menyimpan rekonsiliasi."},500);
  }
  return c.json({success:true,data},201);
});

routes.patch("/reconciliations/:id/review",async c=>{
  const {user}=c.get("auth");
  if(user.role!=="OWNER")return c.json({success:false,message:"Akses ditolak."},403);
  const id=z.string().uuid().safeParse(c.req.param("id"));
  const parsed=z.object({review_note:z.string().trim().max(1000).optional().nullable()}).safeParse(await c.req.json().catch(()=>null));
  if(!id.success||!parsed.success)return c.json({success:false,message:"Data pemeriksaan tidak valid."},400);
  const admin=createAdminClient(c.env);
  const {data,error}=await admin.from("cash_reconciliations").update({
    status:"REVIEWED",review_note:parsed.data.review_note??null,reviewed_by:user.id,
    reviewed_at:new Date().toISOString(),updated_at:new Date().toISOString()
  }).eq("id",id.data).eq("tenant_id",user.tenant_id).neq("status","REVIEWED")
    .select("id,status,review_note,reviewed_by,reviewed_at").maybeSingle();
  if(error||!data)return c.json({success:false,message:"Rekonsiliasi tidak ditemukan atau sudah diperiksa."},404);
  const audited=await writeTenantAuditLog(c.env,{tenantId:user.tenant_id,actorUserId:user.id,
    action:"CASH_RECONCILIATION_REVIEWED",entityType:"cash_reconciliation",entityId:data.id,
    summary:"Rekonsiliasi kasir ditandai sudah diperiksa.",metadata:{review_note:data.review_note}});
  if(!audited)return c.json({success:false,message:"Pemeriksaan tersimpan, tetapi audit gagal dicatat."},503);
  return c.json({success:true,data});
});

function teamActivitiesEnabled(c:any){return canAccess(c.get("auth").subscription?.plan,"OWNER","team_activities");}
routes.get("/activities",async c=>{
  if(!teamActivitiesEnabled(c))return c.json({success:false,message:"Fitur Tindak Lanjut Tim tidak tersedia pada paket Anda."},403);
  const {user}=c.get("auth");
  const status=c.req.query("status"),entityType=c.req.query("entity_type"),mine=c.req.query("mine")==="1";
  if(status&&!["OPEN","DONE","CANCELLED"].includes(status))return c.json({success:false,message:"Filter status tidak valid."},400);
  if(entityType&&!["PRODUCT","PURCHASE","SALES_DEPOSIT","RETURN","RECONCILIATION","OPNAME","GENERAL"].includes(entityType))return c.json({success:false,message:"Filter entitas tidak valid."},400);
  const admin=createAdminClient(c.env);
  let query=admin.from("team_activities").select("id,entity_type,entity_id,title,notes,priority,due_date,assigned_to,status,created_by,completed_by,completed_at,created_at,updated_at,assignee:users!team_activities_assigned_to_fkey(id,name,role),creator:users!team_activities_created_by_fkey(id,name,role)")
    .eq("tenant_id",user.tenant_id).order("due_date",{ascending:true,nullsFirst:false}).order("created_at",{ascending:false}).limit(300);
  if(status)query=query.eq("status",status);
  if(entityType)query=query.eq("entity_type",entityType);
  if(user.role!=="OWNER"){
    if(mine)query=query.eq("assigned_to",user.id);
    else query=query.or("assigned_to.eq."+user.id+",created_by.eq."+user.id);
  } else if(mine)query=query.eq("assigned_to",user.id);
  const {data,error}=await query;
  if(error)return c.json({success:false,message:"Gagal memuat tindak lanjut tim."},500);
  return c.json({success:true,data:data??[]});
});

routes.get("/activity-assignees",async c=>{
  if(!teamActivitiesEnabled(c))return c.json({success:false,message:"Fitur Tindak Lanjut Tim tidak tersedia pada paket Anda."},403);
  const {user}=c.get("auth");
  const {data,error}=await createAdminClient(c.env).from("users")
    .select("id,name,role").eq("tenant_id",user.tenant_id).eq("is_active",true)
    .order("name",{ascending:true}).limit(200);
  if(error)return c.json({success:false,message:"Gagal memuat anggota tim."},500);
  return c.json({success:true,data:data??[]});
});

routes.post("/activities",async c=>{
  if(!teamActivitiesEnabled(c))return c.json({success:false,message:"Fitur Tindak Lanjut Tim tidak tersedia pada paket Anda."},403);
  const {user}=c.get("auth");
  const parsed=activityCreate.safeParse(await c.req.json().catch(()=>null));
  if(!parsed.success||(parsed.data.due_date&&!validDate(parsed.data.due_date)))return c.json({success:false,message:"Data tindak lanjut tidak valid."},400);
  const admin=createAdminClient(c.env);
  if(parsed.data.assigned_to){
    const {data:assignee}=await admin.from("users").select("id").eq("id",parsed.data.assigned_to).eq("tenant_id",user.tenant_id).eq("is_active",true).maybeSingle();
    if(!assignee)return c.json({success:false,message:"Penerima tugas tidak aktif atau bukan anggota usaha ini."},400);
  }
  const {data,error}=await admin.from("team_activities").insert({
    tenant_id:user.tenant_id,...parsed.data,created_by:user.id,status:"OPEN"
  }).select("id,entity_type,entity_id,title,notes,priority,due_date,assigned_to,status,created_by,created_at,updated_at").single();
  if(error)return c.json({success:false,message:"Gagal membuat tindak lanjut."},500);
  const audited=await writeTenantAuditLog(c.env,{tenantId:user.tenant_id,actorUserId:user.id,
    action:"TEAM_ACTIVITY_CREATED",entityType:"team_activity",entityId:data.id,
    summary:"Tindak lanjut tim dibuat: "+data.title,metadata:{priority:data.priority,assigned_to:data.assigned_to}});
  if(!audited)return c.json({success:false,message:"Tindak lanjut dibuat, tetapi audit gagal dicatat."},503);
  return c.json({success:true,data},201);
});

routes.patch("/activities/:id",async c=>{
  if(!teamActivitiesEnabled(c))return c.json({success:false,message:"Fitur Tindak Lanjut Tim tidak tersedia pada paket Anda."},403);
  const {user}=c.get("auth");
  const id=z.string().uuid().safeParse(c.req.param("id"));
  if(!id.success)return c.json({success:false,message:"ID tindak lanjut tidak valid."},400);
  const parsed=activityPatch.safeParse(await c.req.json().catch(()=>null));
  if(!parsed.success)return c.json({success:false,message:"Perubahan tindak lanjut tidak valid."},400);
  const admin=createAdminClient(c.env);
  let existingQuery=admin.from("team_activities").select("id,title,assigned_to,created_by,status").eq("id",id.data).eq("tenant_id",user.tenant_id);
  const {data:existing}=await existingQuery.maybeSingle();
  if(!existing)return c.json({success:false,message:"Tindak lanjut tidak ditemukan."},404);
  if(user.role!=="OWNER"&&existing.assigned_to!==user.id&&existing.created_by!==user.id)return c.json({success:false,message:"Akses ditolak."},403);
  const patch={...parsed.data,updated_at:new Date().toISOString(),
    ...(parsed.data.status==="DONE"?{completed_by:user.id,completed_at:new Date().toISOString()}:{})};
  if(parsed.data.status==="OPEN"||parsed.data.status==="CANCELLED")Object.assign(patch,{completed_by:null,completed_at:null});
  const {data,error}=await admin.from("team_activities").update(patch).eq("id",existing.id).eq("tenant_id",user.tenant_id)
    .select("id,title,status,notes,priority,due_date,assigned_to,completed_by,completed_at,updated_at").single();
  if(error)return c.json({success:false,message:"Gagal memperbarui tindak lanjut."},500);
  const audited=await writeTenantAuditLog(c.env,{tenantId:user.tenant_id,actorUserId:user.id,
    action:"TEAM_ACTIVITY_UPDATED",entityType:"team_activity",entityId:data.id,
    summary:"Tindak lanjut tim diperbarui: "+data.title,metadata:{status:data.status}});
  if(!audited)return c.json({success:false,message:"Tindak lanjut diperbarui, tetapi audit gagal dicatat."},503);
  return c.json({success:true,data});
});
export default routes;
