import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";

const routes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const openSchema = z.object({ opening_cash: z.number().finite().min(0).max(1_000_000_000_000) });
const closeSchema = z.object({ counted_cash: z.number().finite().min(0).max(1_000_000_000_000) });
const depositSchema = z.object({ deposit_amount: z.number().finite().min(0).max(1_000_000_000_000), notes: z.string().trim().max(500).optional().nullable() });
const reviewSchema = z.object({ status: z.enum(["ACCEPTED", "NEEDS_CORRECTION"]), review_note: z.string().trim().max(500).optional().nullable() });
const jakartaDayStart = () => {
  const now = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - 7 * 60 * 60 * 1000).toISOString();
};


routes.get("/owner/summary", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Akses ditolak." }, 403);
  const fromValue = c.req.query("from");
  const toValue = c.req.query("to");
  const startDate = fromValue ? new Date(fromValue) : new Date(jakartaDayStart());
  const endDate = toValue ? new Date(toValue) : new Date();
  if (!Number.isFinite(startDate.getTime()) || !Number.isFinite(endDate.getTime()) || startDate > endDate) return c.json({ success: false, message: "Periode laporan tidak valid." }, 400);
  const start = startDate.toISOString();
  const end = endDate.toISOString();
  const admin = createAdminClient(c.env);
  const { data, error } = await admin.from("transactions").select("total_amount,transaction_items(cost_price_snapshot,qty,subtotal)")
    .eq("tenant_id", user.tenant_id).gte("created_at", start).lte("created_at", end).limit(10000);
  if (error) return c.json({ success: false, message: "Gagal memuat ringkasan keuangan." }, 500);
  const rows = data ?? [];
  const revenue = rows.reduce((sum, row) => sum + Number(row.total_amount || 0), 0);
  const cogs = rows.reduce((sum, row) => sum + (row.transaction_items ?? []).reduce((subtotal: number, item: { cost_price_snapshot: number; qty: number }) => subtotal + Number(item.cost_price_snapshot || 0) * Number(item.qty || 0), 0), 0);
  return c.json({ success: true, data: { revenue, cogs, gross_profit: revenue - cogs, transaction_count: rows.length, operating_expenses: null, net_profit: null, net_profit_available: false, period_start: start, period_end: end } });
});

routes.get("/shifts", async (c) => {
  const { user } = c.get("auth");
  if (!["OWNER", "CASHIER"].includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const admin = createAdminClient(c.env);
  let query = admin.from("cashier_shifts").select("*,cashier:users!cashier_shifts_cashier_id_fkey(id,name),location:locations!cashier_shifts_location_id_fkey(id,name)")
    .eq("tenant_id", user.tenant_id).order("opened_at", { ascending: false }).limit(100);
  if (user.role === "CASHIER") query = query.eq("cashier_id", user.id).eq("location_id", user.assigned_location_id ?? "");
  const { data, error } = await query;
  if (error) return c.json({ success: false, message: "Gagal memuat riwayat shift." }, 500);
  return c.json({ success: true, data: data ?? [] });
});

routes.post("/shifts/open", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "CASHIER" || !user.assigned_location_id) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const parsed = openSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Jumlah modal awal tidak valid." }, 400);
  const admin = createAdminClient(c.env);
  const { data: location } = await admin.from("locations").select("id,is_locked").eq("tenant_id", user.tenant_id).eq("id", user.assigned_location_id).maybeSingle();
  if (!location || location.is_locked) return c.json({ success: false, message: "Lokasi tidak tersedia atau sedang dikunci." }, 423);
  const { data, error } = await admin.from("cashier_shifts").insert({ tenant_id: user.tenant_id, cashier_id: user.id, location_id: user.assigned_location_id, opening_cash: parsed.data.opening_cash }).select("*").single();
  if (error) return c.json({ success: false, message: error.code === "23505" ? "Masih ada shift aktif. Tutup shift sebelumnya terlebih dahulu." : "Gagal membuka shift." }, 409);
  return c.json({ success: true, data }, 201);
});

routes.post("/shifts/:id/close", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "CASHIER") return c.json({ success: false, message: "Akses ditolak." }, 403);
  const parsed = closeSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Jumlah uang fisik tidak valid." }, 400);
  const admin = createAdminClient(c.env);
  const { data: shift, error: shiftError } = await admin.from("cashier_shifts").select("id,opening_cash")
    .eq("id", c.req.param("id")).eq("tenant_id", user.tenant_id).eq("cashier_id", user.id).eq("location_id", user.assigned_location_id ?? "").eq("status", "OPEN").maybeSingle();
  if (shiftError || !shift) return c.json({ success: false, message: "Shift aktif milik Anda tidak ditemukan." }, 404);
  const { data: txs, error: txError } = await admin.from("transactions").select("total_amount,payment_method")
    .eq("tenant_id", user.tenant_id).eq("cashier_shift_id", shift.id);
  if (txError) return c.json({ success: false, message: "Gagal menghitung transaksi shift." }, 500);
  const cashSales = (txs ?? []).filter(x => x.payment_method === "CASH").reduce((s,x)=>s+Number(x.total_amount||0),0);
  const nonCashSales = (txs ?? []).filter(x => x.payment_method !== "CASH").reduce((s,x)=>s+Number(x.total_amount||0),0);
  const expected = Number(shift.opening_cash) + cashSales;
  const { data, error } = await admin.from("cashier_shifts").update({ cash_sales: cashSales, non_cash_sales: nonCashSales, expected_cash: expected, counted_cash: parsed.data.counted_cash, cash_variance: parsed.data.counted_cash - expected, status: "CLOSED", closed_at: new Date().toISOString() })
    .eq("id", shift.id).eq("tenant_id", user.tenant_id).eq("cashier_id", user.id).eq("status", "OPEN").select("*").maybeSingle();
  if (error || !data) return c.json({ success: false, message: "Shift gagal ditutup. Muat ulang dan coba kembali." }, 409);
  return c.json({ success: true, data });
});

