-- Atomic, idempotent opening-stock support for NEW product import rows.
-- Existing five-argument import RPC remains available for compatibility.
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS brand TEXT;

DO $migration$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.products
    GROUP BY tenant_id, pg_catalog.lower(pg_catalog.btrim(sku))
    HAVING pg_catalog.count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Migrasi import produk dibatalkan: ditemukan SKU duplikat tanpa membedakan huruf besar/kecil. Rapikan SKU yang bentrok terlebih dahulu.';
  END IF;
END;
$migration$;

CREATE UNIQUE INDEX IF NOT EXISTS products_tenant_sku_case_insensitive_uidx
  ON public.products (tenant_id, pg_catalog.lower(pg_catalog.btrim(sku)));

CREATE TABLE IF NOT EXISTS public.product_import_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  location_id UUID NULL REFERENCES public.locations(id) ON DELETE SET NULL,
  created_by UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  idempotency_key VARCHAR(100) NOT NULL,
  duplicate_mode TEXT NOT NULL CHECK (duplicate_mode IN ('SKIP', 'UPDATE')),
  total_rows INTEGER NOT NULL DEFAULT 0 CHECK (total_rows >= 0),
  inserted_count INTEGER NOT NULL DEFAULT 0 CHECK (inserted_count >= 0),
  updated_count INTEGER NOT NULL DEFAULT 0 CHECK (updated_count >= 0),
  skipped_count INTEGER NOT NULL DEFAULT 0 CHECK (skipped_count >= 0),
  error_count INTEGER NOT NULL DEFAULT 0 CHECK (error_count >= 0),
  status TEXT NOT NULL DEFAULT 'PROCESSING' CHECK (status IN ('PROCESSING', 'COMPLETED')),
  summary_json JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT product_import_batches_tenant_idempotency_unique
    UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS product_import_batches_tenant_created_idx
  ON public.product_import_batches (tenant_id, created_at DESC);

ALTER TABLE public.product_import_batches ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS jalurstok_tenant_select ON public.product_import_batches;

REVOKE ALL ON TABLE public.product_import_batches FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.product_import_batches FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.product_import_batches TO service_role;

