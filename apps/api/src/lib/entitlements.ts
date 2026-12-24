import { canAccess as canAccessCore } from "./entitlements-core.mjs";

export type CoreFeature =
  | "sales_module"
  | "stock_transfer"
  | "team_activities"
  | "owner_expenses"
  | "blind_opname"
  | "cash_reconciliation"
  | "receivables"
  | "payables";

export interface EntitlementPlan {
  allow_stock_transfer?: boolean | null;
  max_staff?: number | null;
}

export function canAccess(plan: EntitlementPlan | null | undefined, role: string, feature: CoreFeature): boolean {
  return canAccessCore(plan, role, feature);
}
