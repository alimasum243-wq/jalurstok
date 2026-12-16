-- Bind platform administrator access to an immutable Supabase Auth user ID.
-- Existing email rows are linked when a matching Auth account already exists.
ALTER TABLE public.platform_admins
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;

UPDATE public.platform_admins AS admins
SET user_id = auth_users.id
FROM auth.users AS auth_users
WHERE admins.user_id IS NULL
  AND lower(admins.email) = lower(auth_users.email);

CREATE UNIQUE INDEX IF NOT EXISTS platform_admins_user_id_uidx
  ON public.platform_admins (user_id)
  WHERE user_id IS NOT NULL;
