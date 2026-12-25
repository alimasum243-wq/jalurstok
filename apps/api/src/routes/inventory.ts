import { Hono } from "hono";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";
import { queryInBatches } from "../lib/query-in-batches.mjs";
import { fetchAllPages } from "../lib/fetch-all-pages";
import { z } from "zod";
import bulkOpnameRoutes from "./bulk-opname";
import { getIdempotencyKey, runIdempotent } from "../lib/idempotency";
import { calculateReplenishmentSuggestion } from "../lib/replenishment.mjs";

const inventoryRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const inboundSchema = z.object({ idempotency_key:z.string().optional(), location_id:z.string().uuid(), product_id:z.string().uuid(), qty_input:z.number().int().min(1).max(1_000_000), use_purchase_unit:z.boolean().default(false), unit_cost:z.number().finite().positive().max(999_999_999_999.99).refine(value=>Number(value.toFixed(2))===value,"Maksimal 2 angka desimal.").optional().nullable(), notes:z.string().trim().max(200).optional(), supplier_name:z.string().trim().min(2).max(100).optional(), supplier_invoice:z.string().trim().max(60).optional() });
const transferSchema = z.object({ idempotency_key:z.string().optional(), from_location_id:z.string().uuid(), to_location_id:z.string().uuid(), notes:z.string().trim().max(200).optional(), items:z.array(z.object({product_id:z.string().uuid(),qty:z.number().int().min(1).max(1_000_000)})).min(1).max(200) });
const opnameSchema = z.object({idempotency_key:z.string().optional(),location_id:z.string().uuid(),product_id:z.string().uuid(),counted_qty:z.number().int().min(0).max(2_147_483_647),notes:z.string().trim().max(500).optional()});
const returnSchema = z.object({idempotency_key:z.string().optional(),sales_location_id:z.string().uuid(),warehouse_location_id:z.string().uuid(),notes:z.string().trim().max(500).optional(),items:z.array(z.object({product_id:z.string().uuid(),qty_returned:z.number().int().min(0).max(1_000_000),qty_damaged:z.number().int().min(0).max(1_000_000)}).refine(x=>x.qty_returned+x.qty_damaged>0)).min(1).max(200)});
function inventoryBusinessError(message: string, fallback: string): string {
  const rules: Array<[RegExp, string]> = [
    [/^Lokasi penerima tidak ditemukan/, "Lokasi penerima tidak ditemukan."],
    [/^Lokasi penerima sedang dikunci/, "Lokasi penerima sedang dikunci."],
    [/^Produk .*tidak ditemukan|^Produk pembelian tidak ditemukan|^Produk ini tidak memiliki satuan/, "Produk tidak tersedia atau data satuannya belum lengkap."],
    [/^Pengguna tidak berhak/, "Akun Anda tidak memiliki izin untuk operasi ini."],
    [/^Usaha tidak ditemukan|^Langganan/, "Status usaha atau langganan tidak memenuhi syarat."],
    [/^Saldo stok melebihi batas|^Saldo stok melebihi/, "Saldo stok melebihi batas penyimpanan."],
    [/^Jumlah hasil konversi|^Jumlah stok/, "Jumlah stok melebihi batas yang diizinkan."],
    [/^HPP baru sama|^HPP stok masuk tidak valid|^Harga beli/, "Nilai HPP atau harga beli tidak valid."],
    [/^Data .*tidak valid|^Detail barang .*tidak valid/, "Data transaksi persediaan tidak valid."],
    [/^Stok tidak mencukupi|^Stok produk/, "Stok tidak mencukupi untuk operasi ini."]
  ];
  return rules.find(([pattern]) => pattern.test(message))?.[1] ?? fallback;
}

const allowed = (role:string) => ["OWNER","WAREHOUSE_ADMIN"].includes(role);

