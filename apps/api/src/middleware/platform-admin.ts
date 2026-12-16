import type { MiddlewareHandler } from "hono";
import { createAdminClient, createAuthClient } from "../lib/supabase";
import type { Bindings, PlatformAdminContext, Variables } from "../types";

export const platformAdminMiddleware: MiddlewareHandler<{
  Bindings: Bindings;
  Variables: Variables;
}> = async (c, next) => {
  const authorization = c.req.header("Authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return c.json({ success: false, message: "Token autentikasi diperlukan." }, 401);
  }

  const token = authorization.slice(7).trim();
  const authClient = createAuthClient(c.env, token);
  const { data: authData, error: authError } = await authClient.auth.getUser();

  if (authError || !authData.user) {
    return c.json({ success: false, message: "Sesi tidak valid." }, 401);
  }

  const admin = createAdminClient(c.env);
  const { data: adminRow, error } = await admin
    .from("platform_admins")
    .select("id, user_id, email, name")
    .eq("user_id", authData.user.id)
    .maybeSingle<PlatformAdminContext>();

  if (error) {
    return c.json({ success: false, message: "Gagal memeriksa hak akses Superadmin." }, 500);
  }

  if (!adminRow) {
    return c.json({ success: false, message: "Akun ini tidak memiliki akses Superadmin." }, 403);
  }

  c.set("platformAdmin", {
    ...adminRow,
    email: authData.user.email ?? adminRow.email
  });

  await next();
};
