import type { Context } from "hono";

export type AppRole = "OWNER" | "WAREHOUSE_ADMIN" | "CASHIER" | "SALES" | "SUPER_ADMIN";

export interface Bindings {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  APP_ENV: string;
}

export interface UserProfile {
  id: string;
  tenant_id: string;
  name: string;
  email: string;
  role: AppRole;
  assigned_location_id: string | null;
  is_active: boolean;
}

export interface SubscriptionInfo {
  status: string;
  created_at: string;
  current_period_end: string;
  plan_id: string;
  plan: { id: string; name: string; allow_stock_transfer: boolean } | null;
}

export interface AuthContext {
  user: UserProfile;
  tenant: { id: string; business_name: string; logo_url: string | null; phone: string | null; address: string | null };
  subscription: SubscriptionInfo;
  location: { id: string; name: string; type: string; is_locked: boolean } | null;
  readOnly: boolean;
}

export interface PlatformAdminContext {
  id: string;
  user_id: string;
  email: string;
  name: string;
}

export interface Variables {
  auth: AuthContext;
  platformAdmin: PlatformAdminContext;
}

export type AppContext = Context<{ Bindings: Bindings; Variables: Variables }>;