inventoryRoutes.post("/inbound",async c=>{
 const {user}=c.get("auth");if(!allowed(user.role))return c.json({success:false,message:"Akses ditolak."},403);
 const p=inboundSchema.safeParse(await c.req.json().catch(()=>null));if(!p.success)return c.json({success:false,message:"Data stok masuk tidak valid."},400);
 const admin=createAdminClient(c.env);const key=getIdempotencyKey(c,p.data);if(key.error)return c.json({success:false,message:key.error},400);
 const result=await runIdempotent(admin,user,"inventory.inbound",key.key,p.data,async()=>{const {data,error}=await admin.rpc("process_stock_inbound",{p_tenant_id:user.tenant_id,p_location_id:p.data.location_id,p_product_id:p.data.product_id,p_qty_input:p.data.qty_input,p_use_purchase_unit:p.data.use_purchase_unit,p_notes:[p.data.supplier_name?`Supplier: ${p.data.supplier_name}`:null,p.data.supplier_invoice?`Faktur: ${p.data.supplier_invoice}`:null,p.data.notes].filter(Boolean).join(" | ").slice(0,200)||null,p_user_id:user.id,p_unit_cost:p.data.unit_cost??null});if(error)return {status:400,body:{success:false,message:inventoryBusinessError(error.message,"Gagal memproses stok masuk.")}};return {status:201,body:{success:true,data}};});
 return c.json(result.body,result.status as 200|201|400|409|500);
});
inventoryRoutes.post("/transfer",async c=>{
 const {user,subscription}=c.get("auth");if(!allowed(user.role))return c.json({success:false,message:"Akses ditolak."},403);
 if(subscription.plan?.allow_stock_transfer!==true)return c.json({success:false,message:"Paket langganan belum mendukung transfer stok."},403);
 const p=transferSchema.safeParse(await c.req.json().catch(()=>null));if(!p.success)return c.json({success:false,message:"Data transfer tidak valid."},400);
 const admin=createAdminClient(c.env);const key=getIdempotencyKey(c,p.data);if(key.error)return c.json({success:false,message:key.error},400);
 const result=await runIdempotent(admin,user,"inventory.transfer",key.key,p.data,async()=>{const {data,error}=await admin.rpc("process_stock_transfer",{p_tenant_id:user.tenant_id,p_from_location_id:p.data.from_location_id,p_to_location_id:p.data.to_location_id,p_notes:p.data.notes??null,p_items:p.data.items,p_user_id:user.id});if(error)return {status:400,body:{success:false,message:inventoryBusinessError(error.message,"Gagal memproses transfer stok.")}};return {status:201,body:{success:true,data}};});
 return c.json(result.body,result.status as 200|201|400|409|500);
});

inventoryRoutes.get("/integrity-audit", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Akses ditolak." }, 403);
  const { data, error } = await createAdminClient(c.env).rpc("inventory_integrity_audit_v1", { p_tenant_id: user.tenant_id });
  if (error || !data) return c.json({ success: false, message: "Gagal menjalankan audit integritas persediaan." }, 500);
  return c.json({ success: true, data });
});

