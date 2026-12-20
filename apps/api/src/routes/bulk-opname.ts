import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";
import { getIdempotencyKey, runIdempotent } from "../lib/idempotency";

const routes = new Hono<{Bindings:Bindings;Variables:Variables}>();
const schema=z.object({
  idempotency_key:z.string().optional(),
  location_id:z.string().uuid(),
  notes:z.string().trim().max(2000).optional().nullable(),
  items:z.array(z.object({product_id:z.string().uuid(),counted_qty:z.number().int().min(0).max(2147483647),expected_qty:z.number().int().min(0).max(2147483647).optional()})).min(1).max(200)
}).superRefine((value,ctx)=>{
  const ids=value.items.map(item=>item.product_id);
  if(new Set(ids).size!==ids.length)ctx.addIssue({code:"custom",message:"Produk duplikat tidak diperbolehkan.",path:["items"]});
});
routes.post("/opname/bulk",async c=>{
  const {user}=c.get("auth");
  if(!["OWNER","WAREHOUSE_ADMIN"].includes(user.role))return c.json({success:false,message:"Akses ditolak."},403);
  const parsed=schema.safeParse(await c.req.json().catch(()=>null));
  if(!parsed.success)return c.json({success:false,message:"Data opname massal tidak valid."},400);
  const admin=createAdminClient(c.env);const key=getIdempotencyKey(c,parsed.data);if(key.error)return c.json({success:false,message:key.error},400);
  const result=await runIdempotent(admin,user,"inventory.opname.bulk",key.key,parsed.data,async()=>{const {data,error}=await admin.rpc("process_bulk_stock_opname",{
    p_tenant_id:user.tenant_id,p_location_id:parsed.data.location_id,p_items:parsed.data.items,
    p_notes:parsed.data.notes??null,p_user_id:user.id
  });if(error){if(/Stok berubah saat opname berlangsung/i.test(error.message??""))return {status:409,body:{success:false,message:"Stok berubah saat opname berlangsung. Muat ulang stok lalu hitung kembali."}};if(/tidak valid|duplikat|bilangan bulat|berhak|ditemukan|dikunci|langganan|ditangguhkan/i.test(error.message??""))return {status:400,body:{success:false,message:error.message}};console.error("Bulk stock opname RPC failed",{code:error.code??"unknown"});return {status:500,body:{success:false,message:"Gagal menyimpan opname massal."}};}return {status:201,body:{success:true,data}};});
  return c.json(result.body,result.status as 200|201|400|409|500);
});
export default routes;
