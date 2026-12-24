-- Platform payment instructions are manually configured and do not add a payment gateway.
-- Existing platform_settings rows receive safe empty/null defaults.
ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS payment_accounts jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS payment_qris_payload text;
ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS payment_note text;

DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
     WHERE conname = 'platform_settings_payment_accounts_check'
       AND conrelid = 'public.platform_settings'::regclass
  ) THEN
    ALTER TABLE public.platform_settings
      ADD CONSTRAINT platform_settings_payment_accounts_check
      CHECK (
        CASE
          WHEN pg_catalog.jsonb_typeof(payment_accounts) = 'array' THEN
            pg_catalog.jsonb_array_length(payment_accounts) <= 10
            AND NOT EXISTS (
              SELECT 1
                FROM pg_catalog.jsonb_array_elements(payment_accounts) AS item
               WHERE pg_catalog.jsonb_typeof(item) <> 'object'
                  OR pg_catalog.jsonb_typeof(item->'id') <> 'string'
                  OR pg_catalog.char_length(item->>'id') NOT BETWEEN 1 AND 80
                  OR pg_catalog.jsonb_typeof(item->'type') <> 'string'
                  OR item->>'type' NOT IN ('BANK', 'EWALLET')
                  OR pg_catalog.jsonb_typeof(item->'provider') <> 'string'
                  OR pg_catalog.char_length(item->>'provider') NOT BETWEEN 1 AND 50
                  OR pg_catalog.jsonb_typeof(item->'account_number') <> 'string'
                  OR pg_catalog.char_length(item->>'account_number') NOT BETWEEN 3 AND 50
                  OR pg_catalog.jsonb_typeof(item->'account_name') <> 'string'
                  OR pg_catalog.char_length(item->>'account_name') NOT BETWEEN 1 AND 100
                  OR pg_catalog.jsonb_typeof(item->'active') <> 'boolean'
            )
          ELSE false
        END
      ) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
     WHERE conname = 'platform_settings_payment_qris_payload_check'
       AND conrelid = 'public.platform_settings'::regclass
  ) THEN
    ALTER TABLE public.platform_settings
      ADD CONSTRAINT platform_settings_payment_qris_payload_check
      CHECK (
        payment_qris_payload IS NULL
        OR (
          pg_catalog.char_length(payment_qris_payload) <= 1000
          AND payment_qris_payload LIKE '000201%'
        )
      ) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
     WHERE conname = 'platform_settings_payment_note_check'
       AND conrelid = 'public.platform_settings'::regclass
  ) THEN
    ALTER TABLE public.platform_settings
      ADD CONSTRAINT platform_settings_payment_note_check
      CHECK (
        payment_note IS NULL
        OR pg_catalog.char_length(payment_note) <= 500
      ) NOT VALID;
  END IF;
END;
$migration$;