routes.get("/sales-stock", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "SALES" || !user.assigned_location_id) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const admin = createAdminClient(c.env);
  const { data, error } = await admin.from("location_stocks").select("quantity,product:products(id,sku,name,base_unit,retail_price,wholesale_price,wholesale_min_qty)")
    .eq("tenant_id", user.tenant_id).eq("location_id", user.assigned_location_id).order("updated_at", { ascending: false }).limit(1000);
  if (error) return c.json({ success: false, message: "Gagal memuat stok bawaan." }, 500);
  const { data: ledgers } = await admin.from("stock_ledgers").select("id,product_id,reference_type,qty_change,balance_after,notes,created_at")
    .eq("tenant_id", user.tenant_id).eq("location_id", user.assigned_location_id).order("created_at", { ascending: false }).limit(100);
  return c.json({ success: true, data: { balances: data ?? [], movements: ledgers ?? [] } });
});

routes.get("/sales-deposits", async (c) => {
  const { user } = c.get("auth");
  if (!["OWNER", "SALES"].includes(user.role)) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const admin = createAdminClient(c.env);
  let query = admin.from("sales_deposits").select("*,sales_user:users!sales_deposits_sales_user_id_fkey(id,name),location:locations!sales_deposits_sales_location_id_fkey(id,name)")
    .eq("tenant_id", user.tenant_id).order("deposit_date", { ascending: false }).limit(100);
  if (user.role === "SALES") query = query.eq("sales_user_id", user.id).eq("sales_location_id", user.assigned_location_id ?? "");
  const { data, error } = await query;
  if (error) return c.json({ success: false, message: "Gagal memuat setoran Sales." }, 500);
  return c.json({ success: true, data: data ?? [] });
});

routes.post("/sales-deposits", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "SALES" || !user.assigned_location_id) return c.json({ success: false, message: "Akses ditolak." }, 403);
  const parsed = depositSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Jumlah setoran tidak valid." }, 400);
  const admin = createAdminClient(c.env);
  const start = jakartaDayStart();
  const { data: txs, error: txError } = await admin.from("transactions").select("total_amount,payment_method")
    .eq("tenant_id", user.tenant_id).eq("location_id", user.assigned_location_id).eq("user_id", user.id).gte("created_at", start).limit(10000);
  if (txError) return c.json({ success: false, message: "Gagal menghitung penjualan hari ini." }, 500);
  const rows = txs ?? [];
  const cash = rows.filter(x=>x.payment_method==="CASH").reduce((s,x)=>s+Number(x.total_amount||0),0);
  const nonCash = rows.filter(x=>x.payment_method!=="CASH").reduce((s,x)=>s+Number(x.total_amount||0),0);
  if (parsed.data.deposit_amount > cash) return c.json({ success: false, message: "Jumlah setoran tidak boleh melebihi penerimaan tunai hari ini." }, 400);
  const today = new Date(Date.now()+7*60*60*1000).toISOString().slice(0,10);
  const { data: existing } = await admin.from("sales_deposits").select("id,status").eq("tenant_id",user.tenant_id).eq("sales_user_id",user.id).eq("deposit_date",today).maybeSingle();
  if (existing && existing.status !== "NEEDS_CORRECTION") return c.json({ success: false, message: "Setoran hari ini sudah dikirim dan sedang menunggu pemeriksaan." }, 409);
  const values = { tenant_id:user.tenant_id,sales_user_id:user.id,sales_location_id:user.assigned_location_id,deposit_date:today,sales_total:cash+nonCash,cash_received:cash,non_cash_received:nonCash,deposit_amount:parsed.data.deposit_amount,notes:parsed.data.notes??null,status:"PENDING",reviewed_by:null,reviewed_at:null,review_note:null };
  const result = existing
    ? await admin.from("sales_deposits").update(values).eq("id",existing.id).eq("tenant_id",user.tenant_id).select("*").single()
    : await admin.from("sales_deposits").insert(values).select("*").single();
  if (result.error) return c.json({ success: false, message: result.error.code === "23505" ? "Setoran hari ini sudah dikirim. Muat ulang status setoran sebelum mencoba kembali." : "Gagal mengirim setoran Sales." }, result.error.code === "23505" ? 409 : 500);
  return c.json({ success: true, data: result.data }, 201);
});

routes.patch("/sales-deposits/:id/review", async (c) => {
  const { user } = c.get("auth");
  if (user.role !== "OWNER") return c.json({ success: false, message: "Akses ditolak." }, 403);
  const parsed = reviewSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Status pemeriksaan tidak valid." }, 400);
  const admin = createAdminClient(c.env);
  const { data, error } = await admin.from("sales_deposits").update({ status:parsed.data.status,review_note:parsed.data.review_note??null,reviewed_by:user.id,reviewed_at:new Date().toISOString() })
    .eq("id",c.req.param("id")).eq("tenant_id",user.tenant_id).eq("status","PENDING").select("*").maybeSingle();
  if (error || !data) return c.json({ success:false,message:"Setoran tidak ditemukan atau sudah diperiksa." },404);
  return c.json({success:true,data});
});

export default routes;
