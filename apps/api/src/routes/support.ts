import { Hono } from "hono";
import { z } from "zod";
import { createAdminClient } from "../lib/supabase";
import type { Bindings, Variables } from "../types";
import { consumeRateLimit, rateLimitResponse } from "../middleware/rate-limit.mjs";

const supportRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

function safeRefererPath(referer: string | undefined): string | null {
  if (!referer) return null;
  try {
    const url = new URL(referer);
    return url.pathname.slice(0, 500);
  } catch {
    return null;
  }
}
const reportSchema = z.object({
  category: z.enum(["SUGGESTION", "ISSUE", "UI_UX", "OTHER"]).default("ISSUE"),
  title: z.string().trim().min(4).max(160),
  description: z.string().trim().min(10).max(5000),
  page_path: z.string().trim().max(500).optional()
});

supportRoutes.post("/reports", async (c) => {
  const rate = consumeRateLimit("support-report", c.req.header("CF-Connecting-IP"), 5, 10 * 60_000);
  if (!rate.allowed) return rateLimitResponse(c, rate.retryAfterSeconds);
  const auth = c.get("auth");
  const parsed = reportSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, message: "Judul atau penjelasan laporan tidak valid." }, 400);
  const { data, error } = await createAdminClient(c.env).from("support_reports").insert({
    tenant_id: auth.user.tenant_id,
    user_id: auth.user.id,
    category: parsed.data.category,
    title: parsed.data.title,
    description: parsed.data.description,
    page_path: parsed.data.page_path?.startsWith("/") ? parsed.data.page_path : safeRefererPath(c.req.header("Referer"))
  }).select("id, status, created_at").single();
  if (error) return c.json({ success: false, message: "Laporan belum dapat disimpan. Coba lagi setelah pembaruan server." }, 500);
  return c.json({ success: true, data }, 201);
});

export default supportRoutes;
