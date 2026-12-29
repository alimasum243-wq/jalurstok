import { Hono } from "hono";
import { cors } from "hono/cors";
import { authMiddleware } from "./middleware/auth";
import { createAdminClient } from "./lib/supabase";
import { detectDeviceType } from "./lib/device-type";
import { redactErrorPath, redactSensitiveText } from "./lib/error-redaction.mjs";
import authRoutes from "./routes/auth";
import productRoutes from "./routes/products";
import locationRoutes from "./routes/locations";
import inventoryRoutes from "./routes/inventory";
import txRoutes from "./routes/transactions";
import superRoutes from "./routes/superadmin";
import supportRoutes from "./routes/support";
import userRoutes from "./routes/users";
import businessProfileRoutes from "./routes/business-profile";
import operationsRoutes from "./routes/operations";
import purchaseRoutes from "./routes/purchases";
import receivablesRoutes from "./routes/receivables";
import payablesRoutes from "./routes/payables";
import heldOrdersRoutes from "./routes/held-orders";
import type { Bindings, Variables } from "./types";

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

const allowedOrigins = [
  "https://jalurstok.my.id",
  "https://www.jalurstok.my.id"
] as const;

const localDevelopmentOrigin = /^http:\/\/(?:localhost|127\.0\.0\.1):(?:3000|5173)$/;
const stagingPagesPreviewOrigin = /^https:\/\/[a-z0-9-]+\.jalurstok-web\.pages\.dev$/;

app.use("/api/*", cors({
  origin: (origin, c) => {
    if (allowedOrigins.includes(origin as (typeof allowedOrigins)[number])) {
      return origin;
    }

    if (c.env.APP_ENV !== "production" && localDevelopmentOrigin.test(origin)) {
      return origin;
    }

    if (c.env.APP_ENV === "staging" && stagingPagesPreviewOrigin.test(origin)) {
      return origin;
    }

    return undefined;
  },
  allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowHeaders: ["Content-Type", "Authorization", "Idempotency-Key"],
  credentials: true,
  maxAge: 86400
}));

app.get("/", (c) => c.json({ name: "JalurStok API", status: "online", version: "2.0.0" }));
app.get("/health", (c) => c.json({ success: true, status: "healthy" }));


app.get("/api/public/plans", async (c) => {
  const { data, error } = await createAdminClient(c.env).from("subscription_plans")
    .select("id,name,price_monthly,price_yearly,max_warehouses,max_sales_or_stores,max_staff,max_products,allow_stock_transfer")
    .order("price_monthly", { ascending: true });
  if (error) {
    c.header("Cache-Control", "no-store");
    return c.json({ success: false, message: "Paket belum dapat dimuat." }, 500);
  }
  c.header("Cache-Control", "public, max-age=30, s-maxage=60, stale-while-revalidate=120");
  return c.json({ success: true, data: data ?? [] });
});

app.get("/api/public/platform-meta", async (c) => {
  const admin = createAdminClient(c.env);
  const [{ data: settings, error: settingsError }, { data: announcements, error: announcementsError }] = await Promise.all([
    admin.from("platform_settings").select("brand_name,support_whatsapp,default_trial_days,maintenance_notice,allow_public_signup,payment_accounts,payment_qris_payload,payment_note").limit(1).maybeSingle(),
    admin.from("platform_announcements").select("id,title,body,severity,starts_at,ends_at,created_at")
      .eq("is_active", true).or("starts_at.is.null,starts_at.lte." + new Date().toISOString())
      .or("ends_at.is.null,ends_at.gte." + new Date().toISOString()).order("created_at", { ascending: false }).limit(20)
  ]);
  if (settingsError || announcementsError) {
    c.header("Cache-Control", "no-store");
    return c.json({ success: false, message: "Informasi platform belum dapat dimuat." }, 500);
  }
  c.header("Cache-Control", "public, max-age=30, s-maxage=60, stale-while-revalidate=120");
  return c.json({ success: true, data: {
    brand_name: settings?.brand_name ?? "JalurStok",
    support_whatsapp: settings?.support_whatsapp ?? null,
    default_trial_days: settings?.default_trial_days ?? 14,
    maintenance_notice: settings?.maintenance_notice ?? null,
    allow_public_signup: settings?.allow_public_signup ?? true,
    payment_accounts: Array.isArray(settings?.payment_accounts) ? settings.payment_accounts.filter((account: { active?: boolean }) => account?.active !== false) : [],
    payment_qris_payload: settings?.payment_qris_payload ?? null,
    payment_note: settings?.payment_note ?? null,
    announcements: announcements ?? []
  } });
});

