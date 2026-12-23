-- Sparepart catalogue metadata and per-location shelf reference.
-- Apply to Staging and Production before deploying API code that selects these columns.
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS oem_code TEXT,
  ADD COLUMN IF NOT EXISTS compatible_models TEXT;

ALTER TABLE public.location_stocks
  ADD COLUMN IF NOT EXISTS shelf_code TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'products_oem_code_length_check'
      AND conrelid = 'public.products'::regclass
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_oem_code_length_check
      CHECK (oem_code IS NULL OR char_length(oem_code) <= 120) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'products_compatible_models_length_check'
      AND conrelid = 'public.products'::regclass
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_compatible_models_length_check
      CHECK (compatible_models IS NULL OR char_length(compatible_models) <= 500) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'location_stocks_shelf_code_length_check'
      AND conrelid = 'public.location_stocks'::regclass
  ) THEN
    ALTER TABLE public.location_stocks
      ADD CONSTRAINT location_stocks_shelf_code_length_check
      CHECK (shelf_code IS NULL OR char_length(shelf_code) <= 120) NOT VALID;
  END IF;
END
$$;
