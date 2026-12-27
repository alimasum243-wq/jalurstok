import { Hono } from "hono";
import type { Bindings, Variables } from "../../types";
import { createAdminClient } from "../../lib/supabase";
import { z } from "zod";
import { PLATFORM_BILLING_RECORDS_LIST_COLUMNS, PLATFORM_BILLING_RECORDS_STATUS_COLUMNS, PLATFORM_BILLING_RECORDS_WRITE_COLUMNS } from "../../lib/query-columns";
import { audit, requireAudit, uuidParam, paginationSchema } from "./shared";

const superRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

const planPatchSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  price_monthly: z.number().finite().min(0).max(1_000_000_000).optional(),
  price_yearly: z.number().finite().min(0).max(10_000_000_000).optional(),
  max_warehouses: z.number().int().min(1).max(10000).optional(),
  max_sales_or_stores: z.number().int().min(1).max(100000).optional(),
  max_staff: z.number().int().min(0).max(10000).optional(),
  max_products: z.number().int().min(1).max(1000000).optional(),
  allow_stock_transfer: z.boolean().optional()
}).strict().refine(v => Object.keys(v).length > 0);
const billingBaseSchema = z.object({
  tenant_id: uuidParam, plan_id: z.string().min(1).max(80), billing_cycle: z.enum(["MONTHLY","YEARLY"]),
  amount: z.number().finite().min(0).max(1_000_000_000_000), status: z.enum(["UNPAID","PAID","VOID"]).default("UNPAID"),
  payment_method: z.enum(["TRANSFER","QRIS","CASH","OTHER"]).optional(), reference_note: z.string().trim().max(500).nullable().optional(),
  period_start: z.string().datetime({ offset: true }).optional(), period_end: z.string().datetime({ offset: true }).optional(),
  paid_at: z.string().datetime({ offset: true }).nullable().optional()
}).strict();
const billingCreateSchema = billingBaseSchema.refine(v => !v.period_start || !v.period_end || Date.parse(v.period_start) <= Date.parse(v.period_end));
const billingPatchSchema = billingBaseSchema.omit({ tenant_id: true }).extend({ plan_id: z.string().min(1).max(80).optional(), extend_subscription: z.boolean().optional() }).partial().strict()
  .refine(v => Object.keys(v).length > 0)
  .refine(v => !v.period_start || !v.period_end || Date.parse(v.period_start) <= Date.parse(v.period_end));