inventoryRoutes.get("/forecast", async (c) => {
  const { user } = c.get("auth");
  if (!["OWNER", "WAREHOUSE_ADMIN"].includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const rawDays = c.req.query("days") ?? "30";
  if (!["7", "30", "90"].includes(rawDays)) return c.json({ success: false, message: "Periode harus 7, 30, atau 90 hari." }, 400);
  const { data, error } = await createAdminClient(c.env).rpc("owner_insights_forecast_v1", {
    p_tenant_id: user.tenant_id,
    p_days: Number(rawDays)
  });
  if (error || !data || typeof data !== "object") {
    console.error("Inventory forecast RPC failed", { code: error?.code ?? "empty_result" });
    return c.json({ success: false, message: "Gagal memuat forecast stok." }, 500);
  }
  const result = data as { days?: number; forecast?: unknown[] };
  return c.json({ success: true, data: { days: result.days ?? Number(rawDays), items: result.forecast ?? [] } });
});

inventoryRoutes.get("/valuation",async c=>{
 const {user,subscription}=c.get("auth");if(!allowed(user.role))return c.json({success:false,message:"Akses ditolak."},403);
 const {data,error}=await createAdminClient(c.env).rpc("inventory_valuation_summary_v1",{p_tenant_id:user.tenant_id});
 if(error||!data||typeof data!=="object")return c.json({success:false,message:"Gagal memuat valuasi persediaan."},500);
 const valuation=data as {total_value?:number;sales_value?:number;non_sales_value?:number;locations?:Array<{location_id:string;location_name:string;location_type:string;quantity:number;inventory_value:number}>};
 if(subscription.plan?.allow_stock_transfer!==true){
  valuation.locations=(valuation.locations??[]).filter(location=>location.location_type!=="SALES_AGENT");
  valuation.sales_value=0;
  valuation.total_value=Number(valuation.non_sales_value??0);
 }
 return c.json({success:true,data:valuation});
});
inventoryRoutes.patch("/shelf", async c => {
  const { user } = c.get("auth");
  if (!["OWNER", "WAREHOUSE_ADMIN"].includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const parsed = z.object({
    product_id: z.string().uuid(),
    location_id: z.string().uuid(),
    shelf_code: z.preprocess(value => typeof value === "string" && value.trim() === "" ? null : value,
      z.string().trim().max(60).nullable())
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data lokasi rak tidak valid (maksimal 60 karakter)." }, 400);
  const admin = createAdminClient(c.env);
  const { data, error } = await admin.from("location_stocks")
    .update({ shelf_code: parsed.data.shelf_code })
    .eq("tenant_id", user.tenant_id)
    .eq("product_id", parsed.data.product_id)
    .eq("location_id", parsed.data.location_id)
    .select("product_id,location_id,quantity,shelf_code")
    .maybeSingle();
  if (error) return c.json({ success: false, message: "Gagal memperbarui lokasi rak." }, 500);
  if (!data) return c.json({ success: false, message: "Stok produk pada lokasi tersebut tidak ditemukan." }, 404);
  return c.json({ success: true, data });
});
inventoryRoutes.get("/balances",async c=>{
 const {user}=c.get("auth");if(!allowed(user.role))return c.json({success:false,message:"Akses ditolak."},403);
 const admin=createAdminClient(c.env);const page=await fetchAllPages<any>(() => admin.from("location_stocks").select("product_id,location_id,quantity,shelf_code").eq("tenant_id",user.tenant_id).order("id",{ascending:true}));
 if(page.error)return c.json({success:false,message:"Gagal memuat ringkasan stok."},500);
 const rows=page.data;const pids=[...new Set(rows.map(x=>x.product_id))];const lids=[...new Set(rows.map(x=>x.location_id))];
 const [products,locations]=await Promise.all([queryInBatches(pids,batch=>admin.from("products").select("id,name,sku,cost_price").eq("tenant_id",user.tenant_id).in("id",batch)),queryInBatches(lids,batch=>admin.from("locations").select("id,name,type").eq("tenant_id",user.tenant_id).in("id",batch))]);
 if(products.error||locations.error)return c.json({success:false,message:"Gagal melengkapi ringkasan stok."},500);
 const pm=new Map((products.data??[]).map(x=>[x.id,x]));const lm=new Map((locations.data??[]).map(x=>[x.id,x]));
 return c.json({success:true,data:rows.map(x=>({...x,product:pm.get(x.product_id)??null,location:lm.get(x.location_id)??null})).filter(x=>x.product&&x.location)});
});
inventoryRoutes.get("/replenishment",async c=>{
 const {user,subscription}=c.get("auth");
 if(!allowed(user.role))return c.json({success:false,message:"Akses ditolak."},403);
 const admin=createAdminClient(c.env);
 const [products,stocks,locations,purchases]=await Promise.all([
  fetchAllPages<any>(() => admin.from("products").select("id,name,sku,base_unit,min_stock,reorder_qty,order_multiple").eq("tenant_id",user.tenant_id).eq("is_active",true).gt("min_stock",0).order("id",{ascending:true})),
  fetchAllPages<any>(() => admin.from("location_stocks").select("product_id,location_id,quantity").eq("tenant_id",user.tenant_id).order("id",{ascending:true})),
  admin.from("locations").select("id,name,type").eq("tenant_id",user.tenant_id).order("id",{ascending:true}).limit(500),
  fetchAllPages<any>(() => admin.from("stock_purchases").select("id,location_id,stock_purchase_items(product_id,qty_base,qty_received_base)").eq("tenant_id",user.tenant_id).in("status",["DRAFT","ORDERED","PARTIAL"]).order("id",{ascending:true}))
 ]);
 if(products.error||stocks.error||purchases.error||locations.error)return c.json({success:false,message:"Gagal memuat daftar kebutuhan restock."},500);
 const salesEnabled=subscription.plan?.allow_stock_transfer===true;
 const visibleLocations=(locations.data??[]).filter(location=>salesEnabled||location.type!=="SALES_AGENT");
 const visibleIds=new Set(visibleLocations.map(location=>location.id));
 const locationMap=new Map(visibleLocations.map(location=>[location.id,location]));
 const stockRows=stocks.data;
 const incomingByProduct=new Map<string,number>();
 for(const purchase of purchases.data){
  if(!visibleIds.has(purchase.location_id))continue;
  for(const item of purchase.stock_purchase_items??[]){
   const outstanding=Math.max(0,Number(item.qty_base??0)-Number(item.qty_received_base??0));
   if(outstanding>0)incomingByProduct.set(item.product_id,(incomingByProduct.get(item.product_id)??0)+outstanding);
  }
 }
 const data=products.data.map(product=>{
  const rows=stockRows.filter(row=>row.product_id===product.id&&visibleIds.has(row.location_id));
  const totalStock=rows.reduce((sum,row)=>sum+Number(row.quantity??0),0);
  const incomingQty=incomingByProduct.get(product.id)??0;
  const {stockPosition,suggestedQty}=calculateReplenishmentSuggestion({
   minStock:Number(product.min_stock),
   reorderQty:product.reorder_qty==null?null:Number(product.reorder_qty),
   totalStock,
   incomingQty,
   orderMultiple:product.order_multiple==null?null:Number(product.order_multiple)
  });
  return {...product,total_stock:totalStock,incoming_qty:incomingQty,stock_position:stockPosition,suggested_qty:suggestedQty,locations:rows.map(row=>({...row,location:locationMap.get(row.location_id)}))};
 }).filter(product=>product.stock_position<=product.min_stock);
 return c.json({success:true,data});
});
inventoryRoutes.get("/stock-at-date", async c => {
  const { user, subscription } = c.get("auth");
  if (!allowed(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);

  const rawDate = c.req.query("date");
  const rawLocationId = c.req.query("location_id");
  if (!rawDate || !z.string().date().safeParse(rawDate).success) {
    return c.json({ success: false, message: "Tanggal tidak valid. Gunakan format YYYY-MM-DD, contoh 2026-12-24 untuk 24 Desember 2026." }, 400);
  }
  if (rawLocationId && !z.string().uuid().safeParse(rawLocationId).success) {
    return c.json({ success: false, message: "Filter lokasi tidak valid." }, 400);
  }

  const assignedLocationId = user.role === "WAREHOUSE_ADMIN" ? user.assigned_location_id ?? null : null;
  if (assignedLocationId && rawLocationId && rawLocationId !== assignedLocationId) {
    return c.json({ success: false, message: "Akses lokasi ditolak." }, 403);
  }
  const locationId = assignedLocationId ?? rawLocationId ?? null;
  const asOfDate = new Date(`${rawDate}T00:00:00+07:00`);
  const asOfDateLabel = new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Jakarta"
  }).format(asOfDate);
  const meta = {
    as_of_date: rawDate,
    as_of_date_label: asOfDateLabel,
    timezone: "Asia/Jakarta",
    valuation_basis: "current_avco_estimate"
  };

  if (user.role === "WAREHOUSE_ADMIN" && !assignedLocationId) {
    return c.json({ success: true, data: [], meta });
  }

  const admin = createAdminClient(c.env);
  const { data, error } = await admin.rpc("stock_at_date_v1", {
    p_tenant_id: user.tenant_id,
    p_as_of_date: rawDate,
    p_location_id: locationId
  });
  if (error || !Array.isArray(data)) {
    console.error("Inventory stock-at-date RPC failed", { code: error?.code ?? "empty_result" });
    return c.json({ success: false, message: "Gagal memuat posisi stok historis." }, 500);
  }

  const salesLocationsEnabled = subscription.plan?.allow_stock_transfer === true;
  const visibleData = data.filter((row: { location_id: string; location_type: string }) =>
    (salesLocationsEnabled || row.location_type !== "SALES_AGENT") &&
    (!assignedLocationId || row.location_id === assignedLocationId)
  );
  return c.json({
    success: true,
    data: visibleData,
    meta
  });
});

inventoryRoutes.post("/opname",async c=>{
 const {user}=c.get("auth");if(!allowed(user.role))return c.json({success:false,message:"Akses ditolak."},403);
 const p=opnameSchema.safeParse(await c.req.json().catch(()=>null));if(!p.success)return c.json({success:false,message:"Data stock opname tidak valid."},400);
 const admin=createAdminClient(c.env);const key=getIdempotencyKey(c,p.data);if(key.error)return c.json({success:false,message:key.error},400);
 const result=await runIdempotent(admin,user,"inventory.opname",key.key,p.data,async()=>{const {data,error}=await admin.rpc("process_stock_opname",{p_tenant_id:user.tenant_id,p_location_id:p.data.location_id,p_product_id:p.data.product_id,p_counted_qty:p.data.counted_qty,p_notes:p.data.notes??null,p_user_id:user.id});if(error)return {status:400,body:{success:false,message:inventoryBusinessError(error.message,"Gagal menyimpan hasil stock opname.")}};return {status:201,body:{success:true,data}};});
 return c.json(result.body,result.status as 200|201|400|409|500);
});
inventoryRoutes.post("/sales-return",async c=>{
 const {user,subscription}=c.get("auth");if(!allowed(user.role))return c.json({success:false,message:"Akses ditolak."},403);
 if(subscription.plan?.allow_stock_transfer!==true)return c.json({success:false,message:"Paket langganan belum mengaktifkan modul Sales."},403);
 const p=returnSchema.safeParse(await c.req.json().catch(()=>null));if(!p.success)return c.json({success:false,message:"Data setoran sisa Sales tidak valid."},400);
 const admin=createAdminClient(c.env);const key=getIdempotencyKey(c,p.data);if(key.error)return c.json({success:false,message:key.error},400);
 const result=await runIdempotent(admin,user,"inventory.sales-return",key.key,p.data,async()=>{const {data,error}=await admin.rpc("process_sales_stock_return",{p_tenant_id:user.tenant_id,p_sales_location_id:p.data.sales_location_id,p_warehouse_location_id:p.data.warehouse_location_id,p_items:p.data.items,p_notes:p.data.notes??null,p_user_id:user.id});if(error)return {status:400,body:{success:false,message:inventoryBusinessError(error.message,"Gagal menerima setoran sisa Sales.")}};return {status:201,body:{success:true,data}};});
 return c.json(result.body,result.status as 200|201|400|409|500);
});

const costRevaluationSchema = z.object({
  product_id: z.string().uuid(),
  new_cost: z.number().finite().min(0).max(999_999_999_999.99).refine(value => Number(value.toFixed(2)) === value, "HPP maksimal 2 angka desimal."),
  reason: z.string().trim().min(5).max(500)
});

inventoryRoutes.get("/cost-history", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Akses ditolak." }, 403);
  const productId = c.req.query("product_id");
  if (productId && !z.string().uuid().safeParse(productId).success) {
    return c.json({ success: false, message: "Filter produk tidak valid." }, 400);
  }
  const admin = createAdminClient(c.env);
  let adjustmentsQuery = admin.from("inventory_cost_adjustments")
    .select("id,product_id,old_cost,new_cost,stock_qty_snapshot,value_delta,reason,created_by,created_at")
    .eq("tenant_id", user.tenant_id).order("created_at", { ascending: false }).limit(100);
  let movementsQuery = admin.from("stock_ledgers")
    .select("id,product_id,reference_type,reference_id,qty_change,balance_after,unit_cost_snapshot,value_change,created_at")
    .eq("tenant_id", user.tenant_id).order("created_at", { ascending: false }).limit(100);
  if (productId) {
    adjustmentsQuery = adjustmentsQuery.eq("product_id", productId);
    movementsQuery = movementsQuery.eq("product_id", productId);
  }
  const [{ data: adjustments, error: adjustmentsError }, { data: movements, error: movementsError }] = await Promise.all([adjustmentsQuery, movementsQuery]);
  if (adjustmentsError || movementsError) {
    console.error("Inventory cost history query failed", { adjustments: adjustmentsError?.code, movements: movementsError?.code });
    return c.json({ success: false, message: "Gagal memuat riwayat HPP." }, 500);
  }
  return c.json({ success: true, data: { adjustments: adjustments ?? [], movements: movements ?? [] } });
});

inventoryRoutes.post("/cost-revaluation", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Akses ditolak." }, 403);
  const parsed = costRevaluationSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data koreksi HPP tidak valid." }, 400);
  const admin = createAdminClient(c.env);
  const key = getIdempotencyKey(c, parsed.data);
  if (key.error) return c.json({ success: false, message: key.error }, 400);
  const result = await runIdempotent(admin, user, "inventory.cost-revaluation", key.key, parsed.data, async () => {
    const { data, error } = await admin.rpc("revalue_product_cost_v1", {
      p_tenant_id: user.tenant_id,
      p_product_id: parsed.data.product_id,
      p_new_cost: parsed.data.new_cost,
      p_reason: parsed.data.reason,
      p_user_id: user.id
    });
    if (error) {
      const message = inventoryBusinessError(error.message, "Gagal menyimpan koreksi HPP.");
      return { status: message === "Gagal menyimpan koreksi HPP." ? 500 : 400, body: { success: false, message } };
    }
    return { status: 201, body: { success: true, data } };
  });
  return c.json(result.body, result.status as 200 | 201 | 400 | 409 | 500);
});

inventoryRoutes.get("/ledgers",async c=>{
 const {user}=c.get("auth");
 if(!allowed(user.role))return c.json({success:false,message:"Akses ditolak."},403);
 const datePattern=/^\d{4}-\d{2}-\d{2}$/;
 const from=c.req.query("from"),to=c.req.query("to"),loc=c.req.query("location_id"),prod=c.req.query("product_id");
 if((from&&(!datePattern.test(from)||Number.isNaN(Date.parse(from+"T00:00:00+07:00"))))||(to&&(!datePattern.test(to)||Number.isNaN(Date.parse(to+"T00:00:00+07:00"))))||(from&&to&&from>to))return c.json({success:false,message:"Rentang tanggal mutasi tidak valid."},400);
 if(loc&&!z.string().uuid().safeParse(loc).success)return c.json({success:false,message:"Filter lokasi tidak valid."},400);
 if(prod&&!z.string().uuid().safeParse(prod).success)return c.json({success:false,message:"Filter produk tidak valid."},400);
 const admin=createAdminClient(c.env);
 let q=admin.from("stock_ledgers").select("id,tenant_id,location_id,product_id,reference_type,reference_id,qty_change,balance_after,notes,created_at,created_by").eq("tenant_id",user.tenant_id).order("created_at",{ascending:false}).limit(500);
 if(loc)q=q.eq("location_id",loc);if(prod)q=q.eq("product_id",prod);
 if(from)q=q.gte("created_at",new Date(Date.parse(from+"T00:00:00+07:00")).toISOString());if(to)q=q.lt("created_at",new Date(Date.parse(to+"T00:00:00+07:00")+86400000).toISOString());
 const {data,error}=await q;if(error)return c.json({success:false,message:"Gagal memuat riwayat stok."},500);
 const rows=data??[];const pids=[...new Set(rows.map(x=>x.product_id))],lids=[...new Set(rows.map(x=>x.location_id))],uids=[...new Set(rows.map(x=>x.created_by).filter(Boolean))];
 const [ps,ls,us]=await Promise.all([queryInBatches(pids,batch=>admin.from("products").select("id,sku,name").eq("tenant_id",user.tenant_id).in("id",batch)),queryInBatches(lids,batch=>admin.from("locations").select("id,name,type").eq("tenant_id",user.tenant_id).in("id",batch)),queryInBatches(uids,batch=>admin.from("users").select("id,name").eq("tenant_id",user.tenant_id).in("id",batch))]);
 if(ps.error||ls.error||us.error)return c.json({success:false,message:"Gagal melengkapi informasi mutasi stok."},500);
 const pm=new Map((ps.data??[]).map(x=>[x.id,x])),lm=new Map((ls.data??[]).map(x=>[x.id,x])),um=new Map((us.data??[]).map(x=>[x.id,x]));
 return c.json({success:true,data:rows.map(x=>({id:x.id,reference_type:x.reference_type,reference_id:x.reference_id,qty_change:x.qty_change,balance_after:x.balance_after,notes:x.notes,created_at:x.created_at,product:pm.get(x.product_id)??null,location:lm.get(x.location_id)??null,actor:x.created_by?um.get(x.created_by)??null:null}))});
});
inventoryRoutes.route("/", bulkOpnameRoutes);

export default inventoryRoutes;
