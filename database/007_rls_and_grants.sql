-- RISEUP - VHSS | Phase 3+ RLS Policies & Edge Function Privileges
-- Run in Supabase SQL Editor after 006_full_platform_schema.sql.

-- 1. Schools: Principal can update school settings (pilot capacity, wake time, deadline).
drop policy if exists schools_principal_update on public.schools;
create policy schools_principal_update on public.schools for update to authenticated
using (public.riseup_is_principal(id))
with check (public.riseup_is_principal(id));

-- 2. Student Daily Summaries: student reads own, teacher reads assigned classes, principal reads school.
drop policy if exists daily_summaries_read_scoped on public.student_daily_summaries;
create policy daily_summaries_read_scoped on public.student_daily_summaries for select to authenticated
using (
  public.riseup_is_principal(school_id)
  or exists (
    select 1 from public.student_enrollments se
    where se.id = student_id and (
      se.user_id = auth.uid()
      or public.riseup_is_teacher_for_class(se.class_id)
    )
  )
);

-- 3. Student Goals: student reads own, teacher reads assigned classes, principal reads school.
drop policy if exists student_goals_read_scoped on public.student_goals;
create policy student_goals_read_scoped on public.student_goals for select to authenticated
using (
  public.riseup_is_principal(school_id)
  or exists (
    select 1 from public.student_enrollments se
    where se.id = student_id and (
      se.user_id = auth.uid()
      or public.riseup_is_teacher_for_class(se.class_id)
    )
  )
);

-- 4. Grant service_role all required privileges for Edge Functions.
grant usage on schema public to service_role;

grant select, update on table public.schools to service_role;
grant select, insert, update on table public.classes to service_role;
grant select, insert, update, delete on table public.profiles to service_role;
grant select, insert, update, delete on table public.registration_requests to service_role;
grant select, insert, update, delete on table public.student_enrollments to service_role;
grant select, insert, update, delete on table public.teacher_assignments to service_role;
grant select, insert, update, delete on table public.alarm_schedules to service_role;
grant select, insert, update, delete on table public.morning_sessions to service_role;
grant select, insert, update on table public.subjects to service_role;
grant select, insert, update, delete on table public.study_events to service_role;
grant select, insert, update, delete on table public.study_segments to service_role;
grant select, insert, update, delete on table public.student_daily_summaries to service_role;
grant select, insert, update, delete on table public.student_goals to service_role;
grant select, insert, update, delete on table public.notifications to service_role;
grant select, insert on table public.audit_logs to service_role;

grant usage, select on all sequences in schema public to service_role;