superRoutes.get("/plans", async c => {
  const auditFailure = await requireAudit(c, "VIEW_SUBSCRIPTION_PLANS_REQUESTED");
  if (auditFailure) return auditFailure;
  const { data, error } = await createAdminClient(c.env).from("subscription_plans")
    .select("id,name,price_monthly,price_yearly,max_warehouses,max_sales_or_stores,max_staff,max_products,allow_stock_transfer").order("price_monthly");
  if (error) return c.json({success:false,message:"Gagal memuat paket."},500);
  return c.json({success:true,data:data ?? []});
});
superRoutes.patch("/plans/:id", async c => {
  const id = z.string().min(1).max(80).safeParse(c.req.param("id"));
  const parsed = planPatchSchema.safeParse(await c.req.json().catch(()=>null));
  if (!id.success || !parsed.success) return c.json({success:false,message:"Perubahan paket tidak valid."},400);
  const auditFailure = await requireAudit(c,"UPDATE_SUBSCRIPTION_PLAN_REQUESTED",undefined,{plan_id:id.data,changes:parsed.data});
  if (auditFailure) return auditFailure;
  const {data,error}=await createAdminClient(c.env).from("subscription_plans").update(parsed.data).eq("id",id.data)
    .select("id,name,price_monthly,price_yearly,max_warehouses,max_sales_or_stores,max_staff,max_products,allow_stock_transfer").maybeSingle();
  if(error)return c.json({success:false,message:"Gagal memperbarui paket."},500);
  if(!data)return c.json({success:false,message:"Paket tidak ditemukan."},404);
  if(!(await audit(c,"UPDATE_SUBSCRIPTION_PLAN_SUCCEEDED",undefined,{plan_id:id.data})))return c.json({success:false,message:"Paket berubah tetapi audit gagal."},503);
  return c.json({success:true,data});
});
superRoutes.get("/billing", async c => {
  const parsed=paginationSchema.extend({status:z.enum(["UNPAID","PAID","VOID"]).optional(),tenant_id:uuidParam.optional()}).strict().safeParse({
    limit:c.req.query("limit")??"50",offset:c.req.query("offset")??"0",status:c.req.query("status"),tenant_id:c.req.query("tenant_id")
  });
  if(!parsed.success)return c.json({success:false,message:"Filter tagihan tidak valid."},400);
  const auditFailure=await requireAudit(c,"VIEW_PLATFORM_BILLING_REQUESTED",parsed.data.tenant_id,{status:parsed.data.status??null,limit:parsed.data.limit,offset:parsed.data.offset});
  if(auditFailure)return auditFailure;
  const admin=createAdminClient(c.env);
  let query=admin.from("platform_billing_records").select(PLATFORM_BILLING_RECORDS_LIST_COLUMNS,{count:"exact"}).order("created_at",{ascending:false}).range(parsed.data.offset,parsed.data.offset+parsed.data.limit-1);
  if(parsed.data.status)query=query.eq("status",parsed.data.status);
  if(parsed.data.tenant_id)query=query.eq("tenant_id",parsed.data.tenant_id);
  const [{data,error,count},{data:summaryData,error:summaryError}]=await Promise.all([
    query,
    admin.rpc("platform_billing_summary_v1")
  ]);
  if(error||summaryError||!summaryData)return c.json({success:false,message:"Gagal memuat tagihan."},500);
  const billingSummary=summaryData as {total_paid?:number|string;total_unpaid?:number|string};
  return c.json({success:true,data:{rows:data??[],total:count??0,limit:parsed.data.limit,offset:parsed.data.offset,summary:{
    total_paid:Number(billingSummary.total_paid??0),total_unpaid:Number(billingSummary.total_unpaid??0)
  }}});
});
superRoutes.post("/billing", async c => {
  const parsed=billingCreateSchema.safeParse(await c.req.json().catch(()=>null));
  if(!parsed.success)return c.json({success:false,message:"Data tagihan tidak valid."},400);
  const auditFailure=await requireAudit(c,"CREATE_PLATFORM_BILLING_REQUESTED",parsed.data.tenant_id,{billing_cycle:parsed.data.billing_cycle,amount:parsed.data.amount,status:parsed.data.status});
  if(auditFailure)return auditFailure;
  const admin=createAdminClient(c.env);
  const {data:tenant,error:tenantError}=await admin.from("tenants").select("id").eq("id",parsed.data.tenant_id).maybeSingle();
  if(tenantError)return c.json({success:false,message:"Gagal memeriksa usaha."},500);
  if(!tenant)return c.json({success:false,message:"Usaha tidak ditemukan."},404);
  const {data:plan,error:planError}=await admin.from("subscription_plans").select("id").eq("id",parsed.data.plan_id).maybeSingle();
  if(planError)return c.json({success:false,message:"Gagal memeriksa paket."},500);
  if(!plan)return c.json({success:false,message:"Paket tidak ditemukan."},404);
  const adminUser=c.get("platformAdmin");
  const values={...parsed.data,created_by:adminUser.id,paid_at:parsed.data.paid_at??(parsed.data.status==="PAID"?new Date().toISOString():null)};
  const {data,error}=await admin.from("platform_billing_records").insert(values).select(PLATFORM_BILLING_RECORDS_WRITE_COLUMNS).single();
  if(error)return c.json({success:false,message:"Gagal membuat tagihan."},500);
  if(!(await audit(c,"CREATE_PLATFORM_BILLING_SUCCEEDED",data.tenant_id,{billing_id:data.id})))return c.json({success:false,message:"Tagihan dibuat tetapi audit gagal."},503);
  return c.json({success:true,data},201);
});
superRoutes.patch("/billing/:id", async c => {
  const id=uuidParam.safeParse(c.req.param("id")), parsed=billingPatchSchema.safeParse(await c.req.json().catch(()=>null));
  if(!id.success||!parsed.success)return c.json({success:false,message:"Perubahan tagihan tidak valid."},400);
  const admin=createAdminClient(c.env);
  const {data:current,error:currentError}=await admin.from("platform_billing_records")
    .select(PLATFORM_BILLING_RECORDS_STATUS_COLUMNS).eq("id",id.data).maybeSingle();
  if(currentError)return c.json({success:false,message:"Gagal memeriksa tagihan."},500);
  if(!current)return c.json({success:false,message:"Tagihan tidak ditemukan."},404);
  const auditFailure=await requireAudit(c,"UPDATE_PLATFORM_BILLING_REQUESTED",current.tenant_id,{billing_id:id.data,changes:parsed.data});
  if(auditFailure)return auditFailure;
  const {extend_subscription,...patch}=parsed.data;
  if(patch.plan_id!==undefined){
    const {data:plan,error:planError}=await admin.from("subscription_plans").select("id").eq("id",patch.plan_id).maybeSingle();
    if(planError)return c.json({success:false,message:"Gagal memeriksa paket."},500);
    if(!plan)return c.json({success:false,message:"Paket tidak ditemukan."},404);
  }
  if(current.status==="VOID"&&patch.status==="PAID"){return c.json({success:false,message:"Tagihan berstatus VOID tidak dapat ditandai lunas."},409);}
  if(extend_subscription===true&&patch.status==="PAID"){
    const {data:result,error}=await admin.rpc("mark_platform_billing_paid_v1",{
      p_billing_id:id.data,p_patch:patch,p_extend_subscription:true
    });
    if(error?.message?.includes("BILLING_VOIDED")){
      return c.json({success:false,message:"Tagihan berstatus VOID tidak dapat ditandai lunas."},409);
    }
    if(error||!result){
      console.error("Atomic platform billing payment failed",{code:error?.code??"unknown"});
      return c.json({success:false,message:"Gagal memperbarui tagihan dan langganan secara atomik."},500);
    }
    const summary=result as {billing:Record<string,unknown>;previous_status:string;previous_plan_id:string|null;next_plan_id:string;extended:boolean;period_end:string|null;days:number};
    if(!(await audit(c,"UPDATE_PLATFORM_BILLING_SUCCEEDED",current.tenant_id,{
      billing_id:id.data,previous_status:summary.previous_status,
      subscription_extension:summary.extended?{period_end:summary.period_end,days:summary.days}:null,
      plan_change:{from:summary.previous_plan_id,to:summary.next_plan_id}
    })))return c.json({success:false,message:"Tagihan dan langganan berubah, tetapi pencatatan hasil audit gagal."},503);
    return c.json({success:true,data:summary.billing,subscription_extension:summary.extended?{period_end:summary.period_end,days:summary.days}:null});
  }
  const update={...patch,updated_at:new Date().toISOString()};
  if(update.status==="PAID"&&!update.paid_at)Object.assign(update,{paid_at:new Date().toISOString()});
  const {data,error}=await admin.from("platform_billing_records").update(update).eq("id",id.data)
    .select(PLATFORM_BILLING_RECORDS_WRITE_COLUMNS).maybeSingle();
  if(error)return c.json({success:false,message:"Gagal memperbarui tagihan."},500);
  if(!data)return c.json({success:false,message:"Tagihan tidak ditemukan."},404);
  if(!(await audit(c,"UPDATE_PLATFORM_BILLING_SUCCEEDED",data.tenant_id,{billing_id:data.id,previous_status:current.status,next_status:data.status,plan_change:patch.plan_id?{from:current.plan_id,to:data.plan_id}:null})))
    return c.json({success:false,message:"Tagihan berubah tetapi audit gagal."},503);
  return c.json({success:true,data,subscription_extension:null});
});

export default superRoutes;