CREATE OR REPLACE FUNCTION public.commit_product_import_batch(
  p_tenant_id UUID,
  p_user_id UUID,
  p_idempotency_key TEXT,
  p_duplicate_mode TEXT,
  p_rows JSONB,
  p_location_id UUID
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_batch_id UUID;
  v_existing_status TEXT;
  v_existing_summary JSONB;
  v_item JSONB;
  v_data JSONB;
  v_action TEXT;
  v_row_number INTEGER;
  v_product_id UUID;
  v_existing_product_id UUID;
  v_sku TEXT;
  v_barcode TEXT;
  v_name TEXT;
  v_brand TEXT;
  v_base_unit TEXT;
  v_purchase_unit TEXT;
  v_conversion_rate INTEGER;
  v_cost_price NUMERIC(14,2);
  v_retail_price NUMERIC(14,2);
  v_wholesale_price NUMERIC(14,2);
  v_wholesale_min_qty INTEGER;
  v_is_active BOOLEAN;
  v_initial_stock INTEGER;
  v_inserted INTEGER := 0;
  v_updated INTEGER := 0;
  v_skipped INTEGER := 0;
  v_errors INTEGER := 0;
  v_results JSONB := '[]'::JSONB;
  v_summary JSONB;
BEGIN
  IF p_tenant_id IS NULL OR p_user_id IS NULL
    OR p_idempotency_key IS NULL OR pg_catalog.length(pg_catalog.btrim(p_idempotency_key)) < 8
    OR p_duplicate_mode NOT IN ('SKIP', 'UPDATE')
    OR p_rows IS NULL OR pg_catalog.jsonb_typeof(p_rows) <> 'array'
    OR pg_catalog.jsonb_array_length(p_rows) > 5000
  THEN
    RAISE EXCEPTION 'Data import produk tidak valid.';
  END IF;

  IF p_location_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.locations AS l WHERE l.id = p_location_id AND l.tenant_id = p_tenant_id AND l.is_locked = FALSE
  ) THEN
    RAISE EXCEPTION 'Lokasi stok awal tidak valid atau sedang dikunci.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.users AS u
    WHERE u.id = p_user_id
      AND u.tenant_id = p_tenant_id
      AND u.is_active = TRUE
      AND u.role IN ('OWNER', 'WAREHOUSE_ADMIN')
  ) THEN
    RAISE EXCEPTION 'Pengguna tidak berhak mengimpor produk.';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_tenant_id::TEXT || ':product-import', 0)
  );

  SELECT b.id, b.status, b.summary_json
    INTO v_batch_id, v_existing_status, v_existing_summary
  FROM public.product_import_batches AS b
  WHERE b.tenant_id = p_tenant_id
    AND b.idempotency_key = p_idempotency_key;

  IF v_batch_id IS NOT NULL THEN
    IF v_existing_status = 'COMPLETED' THEN
      RETURN v_existing_summary;
    END IF;
    RAISE EXCEPTION 'Import dengan kunci ini sedang diproses.';
  END IF;

  INSERT INTO public.product_import_batches (
    tenant_id, location_id, created_by, idempotency_key, duplicate_mode, total_rows, status
  ) VALUES (
    p_tenant_id, p_location_id, p_user_id, p_idempotency_key, p_duplicate_mode,
    pg_catalog.jsonb_array_length(p_rows), 'PROCESSING'
  )
  RETURNING id INTO v_batch_id;

  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_rows)
  LOOP
    v_row_number := COALESCE(NULLIF(v_item->>'row_number', '')::INTEGER, 0);
    v_action := COALESCE(v_item->>'action', 'INVALID');
    v_data := v_item->'data';
    v_initial_stock := COALESCE(NULLIF(v_item->>'initial_stock', '')::INTEGER, 0);
    IF v_initial_stock < 0 OR v_initial_stock > 1000000 THEN
      v_errors := v_errors + 1;
      v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('row_number', v_row_number, 'status', 'ERROR', 'message', 'Stok awal harus antara 0 dan 1.000.000.'));
      CONTINUE;
    END IF;
    IF v_initial_stock > 0 AND (p_location_id IS NULL OR v_action <> 'INSERT') THEN
      v_errors := v_errors + 1;
      v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('row_number', v_row_number, 'status', 'ERROR', 'message', 'Stok awal hanya dapat dicatat untuk produk baru dan memerlukan lokasi.'));
      CONTINUE;
    END IF;

    IF v_action = 'INVALID' THEN
      v_errors := v_errors + 1;
      v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'row_number', v_row_number, 'status', 'INVALID',
        'message', COALESCE(v_item->>'message', 'Data tidak valid.')
      ));
      CONTINUE;
    END IF;

    IF v_action = 'SKIP' THEN
      v_skipped := v_skipped + 1;
      v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'row_number', v_row_number, 'status', 'SKIPPED',
        'message', COALESCE(v_item->>'message', 'Produk dilewati sesuai pilihan.')
      ));
      CONTINUE;
    END IF;

    IF v_data IS NULL OR pg_catalog.jsonb_typeof(v_data) <> 'object'
      OR v_action NOT IN ('INSERT', 'UPDATE')
    THEN
      v_errors := v_errors + 1;
      v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'row_number', v_row_number, 'status', 'ERROR', 'message', 'Data atau tindakan import tidak valid.'
      ));
      CONTINUE;
    END IF;

    v_sku := pg_catalog.btrim(COALESCE(v_data->>'sku', ''));
    v_barcode := NULLIF(pg_catalog.btrim(COALESCE(v_data->>'barcode', '')), '');
    v_name := pg_catalog.btrim(COALESCE(v_data->>'name', ''));
    v_brand := NULLIF(pg_catalog.btrim(COALESCE(v_data->>'brand', '')), '');
    v_base_unit := pg_catalog.upper(pg_catalog.btrim(COALESCE(v_data->>'base_unit', 'PCS')));
    v_purchase_unit := NULLIF(pg_catalog.btrim(COALESCE(v_data->>'purchase_unit', '')), '');
    v_conversion_rate := COALESCE(NULLIF(v_data->>'conversion_rate', '')::INTEGER, 1);
    v_cost_price := COALESCE(NULLIF(v_data->>'cost_price', '')::NUMERIC, 0);
    v_retail_price := COALESCE(NULLIF(v_data->>'retail_price', '')::NUMERIC, 0);
    v_wholesale_price := NULLIF(v_data->>'wholesale_price', '')::NUMERIC;
    v_wholesale_min_qty := NULLIF(v_data->>'wholesale_min_qty', '')::INTEGER;
    v_is_active := COALESCE(NULLIF(v_data->>'is_active', '')::BOOLEAN, TRUE);

    BEGIN
      IF v_action = 'UPDATE' THEN
        v_product_id := NULLIF(v_item->>'product_id', '')::UUID;
        IF v_product_id IS NULL THEN
          RAISE EXCEPTION 'Produk tujuan pembaruan tidak valid.';
        END IF;

        SELECT p.id INTO v_existing_product_id
        FROM public.products AS p
        WHERE p.tenant_id = p_tenant_id
          AND p.id <> v_product_id
          AND (
            pg_catalog.lower(pg_catalog.btrim(p.sku)) = pg_catalog.lower(v_sku)
            OR (v_barcode IS NOT NULL AND pg_catalog.btrim(COALESCE(p.barcode, '')) = v_barcode)
          )
        LIMIT 1;
        IF v_existing_product_id IS NOT NULL THEN
          RAISE EXCEPTION 'SKU atau barcode sudah digunakan produk lain.';
        END IF;

        UPDATE public.products
        SET sku = v_sku,
            barcode = v_barcode,
            name = v_name,
            brand = v_brand,
            base_unit = v_base_unit,
            purchase_unit = v_purchase_unit,
            conversion_rate = v_conversion_rate,
            cost_price = v_cost_price,
            retail_price = v_retail_price,
            wholesale_price = v_wholesale_price,
            wholesale_min_qty = v_wholesale_min_qty,
            is_active = v_is_active
        WHERE id = v_product_id AND tenant_id = p_tenant_id;

        IF NOT FOUND THEN
          RAISE EXCEPTION 'Produk tujuan pembaruan tidak ditemukan pada usaha ini.';
        END IF;

        v_updated := v_updated + 1;
        v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'row_number', v_row_number, 'status', 'UPDATED', 'sku', v_sku,
          'message', 'Informasi produk berhasil diperbarui.'
        ));
      ELSE
        SELECT p.id INTO v_existing_product_id
        FROM public.products AS p
        WHERE p.tenant_id = p_tenant_id
          AND (
            pg_catalog.lower(pg_catalog.btrim(p.sku)) = pg_catalog.lower(v_sku)
            OR (v_barcode IS NOT NULL AND pg_catalog.btrim(COALESCE(p.barcode, '')) = v_barcode)
          )
        LIMIT 1;

        IF v_existing_product_id IS NOT NULL THEN
          v_skipped := v_skipped + 1;
          v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
            'row_number', v_row_number, 'status', 'SKIPPED',
            'message', 'SKU atau barcode sudah digunakan produk lain.'
          ));
        ELSE
          INSERT INTO public.products (
            tenant_id, sku, barcode, name, brand, base_unit, purchase_unit,
            conversion_rate, cost_price, retail_price, wholesale_price,
            wholesale_min_qty, is_active
          ) VALUES (
            p_tenant_id, v_sku, v_barcode, v_name, v_brand, v_base_unit,
            v_purchase_unit, v_conversion_rate, v_cost_price, v_retail_price,
            v_wholesale_price, v_wholesale_min_qty, v_is_active
          ) RETURNING id INTO v_product_id;

          IF v_initial_stock > 0 THEN
            PERFORM public.process_stock_inbound(
              p_tenant_id, p_location_id, v_product_id, v_initial_stock, FALSE,
              'Stok awal import produk · Batch ' || p_idempotency_key || ' · Baris ' || v_row_number,
              p_user_id
            );
          END IF;

          v_inserted := v_inserted + 1;
          v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
            'row_number', v_row_number, 'status', 'INSERTED', 'sku', v_sku,
            'message', 'Produk berhasil ditambahkan.'
          ));
        END IF;
      END IF;
    EXCEPTION
      WHEN unique_violation THEN
        v_errors := v_errors + 1;
        v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'row_number', v_row_number, 'status', 'ERROR', 'sku', v_sku,
          'message', 'SKU sudah digunakan produk lain.'
        ));
      WHEN OTHERS THEN
        v_errors := v_errors + 1;
        v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'row_number', v_row_number, 'status', 'ERROR', 'sku', v_sku,
          'message', 'Baris gagal disimpan. Periksa kembali data produk.'
        ));
    END;
  END LOOP;

  v_summary := pg_catalog.jsonb_build_object(
    'batch_id', v_batch_id,
    'total_rows', pg_catalog.jsonb_array_length(p_rows),
    'inserted_count', v_inserted,
    'updated_count', v_updated,
    'skipped_count', v_skipped,
    'error_count', v_errors,
    'rows', v_results
  );

  UPDATE public.product_import_batches
  SET inserted_count = v_inserted,
      updated_count = v_updated,
      skipped_count = v_skipped,
      error_count = v_errors,
      status = 'COMPLETED',
      summary_json = v_summary
  WHERE id = v_batch_id AND tenant_id = p_tenant_id;

  INSERT INTO public.tenant_audit_logs (
    tenant_id, actor_user_id, action, entity_type, entity_id, summary, metadata
  ) VALUES (
    p_tenant_id, p_user_id, 'PRODUCT_BULK_IMPORT', 'product_import_batch', v_batch_id,
    'Import produk selesai: ' || v_inserted || ' ditambahkan, ' ||
      v_updated || ' diperbarui, ' || v_skipped || ' dilewati, ' || v_errors || ' bermasalah.',
    v_summary
  );

  RETURN v_summary;
END;
$function$;

REVOKE ALL ON FUNCTION public.commit_product_import_batch(UUID, UUID, TEXT, TEXT, JSONB, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commit_product_import_batch(UUID, UUID, TEXT, TEXT, JSONB, UUID)
  TO service_role;
