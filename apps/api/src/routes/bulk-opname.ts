import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";

const routes = new Hono<{Bindings:Bindings;Variables:Variables}>();
const schema=z.object({
  location_id:z.string().uuid(),
  notes:z.string().trim().max(2000).optional().nullable(),
  items:z.array(z.object({product_id:z.string().uuid(),counted_qty:z.number().int().min(0).max(2147483647)})).min(1).max(200)
}).superRefine((value,ctx)=>{
  const ids=value.items.map(item=>item.product_id);
  if(new Set(ids).size!==ids.length)ctx.addIssue({code:"custom",message:"Produk duplikat tidak diperbolehkan.",path:["items"]});
});
routes.post("/opname/bulk",async c=>{
  const {user}=c.get("auth");
  if(!["OWNER","WAREHOUSE_ADMIN"].includes(user.role))return c.json({success:false,message:"Akses ditolak."},403);
  const parsed=schema.safeParse(await c.req.json().catch(()=>null));
  if(!parsed.success)return c.json({success:false,message:"Data opname massal tidak valid."},400);
  const {data,error}=await createAdminClient(c.env).rpc("process_bulk_stock_opname",{
    p_tenant_id:user.tenant_id,p_location_id:parsed.data.location_id,p_items:parsed.data.items,
    p_notes:parsed.data.notes??null,p_user_id:user.id
  });
  if(error){
    if(/tidak valid|duplikat|bilangan bulat|berhak|ditemukan|dikunci|langganan|ditangguhkan/i.test(error.message??""))
      return c.json({success:false,message:error.message},400);
    console.error("Bulk stock opname RPC failed",{code:error.code??"unknown"});
    return c.json({success:false,message:"Gagal menyimpan opname massal."},500);
  }
  return c.json({success:true,data},201);
});
export default routes;
