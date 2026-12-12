-- RISEUP - VHSS | Edge Function table privileges
-- Run in Supabase SQL Editor after 001, 003 and 004 migrations.
-- These grants are for the server-side service_role only.
-- Keep RLS enabled; never grant these privileges to anon/authenticated.

grant usage on schema public to service_role;

grant select on table public.schools to service_role;
grant select, insert, update on table public.classes to service_role;
grant select, insert, update, delete on table public.profiles to service_role;
grant select, insert, update, delete on table public.registration_requests to service_role;
grant select, insert, update, delete on table public.student_enrollments to service_role;
grant insert, select on table public.audit_logs to service_role;

-- Ensure service_role can use any sequences if future migrations add serial columns.
grant usage, select on all sequences in schema public to service_role;
