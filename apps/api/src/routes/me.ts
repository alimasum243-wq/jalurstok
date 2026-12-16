import { Hono } from "hono";
import type { Bindings, Variables } from "../types";

const meRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

meRoutes.get("/", (c) => {
  const auth = c.get("auth");

  return c.json({
    success: true,
    data: {
      user: auth.user,
      location: auth.location,
      subscription: {
        status: auth.subscription.status,
        created_at: auth.subscription.created_at,
        current_period_end: auth.subscription.current_period_end,
        plan: auth.subscription.plan
      },
      access: {
        read_only: auth.readOnly,
        can_transact: !auth.readOnly
      }
    }
  });
});

export default meRoutes;
