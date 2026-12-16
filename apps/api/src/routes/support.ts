import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";

const supportRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const reportSchema = z.object({
  title: z.string().trim().min(4).max(160),
  description: z.string().trim().min(10).max(5000),
  error_code: z.string().trim().max(100).optional(),
  app_version: z.string().trim().max(40).optional()
});


const eventSchema = z.object({
  message: z.string().trim().min(1).max(500),
  error_code: z.string().trim().max(100).optional()
});

supportRoutes.post("/events", async (c) => {
  const auth = c.get("auth");
  const parsed = eventSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Data error tidak valid." }, 400);
  const { error } = await createAdminClient(c.env).from("system_error_events").insert({
    tenant_id: auth.user.tenant_id,
    user_id: auth.user.id,
    request_path: c.req.header("Referer") ? new URL(c.req.header("Referer")!).pathname.slice(0, 500) : "/",
    request_method: "CLIENT",
    error_code: parsed.data.error_code ?? "CLIENT_ERROR",
    message: parsed.data.message
  });
  if (error) return c.json({ success: false, message: "Gagal mencatat error." }, 500);
  return c.json({ success: true });
});

supportRoutes.post("/reports", async (c) => {
  const auth = c.get("auth");
  const parsed = reportSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Judul atau penjelasan laporan tidak valid." }, 400);
  const { data, error } = await createAdminClient(c.env).from("support_reports").insert({
    tenant_id: auth.user.tenant_id,
    user_id: auth.user.id,
    title: parsed.data.title,
    description: parsed.data.description,
    page_path: c.req.header("Referer") ? new URL(c.req.header("Referer")!).pathname : null,
    app_version: parsed.data.app_version ?? null,
    error_code: parsed.data.error_code ?? null
  }).select("id, status, created_at").single();
  if (error) return c.json({ success: false, message: "Laporan belum dapat disimpan. Coba lagi setelah pembaruan server." }, 500);
  return c.json({ success: true, data }, 201);
});

export default supportRoutes;
