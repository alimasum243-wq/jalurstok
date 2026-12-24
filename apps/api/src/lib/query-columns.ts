export const PRODUCT_SELECT_COLUMNS =
  "id,tenant_id,sku,barcode,brand,name,oem_code,compatible_models,base_unit,purchase_unit,conversion_rate,cost_price,retail_price,wholesale_price,wholesale_min_qty,min_stock,reorder_qty,is_active,is_pinned,created_at";

export const PLATFORM_BILLING_RECORDS_LIST_COLUMNS =
  "id,tenant_id,plan_id,billing_cycle,amount,status,payment_method,reference_note,period_start,period_end,paid_at,created_at,updated_at,tenants(business_name),subscription_plans(name)";

export const PLATFORM_BILLING_RECORDS_WRITE_COLUMNS =
  "id,tenant_id,plan_id,billing_cycle,amount,status,payment_method,reference_note,period_start,period_end,paid_at,created_by,created_at,updated_at";

export const PLATFORM_BILLING_RECORDS_STATUS_COLUMNS =
  "id,tenant_id,plan_id,status,billing_cycle";

export const PLATFORM_BILLING_RECORDS_AMOUNT_COLUMNS = "amount";

export const PLATFORM_ANNOUNCEMENTS_COLUMNS =
  "id,title,body,severity,is_active,starts_at,ends_at,created_by,created_at,updated_at";

export const PLATFORM_SETTINGS_COLUMNS =
  "id,brand_name,support_whatsapp,default_trial_days,maintenance_notice,allow_public_signup,payment_accounts,payment_qris_payload,payment_note,updated_by,updated_at";

export const SUPPORT_REPORTS_ADMIN_COLUMNS =
  "id,tenant_id,user_id,title,description,page_path,app_version,error_code,screenshot_url,status,admin_notes,created_at,updated_at,tenants(business_name),users(name,email,role)";
