-- RISEUP - VHSS | Second-Pass Audit & Principal Portal Enhancements
-- Run in Supabase SQL Editor after 001, 003, 004, 005, 006, and 007 migrations.
-- Non-destructive incremental migration: preserves all existing tables and data.

-- 1. Retain rejection reason on registration_requests for Principal audit history.
alter table public.registration_requests
  add column if not exists rejection_reason text;

-- 2. Allow Principal to view school-wide notifications in the Notifications panel.
drop policy if exists notifications_principal_read on public.notifications;
create policy notifications_principal_read on public.notifications
  for select to authenticated
  using (
    recipient_id = auth.uid()
    or exists (
      select 1 from public.profiles p
      where p.id = recipient_id
        and public.riseup_is_principal(p.school_id)
    )
  );

-- Allow users to mark their own notifications as read.
drop policy if exists notifications_update_own on public.notifications;
create policy notifications_update_own on public.notifications
  for update to authenticated
  using (recipient_id = auth.uid())
  with check (recipient_id = auth.uid());

-- 3. Explicit schema and table-level privileges.
-- Note: RLS remains enabled on EVERY table. These GRANTs ensure Postgres does not
-- reject valid RLS-authorized queries or Edge Function service_role queries with
-- "permission denied for table ...".
grant usage on schema public to authenticated, service_role;

-- Authenticated role: SELECT only (strictly gated by RLS policies) + own notification read_at update.
grant select on table
  public.schools,
  public.classes,
  public.profiles,
  public.registration_requests,
  public.student_enrollments,
  public.teacher_assignments,
  public.alarm_schedules,
  public.morning_sessions,
  public.subjects,
  public.study_events,
  public.study_segments,
  public.student_daily_summaries,
  public.student_goals,
  public.notifications,
  public.audit_logs
to authenticated;

grant update (read_at) on table public.notifications to authenticated;
grant insert, update on table public.classes to authenticated;
grant insert, delete on table public.teacher_assignments to authenticated;
grant insert, update on table public.subjects to authenticated;
grant update on table public.schools to authenticated;

-- Service role (Edge Functions only): full operational privileges on application tables.
grant select, insert, update, delete on table
  public.schools,
  public.classes,
  public.profiles,
  public.registration_requests,
  public.student_enrollments,
  public.teacher_assignments,
  public.alarm_schedules,
  public.morning_sessions,
  public.subjects,
  public.study_events,
  public.study_segments,
  public.student_daily_summaries,
  public.student_goals,
  public.notifications,
  public.audit_logs
to service_role;

grant usage, select on all sequences in schema public to service_role;
