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
import type { Bindings, Variables } from "./types";

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

const allowedOrigins = [
  "https://jalurstok.my.id",
  "https://www.jalurstok.my.id",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:5173",
  "http://127.0.0.1:5173"
] as const;

const stagingPagesPreviewOrigin = /^https:\/\/[a-z0-9-]+\.jalurstok-web\.pages\.dev$/;

app.use("/api/*", cors({
  origin: (origin, c) => {
    if (allowedOrigins.includes(origin as (typeof allowedOrigins)[number])) {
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

app.route("/api/auth", authRoutes);

app.use("/api/*", async (c, next) => {
  if (
    (c.req.path === "/api/auth/register-tenant" && c.req.method === "POST") ||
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

app.notFound((c) => c.json({ success: false, message: "Endpoint tidak ditemukan." }, 404));
app.onError(async (err, c) => {
  console.error("API request failed", { name: err.name, path: redactErrorPath(c.req.path, 500), method: c.req.method });
  try {
    const auth = c.get("auth");
    const admin = createAdminClient(c.env);
    const safeMessage = redactSensitiveText(err.message || err.name || "Unhandled API error", 500);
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
