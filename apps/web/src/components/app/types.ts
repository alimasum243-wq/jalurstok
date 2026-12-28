import type { LucideIcon } from "lucide-react";
export interface ApiResponse<T> { message?: string; data?: T; success?: boolean; }
export interface PlatformMetaNotice { id: string; title: string; body: string; severity: "INFO" | "WARNING" | "MAINTENANCE"; starts_at?: string | null; ends_at?: string | null; }
export interface PlatformMeta { maintenance_notice?: string | null; support_whatsapp?: string | null; announcements?: PlatformMetaNotice[]; }
export interface MeData {
 tenant: { id: string; business_name: string; logo_url: string | null; qris_image_url: string | null; qris_payload: string | null; phone: string | null; address: string | null; payment_accounts: Array<{id:string;type:"BANK"|"EWALLET";provider:string;account_number:string;account_name:string;active:boolean}>; payment_note: string | null };
 user: { id: string; name: string; email?: string; role: string; assigned_location_id?: string | null };
 location: { id?: string; name: string } | null; access: { read_only: boolean };
 subscription?: { current_period_end?: string; status?: string; plan_id?: string; plan?: { id: string; allow_stock_transfer: boolean; max_staff?: number | null; max_products?: number | null; max_warehouses?: number | null; max_sales_or_stores?: number | null } | null; extra_sales_slots?: number };
}
export type Tab = "HOME" | "POS" | "TX" | "WH" | "WOPS" | "TEAM" | "OPS" | "AUDIT" | "RECON" | "ANALYTICS" | "AR" | "AP";
export interface NavItem { id: Tab; label: string; icon: LucideIcon; active?: Tab[]; }
export const ACTIVE_TAB_STORAGE_KEY = "jalurstok:active-tab";
export const WAREHOUSE_TAB_STORAGE_KEY = "jalurstok:warehouse-tab";
export const IMPORT_MODAL_STORAGE_KEY = "jalurstok:product-import-open";
export const validTabs: Tab[] = ["HOME", "POS", "TX", "WH", "WOPS", "TEAM", "OPS", "AUDIT", "RECON", "ANALYTICS", "AR", "AP"];
export function readSavedTab(allowedTabs?: Tab[]): Tab | null {
 const isAllowed = (candidate: string | null): candidate is Tab => Boolean(candidate && validTabs.includes(candidate as Tab) && (!allowedTabs || allowedTabs.includes(candidate as Tab)));
 const queryTab = new URLSearchParams(window.location.search).get("tab")?.toUpperCase() ?? null;
 if (isAllowed(queryTab)) return queryTab;
 try { const stored = window.sessionStorage.getItem(ACTIVE_TAB_STORAGE_KEY)?.toUpperCase() ?? null; if (isAllowed(stored)) return stored; } catch { /* URL fallback. */ }
 return null;
}
export function clearSavedNavigation(): void {
 try { window.sessionStorage.removeItem(ACTIVE_TAB_STORAGE_KEY); window.sessionStorage.removeItem(WAREHOUSE_TAB_STORAGE_KEY); window.sessionStorage.removeItem(IMPORT_MODAL_STORAGE_KEY); } catch { /* Storage may be disabled. */ }
}
export function allowedTabsForRole(role: string, salesFeaturesEnabled = true): Tab[] {
 if (role === "OWNER") return validTabs.filter(tab => tab !== "AR" && tab !== "AP");
 if (role === "CASHIER") return ["POS", "TX", "RECON"];
 if (role === "SALES") return salesFeaturesEnabled ? ["POS", "OPS", "TX"] : ["POS", "TX"];
 if (role === "WAREHOUSE_ADMIN") return ["WH", "WOPS", "TX"];
 return [];
}
