-- DEMO/LOCAL ONLY. NEVER RUN THIS FILE IN PRODUCTION.
-- Synthetic catalog rows only; no real email, password, API key, or customer PII.
-- Requires a disposable local tenant named "DEMO JalurStok".
DO $seed$
DECLARE v_tenant_id uuid;
BEGIN
 SELECT id INTO v_tenant_id FROM public.tenants WHERE business_name='DEMO JalurStok' ORDER BY created_at LIMIT 1;
 IF v_tenant_id IS NULL THEN RAISE NOTICE 'Tenant DEMO JalurStok tidak ditemukan; seed dilewati.'; RETURN; END IF;
 INSERT INTO public.products (tenant_id,name,sku,base_unit,purchase_unit,conversion_rate,cost_price,retail_price,wholesale_price,wholesale_min_qty,is_active)
 VALUES
 (v_tenant_id,'Kompor Demo 2 Tungku','DEMO-KMP-002','unit','dus',1,185000,235000,220000,3,true),
 (v_tenant_id,'Regulator Gas Demo','DEMO-REG-001','unit','pak',1,42000,58000,53000,5,true),
 (v_tenant_id,'Selang Gas Demo 1.8m','DEMO-SLG-018','unit','pack',1,18000,28000,25000,10,true)
 ON CONFLICT (tenant_id,sku) DO NOTHING;
END
$seed$;
