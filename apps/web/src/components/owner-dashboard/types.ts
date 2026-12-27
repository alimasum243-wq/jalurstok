export type DailyTrend = { date: string; revenue: number; gross_profit: number };
export type TopProduct = { product_id: string; name: string; qty_sold: number; total_sales: number };
export type Summary = { total_active_products?: number | null; low_stock_count?: number | null; voided_today_count?: number; price_changes_today_count?: number; has_any_products: boolean; has_any_stock?: boolean | null; revenue: number; cogs: number; gross_profit: number; operating_expenses: number; operating_profit: number; operating_expense_count: number; transaction_count: number; has_any_transactions: boolean; payment_cash: number; payment_non_cash: number; payment_credit?: number; cash_flow?: { sales_cash_in:number; receivable_payments_in:number; operating_expenses_out:number; payable_payments_out:number; net_cash_flow:number } | null; daily_trend: DailyTrend[]; top_products: TopProduct[]; previous_revenue: number | null; previous_operating_profit: number | null; net_profit: number | null; net_profit_available: boolean };
export type Expense = { id: string; expense_date: string; category: string; description: string; amount: number; payment_method: string };
export type Deposit = { id: string; deposit_date: string; sales_total: number; cash_received: number; non_cash_received: number; deposit_amount: number; status: string; notes: string | null; review_note: string | null; sales_user?: { name: string }; location?: { name: string } };

export type SalesPerformance = { sales: Array<{ user_id: string; name: string; net_revenue: number; deposit_accepted: number; deposit_pending: number; damaged_qty: number; damaged_loss: number }>; damaged_total_qty: number; damaged_total_loss: number; damaged_products: Array<{ product_id: string; name: string; qty_damaged: number; unit_cost: number; loss: number }> };
export type RangePreset = "today" | "7d" | "month" | "custom";
export const money = (value: number | null | undefined) => value == null ? "—" : "Rp" + Number(value).toLocaleString("id-ID");
export const compactMoney = (value: number) => value >= 1_000_000 ? (value / 1_000_000).toLocaleString("id-ID", { maximumFractionDigits: 1 }) + "jt" : value >= 1_000 ? (value / 1_000).toLocaleString("id-ID", { maximumFractionDigits: 0 }) + "rb" : Math.round(value).toLocaleString("id-ID");
export const dateKey = (date: Date) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date);
  const part = (type: string) => parts.find(item => item.type === type)?.value ?? "";
  return part("year") + "-" + part("month") + "-" + part("day");
};
export const shiftDate = (date: string, days: number) => {
  const value = new Date(date + "T00:00:00.000Z");
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};
export const categoryLabels: Record<string, string> = { RENT: "Sewa tempat", SALARY: "Gaji", UTILITIES: "Listrik, air, internet", TRANSPORT: "Transportasi", PACKAGING: "Kemasan", MARKETING: "Promosi", MAINTENANCE: "Perawatan", OTHER: "Lainnya" };
export type TrendDay = { day:string; label:string; revenue:number; grossProfit:number };
