export interface AdminProfile { id:string; name:string; email:string; role:"PLATFORM_ADMIN"; }
export interface TenantSubscription { id:string; plan_id:string; status:string; current_period_end:string; billing_cycle?:string; created_at?:string; }
export interface AdminTenant {
  id:string; business_name:string; phone:string|null; address:string|null; is_suspended:boolean; created_at:string;
  tenant_subscriptions:TenantSubscription[]; owner:{id:string;name:string;email:string;phone:string|null;last_device_type:"HP"|"TABLET"|"PC"|null;last_active_at:string|null}|null;
  users_count:number; active_users_count:number;
}
export interface AdminTenantUser { id:string; name:string; email:string; role:string; is_active:boolean; }
export interface AdminFeedbackCount { status:string; }
export interface ApiResponse<T> { success:boolean; data:T; message?:string; error?:string; failed_auth_user_ids?:string[]; }
export type AdminTab="dashboard"|"tenants"|"plans"|"billing"|"analytics"|"users"|"system"|"audit"|"announcements"|"settings"|"feedback";
export interface SystemData { errors:Array<{created_at:string;request_path:string;request_method:string;error_code:string;message:string}>; admin_actions:Array<{created_at:string;action:string}>; owner_devices:{HP:number;TABLET:number;PC:number;UNKNOWN:number}; }
export interface DashboardData { total:number; trial:number; trial_expiring:number; active:number; expired:number; suspended:number; estimated_mrr:number; }
export interface AuditLog { id:string; created_at:string; action:string; target_tenant_id:string|null; metadata:Record<string,unknown>|null; }
export interface AuditResponse { rows:AuditLog[]; total:number; limit:number; offset:number; }
export const TENANT_PAGE_SIZE=50;
export type TenantStatusFilter="ALL"|"TRIAL"|"TRIAL_EXPIRING"|"ACTIVE"|"EXPIRED"|"SUSPENDED";
export type SubscriptionDraft={plan_id:string;status:string;billing_cycle:string;end_date:string};
export const statusStyle:Record<string,string>={ACTIVE:"bg-emerald-50 text-emerald-700",TRIALING:"bg-sky-50 text-sky-700",PAST_DUE:"bg-amber-50 text-amber-800",CANCELED:"bg-slate-100 text-slate-600"};
export const formatDate=(value?:string)=>value?new Intl.DateTimeFormat("id-ID",{dateStyle:"medium"}).format(new Date(value)):"Belum diatur";
export const money=(value:number)=>"Rp"+Number(value||0).toLocaleString("id-ID");
export const tenantStatusGroup=(tenant:AdminTenant):Exclude<TenantStatusFilter,"ALL">=>{const subscription=tenant.tenant_subscriptions?.[0];if(tenant.is_suspended)return "SUSPENDED";if(subscription?.current_period_end&&new Date(subscription.current_period_end).getTime()<Date.now())return "EXPIRED";return subscription?.status==="TRIALING"?"TRIAL":subscription?.status==="ACTIVE"?"ACTIVE":"EXPIRED";};