app.route("/api/auth", authRoutes);

app.use("/api/*", async (c, next) => {
  if (
    (c.req.path === "/api/auth/register-tenant" && c.req.method === "POST") ||
    (c.req.method === "GET" && ["/api/public/plans", "/api/public/platform-meta"].includes(c.req.path)) ||
    c.req.path === "/api/superadmin" ||
    c.req.path.startsWith("/api/superadmin/") ||
    (c.req.method === "GET" && /^\/api\/transactions\/verify\/[0-9a-f-]{36}$/i.test(c.req.path))
  ) {
    return next();
  }
  return authMiddleware(c, next);
});

app.get("/api/me", async (c) => {
  const auth = c.get("auth");
  try {
    const deviceType = detectDeviceType(c.req.header("User-Agent") ?? "", c.req.header("Sec-CH-UA-Mobile"));
    const admin = createAdminClient(c.env);
    const { data: deviceState, error: deviceReadError } = await admin.from("users")
      .select("last_device_type,last_active_at")
      .eq("id", auth.user.id)
      .eq("tenant_id", auth.user.tenant_id)
      .maybeSingle();
    if (!deviceReadError && deviceState) {
      const lastActive = deviceState.last_active_at ? Date.parse(deviceState.last_active_at) : 0;
      const shouldWrite = deviceState.last_device_type !== deviceType || !lastActive || Date.now() - lastActive > 6 * 60 * 60 * 1000;
      if (shouldWrite) {
        await admin.from("users").update({ last_device_type: deviceType, last_active_at: new Date().toISOString() })
          .eq("id", auth.user.id).eq("tenant_id", auth.user.tenant_id);
      }
    }
  } catch {
    // Device telemetry is best-effort and must never block profile loading.
  }
  return c.json({
    success: true,
    data: {
      user: auth.user,
      tenant: auth.tenant,
      location: auth.location,
      subscription: auth.subscription,
      access: { read_only: auth.readOnly }
    }
  });
});

app.route("/api/products", productRoutes);
app.route("/api/users", userRoutes);
app.route("/api/business-profile", businessProfileRoutes);
app.route("/api/locations", locationRoutes);
app.route("/api/inventory", inventoryRoutes);
app.route("/api/transactions", txRoutes);
app.route("/api/superadmin", superRoutes);
app.route("/api/support", supportRoutes);
app.route("/api/operations", operationsRoutes);
app.route("/api/purchases", purchaseRoutes);
app.route("/api/receivables", receivablesRoutes);
app.route("/api/payables", payablesRoutes);
app.route("/api/held-orders", heldOrdersRoutes);

app.notFound((c) => c.json({ success: false, message: "Endpoint tidak ditemukan." }, 404));
app.onError(async (err, c) => {
  const safeErrorMessage = redactSensitiveText(err.message || err.name || "Unhandled API error", 500);
  console.error("API request failed", { name: err.name, code: (err as Error & { code?: string }).code ?? "unknown", message: safeErrorMessage, path: redactErrorPath(c.req.path, 500), method: c.req.method, status: 500 });
  try {
    const auth = c.get("auth");
    const admin = createAdminClient(c.env);
    const safeMessage = safeErrorMessage;
    const safePath = redactErrorPath(c.req.path, 500);
    await admin.from("system_error_events").insert({
      tenant_id: auth?.user?.tenant_id ?? null,
      user_id: auth?.user?.id ?? null,
      request_path: safePath,
      request_method: c.req.method.slice(0, 12),
      error_code: err.name.slice(0, 100),
      message: safeMessage
    });
  } catch (loggingError) {
    console.error("API error event logging failed");
  }
  return c.json({ success: false, message: "Terjadi kesalahan server." }, 500);
});

export default app;
