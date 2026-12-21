import type { MiddlewareHandler } from "hono";
import { createAdminClient, createAuthClient } from "../lib/supabase";
import type { Bindings, PlatformAdminContext, Variables } from "../types";

export const platformAdminMiddleware: MiddlewareHandler<{
  Bindings: Bindings;
  Variables: Variables;
}> = async (c, next) => {
  const authorization = c.req.header("Authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return c.json({ error: "Token autentikasi diperlukan." }, 401);
  }

  const token = authorization.slice(7).trim();
  const authClient = createAuthClient(c.env, token);
  const { data: authData, error: authError } = await authClient.auth.getUser();

  if (authError || !authData.user) {
    return c.json({ error: "Sesi tidak valid. Silakan login kembali." }, 401);
  }

  const admin = createAdminClient(c.env);
  const { data: adminRow, error } = await admin
    .from("platform_admins")
    .select("id, user_id, email, name")
    .eq("user_id", authData.user.id)
    .maybeSingle<PlatformAdminContext>();

  if (error) {
    console.error("Superadmin access lookup failed", {
      operation: "platform_admin.access.lookup",
      code: error.code ?? "unknown",
      status: 500
    });
    const detail = error.code === "42501"
      ? "Database menolak akses baca ke data administrator (42501)."
      : `Database gagal memeriksa data administrator${error.code ? ` (${error.code})` : ""}.`;
    return c.json({ error: detail }, 500);
  }

  if (!adminRow) {
    return c.json({ error: "Akun ini tidak terdaftar sebagai Superadmin." }, 403);
  }

  c.set("platformAdmin", {
    ...adminRow,
    email: authData.user.email ?? adminRow.email
  });

  await next();
};
