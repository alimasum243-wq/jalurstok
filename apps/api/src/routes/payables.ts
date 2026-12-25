import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import { getIdempotencyKey, runIdempotent } from "../lib/idempotency";
import { writeTenantAuditLog } from "../lib/tenant-audit";
import { fetchAllPages } from "../lib/fetch-all-pages";
import type { Bindings, Variables } from "../types";

const routes=new Hono<{Bindings:Bindings;Variables:Variables}>();
const FEATURE_MESSAGE="Fitur Buku Utang Supplier tersedia di paket Bisnis & Sales Kanvas atau Grosir.";
const uuid=z.string().uuid();
const payableSchema=z.object({supplier_id:uuid,purchase_id:uuid.nullable().optional(),reference_label:z.string().trim().min(1).max(120),total_amount:z.number().finite().positive().max(999999999999.99),due_date:z.string().date().nullable().optional(),notes:z.string().trim().max(500).nullable().optional()});
const paymentSchema=z.object({amount:z.number().finite().positive().max(999999999999.99),payment_method:z.enum(["CASH","TRANSFER","QRIS"]),paid_at:z.string().datetime().optional(),notes:z.string().trim().max(500).nullable().optional()});
function guard(c:any){const auth=c.get("auth");if(auth.user.role!=="OWNER")return c.json({success:false,message:"Hanya Pemilik yang dapat mengakses Buku Utang Supplier."},403);if(!["SALES_PRO","WHOLESALE"].includes(auth.subscription.plan_id)||auth.subscription.plan?.allow_stock_transfer!==true)return c.json({success:false,message:FEATURE_MESSAGE},403);return null;}
function todayWib(){return new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Jakarta"}).format(new Date());}
function safeSearch(value:string){return value.replace(/[^\p{L}\p{N}\s+@#/-]/gu," ").trim().slice(0,80);}
function pageNumber(value:string|undefined,fallback:number,maximum:number){const parsed=Number(value);return Number.isInteger(parsed)&&parsed>=0?Math.min(parsed,maximum):fallback;}
routes.use("*",async(c,next)=>{const denied=guard(c);if(denied)return denied;await next();});
routes.get("/suppliers",async c=>{
 const {user}=c.get("auth");const admin=createAdminClient(c.env);
 const [{data:suppliers,error},debtsResult]=await Promise.all([
  admin.from("suppliers").select("id,name,phone,is_active").eq("tenant_id",user.tenant_id).eq("is_active",true).order("name").limit(500),
  fetchAllPages<any>(() => admin.from("supplier_payables").select("supplier_id,total_amount,paid_amount").eq("tenant_id",user.tenant_id).in("status",["UNPAID","PARTIAL"]).order("id",{ascending:true}))
 ]);
 if(error||debtsResult.error)return c.json({success:false,message:"Gagal memuat pemasok."},500);
 const totals=new Map<string,number>();for(const row of debtsResult.data)totals.set(row.supplier_id,(totals.get(row.supplier_id)??0)+Number(row.total_amount)-Number(row.paid_amount));
 return c.json({success:true,data:(suppliers??[]).map(row=>({...row,outstanding_amount:totals.get(row.id)??0}))});
});
routes.get("/",async c=>{
 const {user}=c.get("auth"),admin=createAdminClient(c.env),today=todayWib();
 const status=c.req.query("status"),supplierId=c.req.query("supplier_id"),overdue=c.req.query("overdue")==="true";
 const search=safeSearch(c.req.query("q")??""),limit=pageNumber(c.req.query("limit"),50,100)||50,offset=pageNumber(c.req.query("offset"),0,1_000_000);
 let query=admin.from("supplier_payables").select("id,supplier_id,purchase_id,reference_label,total_amount,paid_amount,due_date,status,notes,created_at,updated_at,supplier:suppliers(id,name,phone)").eq("tenant_id",user.tenant_id).order("created_at",{ascending:false}).range(offset,offset+limit);
 if(status&&["UNPAID","PARTIAL","PAID","VOID"].includes(status))query=query.eq("status",status);
 if(supplierId){const valid=uuid.safeParse(supplierId);if(!valid.success)return c.json({success:false,message:"Filter pemasok tidak valid."},400);query=query.eq("supplier_id",valid.data);}
 if(overdue)query=query.in("status",["UNPAID","PARTIAL"]).lt("due_date",today);
 if(search){const {data:matched,error:matchError}=await admin.from("suppliers").select("id").eq("tenant_id",user.tenant_id).or("name.ilike.%"+search+"%,phone.ilike.%"+search+"%").limit(100);if(matchError)return c.json({success:false,message:"Gagal mencari pemasok."},500);const ids=(matched??[]).map(row=>row.id);const clauses=["reference_label.ilike.%"+search+"%"];if(ids.length)clauses.push("supplier_id.in.("+ids.join(",")+")");query=query.or(clauses.join(","));}
 const summaryOnly=c.req.query("summary_only")==="true";
 const [{data,error},{data:summary,error:summaryError}]=await Promise.all([summaryOnly?Promise.resolve({data:[],error:null}):query,admin.rpc("supplier_payables_summary_v1",{p_tenant_id:user.tenant_id,p_today:today})]);
 if(error||summaryError)return c.json({success:false,message:"Gagal memuat buku utang."},500);
 const rows=data??[];return c.json({success:true,data:rows.slice(0,limit),summary,pagination:{limit,offset,has_more:rows.length>limit}});
});
routes.post("/",async c=>{
 const {user}=c.get("auth"),admin=createAdminClient(c.env),parsed=payableSchema.safeParse(await c.req.json().catch(()=>null));
 if(!parsed.success)return c.json({success:false,message:"Data utang supplier tidak valid."},400);
 const {data:supplier,error:supplierError}=await admin.from("suppliers").select("id").eq("tenant_id",user.tenant_id).eq("id",parsed.data.supplier_id).maybeSingle();
 if(supplierError)return c.json({success:false,message:"Gagal memeriksa pemasok."},500);if(!supplier)return c.json({success:false,message:"Pemasok tidak ditemukan."},404);
 if(parsed.data.purchase_id){const {data:purchase,error}=await admin.from("stock_purchases").select("id").eq("tenant_id",user.tenant_id).eq("id",parsed.data.purchase_id).maybeSingle();if(error)return c.json({success:false,message:"Gagal memeriksa pembelian."},500);if(!purchase)return c.json({success:false,message:"Pembelian tidak ditemukan."},404);}
 const {data,error}=await admin.from("supplier_payables").insert({tenant_id:user.tenant_id,supplier_id:parsed.data.supplier_id,purchase_id:parsed.data.purchase_id??null,reference_label:parsed.data.reference_label,total_amount:parsed.data.total_amount,due_date:parsed.data.due_date??null,notes:parsed.data.notes??null,created_by:user.id}).select("id,supplier_id,purchase_id,reference_label,total_amount,paid_amount,due_date,status,notes,created_by,created_at,updated_at").single();
 if(error||!data)return c.json({success:false,message:"Gagal mencatat utang supplier."},500);
 if(!(await writeTenantAuditLog(c.env,{tenantId:user.tenant_id,actorUserId:user.id,action:"PAYABLE_CREATED",entityType:"supplier_payable",entityId:data.id,summary:"Utang supplier dicatat: "+data.reference_label,metadata:{supplier_id:data.supplier_id,total_amount:data.total_amount}})))return c.json({success:false,message:"Utang tersimpan, tetapi audit gagal dicatat."},503);
 return c.json({success:true,data},201);
});
routes.post("/:id/payments",async c=>{
 const {user}=c.get("auth"),id=uuid.safeParse(c.req.param("id")),parsed=paymentSchema.safeParse(await c.req.json().catch(()=>null));
 if(!id.success||!parsed.success)return c.json({success:false,message:"Data pembayaran utang tidak valid."},400);
 const key=getIdempotencyKey(c,parsed.data);if(key.error)return c.json({success:false,message:key.error},400);if(!key.key)return c.json({success:false,message:"Header Idempotency-Key wajib diisi."},400);
 const admin=createAdminClient(c.env),payload={payable_id:id.data,...parsed.data};
 const result=await runIdempotent(admin,user,"payables.payment",key.key,payload,async()=>{
  const {data,error}=await admin.rpc("record_supplier_payable_payment_v1",{p_tenant_id:user.tenant_id,p_payable_id:id.data,p_amount:parsed.data.amount,p_payment_method:parsed.data.payment_method,p_paid_at:parsed.data.paid_at??null,p_notes:parsed.data.notes??null,p_user_id:user.id});
  if(error){const msg=error.message??"";if(msg.includes("PAYABLE_OVERPAYMENT"))return {status:400,body:{success:false,code:"PAYABLE_OVERPAYMENT",message:"Pembayaran melebihi sisa utang."}};if(msg.includes("PAYABLE_NOT_FOUND"))return {status:404,body:{success:false,message:"Utang tidak ditemukan."}};if(msg.includes("PAYABLE_NOT_PAYABLE"))return {status:409,body:{success:false,message:"Utang sudah lunas atau dibatalkan."}};return {status:400,body:{success:false,message:"Pembayaran utang gagal dicatat."}};}
  const audited=await writeTenantAuditLog(c.env,{tenantId:user.tenant_id,actorUserId:user.id,action:"PAYABLE_PAYMENT_RECORDED",entityType:"supplier_payable",entityId:id.data,summary:"Pembayaran utang supplier dicatat.",metadata:{amount:parsed.data.amount,payment_method:parsed.data.payment_method}});
  if(!audited)console.error("Payable payment audit failed after successful RPC",{payable_id:id.data});
  return {status:201,body:{success:true,data}};
 });
 return c.json(result.body,result.status as 200|201|400|404|409|500|503);
});
routes.get("/:id/payments",async c=>{
 const {user}=c.get("auth"),id=uuid.safeParse(c.req.param("id"));if(!id.success)return c.json({success:false,message:"ID utang tidak valid."},400);
 const admin=createAdminClient(c.env),{data:payable,error:checkError}=await admin.from("supplier_payables").select("id").eq("tenant_id",user.tenant_id).eq("id",id.data).maybeSingle();
 if(checkError)return c.json({success:false,message:"Gagal memeriksa utang."},500);if(!payable)return c.json({success:false,message:"Utang tidak ditemukan."},404);
 const {data,error}=await admin.from("supplier_payable_payments").select("id,amount,payment_method,paid_at,notes,created_at").eq("tenant_id",user.tenant_id).eq("payable_id",id.data).order("paid_at",{ascending:false}).limit(200);
 if(error)return c.json({success:false,message:"Gagal memuat histori pelunasan."},500);return c.json({success:true,data:data??[]});
});
routes.post("/:id/void",async c=>{
 const {user}=c.get("auth"),id=uuid.safeParse(c.req.param("id"));if(!id.success)return c.json({success:false,message:"ID utang tidak valid."},400);
 const admin=createAdminClient(c.env),{data,error}=await admin.from("supplier_payables").update({status:"VOID",updated_at:new Date().toISOString()}).eq("tenant_id",user.tenant_id).eq("id",id.data).eq("status","UNPAID").eq("paid_amount",0).select("id,reference_label,status,paid_amount").maybeSingle();
 if(error)return c.json({success:false,message:"Gagal membatalkan utang."},500);if(!data)return c.json({success:false,message:"Hanya utang belum dibayar yang dapat dibatalkan."},409);
 if(!(await writeTenantAuditLog(c.env,{tenantId:user.tenant_id,actorUserId:user.id,action:"PAYABLE_VOIDED",entityType:"supplier_payable",entityId:data.id,summary:"Utang supplier dibatalkan: "+data.reference_label})))console.error("Payable void audit failed",{payable_id:data.id});
 return c.json({success:true,data});
});
export default routes;
