import { Hono } from "hono";
import { cors } from "hono/cors";
import { authMiddleware } from "./middleware/auth";
import authRoutes from "./routes/auth";
import productRoutes from "./routes/products";
import locationRoutes from "./routes/locations";
import inventoryRoutes from "./routes/inventory";
import txRoutes from "./routes/transactions";
import superRoutes from "./routes/superadmin";
import userRoutes from "./routes/users";
import businessProfileRoutes from "./routes/business-profile";
import type { Bindings, Variables } from "./types";

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

app.use("/api/*", cors({
  origin: [
    "https://jalurstok.my.id",
    "https://www.jalurstok.my.id",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:5173",
    "http://127.0.0.1:5173"
  ],
  allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowHeaders: ["Content-Type", "Authorization"],
  credentials: true
}));

app.get("/", (c) => c.json({ name: "JalurStok API", status: "online", version: "2.0.0" }));
app.get("/health", (c) => c.json({ success: true, status: "healthy" }));

app.route("/api/auth", authRoutes);

app.use("/api/*", async (c, next) => {
  if (
    (c.req.path === "/api/auth/register-tenant" && c.req.method === "POST") ||
    c.req.path === "/api/superadmin" ||
    c.req.path.startsWith("/api/superadmin/")
  ) {
    return next();
  }
  return authMiddleware(c, next);
});

app.get("/api/me", (c) => {
  const auth = c.get("auth");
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

app.notFound((c) => c.json({ success: false, message: "Endpoint tidak ditemukan." }, 404));
app.onError((err, c) => {
  console.error("API request failed", err);
  return c.json({ success: false, message: "Terjadi kesalahan server." }, 500);
});

export default app;
