-- =============================================================================
-- Table privileges for Supabase API roles.
--
-- Newer Supabase projects do not automatically grant privileges on tables
-- created in `public`, so requests from logged-in users failed with
-- 42501 "permission denied for table documents".
--
-- GRANT decides which operations a role may attempt at all;
-- RLS (init_schema) then decides which rows. Both are required.
-- =============================================================================

-- anon (not logged in): no access to any app table.
revoke all on table public.documents       from anon;
revoke all on table public.extracted_tasks from anon;
revoke all on table public.audit_logs      from anon;

-- authenticated: CRUD on documents / extracted_tasks (rows limited by RLS).
grant select, insert, update, delete on table public.documents       to authenticated;
grant select, insert, update, delete on table public.extracted_tasks to authenticated;

-- audit_logs is append-only for users: no UPDATE / DELETE privilege at all,
-- in addition to the missing RLS policies.
revoke all on table public.audit_logs from authenticated;
grant select, insert on table public.audit_logs to authenticated;

-- service_role (server-side jobs, Step 3+): bypasses RLS but still needs grants.
grant select, insert, update, delete on table public.documents       to service_role;
grant select, insert, update, delete on table public.extracted_tasks to service_role;
grant select, insert, update, delete on table public.audit_logs      to service_role;
