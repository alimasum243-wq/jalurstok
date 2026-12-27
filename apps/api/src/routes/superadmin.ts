import { Hono } from "hono";
import { platformAdminMiddleware } from "../middleware/platform-admin";
import type { Bindings, Variables } from "../types";
import monitoringRoutes from "./superadmin/monitoring";
import tenantsRoutes from "./superadmin/tenants";
import billingRoutes from "./superadmin/billing";
import operationsRoutes from "./superadmin/operations";

const superRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
superRoutes.use("*", platformAdminMiddleware);

superRoutes.route("/", monitoringRoutes);
superRoutes.route("/", tenantsRoutes);
superRoutes.route("/", billingRoutes);
superRoutes.route("/", operationsRoutes);

export default superRoutes;