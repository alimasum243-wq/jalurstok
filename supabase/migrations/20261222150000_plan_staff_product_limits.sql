ALTER TABLE public.subscription_plans
  ADD COLUMN IF NOT EXISTS max_staff INTEGER NOT NULL DEFAULT 8 CHECK (max_staff >= 0),
  ADD COLUMN IF NOT EXISTS max_products INTEGER NOT NULL DEFAULT 2500 CHECK (max_products >= 1);

UPDATE public.subscription_plans
SET
  max_staff = CASE id
    WHEN 'STARTER' THEN 0
    WHEN 'SALES_PRO' THEN 8
    WHEN 'WHOLESALE' THEN 25
    ELSE max_staff
  END,
  max_products = CASE id
    WHEN 'STARTER' THEN 500
    WHEN 'SALES_PRO' THEN 2500
    WHEN 'WHOLESALE' THEN 10000
    ELSE max_products
  END
WHERE id IN ('STARTER', 'SALES_PRO', 'WHOLESALE');
