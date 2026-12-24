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

export function canAccess(
  plan: EntitlementPlan | null | undefined,
  role: string,
  feature: CoreFeature
): boolean {
  if (feature === "owner_expenses") return role === "OWNER";
  if (feature === "receivables" || feature === "payables") return role === "OWNER" && plan?.allow_stock_transfer === true;
  if (feature === "cash_reconciliation") return role === "OWNER" || role === "CASHIER";
  if (feature === "team_activities") return role === "OWNER" && plan?.allow_stock_transfer === true && plan.max_staff !== 0;
  if (feature === "sales_module" || feature === "stock_transfer") return plan?.allow_stock_transfer === true;
  if (feature === "blind_opname") return role === "OWNER" || role === "WAREHOUSE_ADMIN";
  return false;
}
