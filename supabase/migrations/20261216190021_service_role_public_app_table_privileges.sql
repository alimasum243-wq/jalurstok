-- Keep the server-side API role permissions consistent for current and future
-- application tables. The API uses service_role exclusively for privileged
-- database access; anon/authenticated grants are intentionally unchanged.
--
-- RLS remains enabled on application tables. service_role bypasses RLS by
-- design, so tenant scoping must continue to be enforced by the API layer.

GRANT SELECT, INSERT, UPDATE, DELETE
ON ALL TABLES IN SCHEMA public
TO service_role;

GRANT USAGE, SELECT
ON ALL SEQUENCES IN SCHEMA public
TO service_role;

-- Supabase migrations in this repository create public tables as postgres.
-- Without these defaults, each newly created table can regress to 42501.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
GRANT USAGE, SELECT ON SEQUENCES TO service_role;
