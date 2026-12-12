-- RISEUP - VHSS | Phase 1 security migration
-- Run after 001_phase1_schema.sql and 003_manual_registration.sql.
-- All privileged writes (registration, approval, account bootstrap) use Edge Functions.

alter table public.registration_requests
  add column if not exists verified_name text;

create or replace function public.riseup_school_id()
returns uuid language sql stable security definer set search_path = public
as $$ select school_id from public.profiles where id = auth.uid() and is_active = true limit 1 $$;

create or replace function public.riseup_is_principal(p_school_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists(select 1 from public.profiles where id = auth.uid() and school_id = p_school_id and role = 'principal' and is_active = true) $$;

create or replace function public.riseup_is_teacher_for_class(p_class_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists(
  select 1 from public.teacher_assignments ta
  join public.profiles p on p.id = ta.teacher_id
  where ta.teacher_id = auth.uid() and ta.class_id = p_class_id
    and p.role = 'teacher' and p.is_active = true
) $$;

create or replace function public.riseup_is_student_in_class(p_class_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists(
  select 1 from public.student_enrollments se
  join public.profiles p on p.id = se.user_id
  where se.user_id = auth.uid() and se.class_id = p_class_id
    and se.approval_status = 'approved' and p.is_active = true
) $$;

create or replace function public.riseup_can_access_class(p_class_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists(
  select 1 from public.classes c
  where c.id = p_class_id and (
    public.riseup_is_principal(c.school_id)
    or public.riseup_is_teacher_for_class(c.id)
    or public.riseup_is_student_in_class(c.id)
  )
) $$;

create or replace function public.riseup_can_view_profile(p_profile_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select
  p_profile_id = auth.uid()
  or exists (
    select 1 from public.profiles target
    where target.id = p_profile_id
      and public.riseup_is_principal(target.school_id)
  )
  or exists (
    select 1 from public.student_enrollments se
    where se.user_id = p_profile_id
      and public.riseup_is_teacher_for_class(se.class_id)
  )
$$;

grant execute on function public.riseup_school_id() to authenticated;
grant execute on function public.riseup_is_principal(uuid) to authenticated;
grant execute on function public.riseup_is_teacher_for_class(uuid) to authenticated;
grant execute on function public.riseup_is_student_in_class(uuid) to authenticated;
grant execute on function public.riseup_can_access_class(uuid) to authenticated;
grant execute on function public.riseup_can_view_profile(uuid) to authenticated;

-- Schools: members can see their own school only.
drop policy if exists schools_read_member on public.schools;
create policy schools_read_member on public.schools for select to authenticated
using (id = public.riseup_school_id());

-- Profiles: self, principal in same school, or teacher assigned to student's class.
drop policy if exists profiles_read_scoped on public.profiles;
create policy profiles_read_scoped on public.profiles for select to authenticated
using (public.riseup_can_view_profile(id));

-- Classes: members only see classes they are allowed to access.
drop policy if exists classes_read_scoped on public.classes;
create policy classes_read_scoped on public.classes for select to authenticated
using (public.riseup_can_access_class(id));

drop policy if exists classes_principal_insert on public.classes;
create policy classes_principal_insert on public.classes for insert to authenticated
with check (public.riseup_is_principal(school_id));

drop policy if exists classes_principal_update on public.classes;
create policy classes_principal_update on public.classes for update to authenticated
using (public.riseup_is_principal(school_id))
with check (public.riseup_is_principal(school_id));

-- Enrollment reads: student self, principal school-wide, assigned teacher class-only.
drop policy if exists enrollments_read_scoped on public.student_enrollments;
create policy enrollments_read_scoped on public.student_enrollments for select to authenticated
using (
  user_id = auth.uid()
  or public.riseup_is_principal(school_id)
  or public.riseup_is_teacher_for_class(class_id)
);

-- Registration requests: student sees own request; principal sees their school.
drop policy if exists registration_requests_read_scoped on public.registration_requests;
create policy registration_requests_read_scoped on public.registration_requests for select to authenticated
using (
  user_id = auth.uid()
  or public.riseup_is_principal(school_id)
);

-- No direct browser UPDATE policy for registration_requests.
-- Approval/rejection must pass through the trusted approve-registration Edge Function.

-- Teacher assignments: teacher sees own assignment; principal manages school assignments.
drop policy if exists teacher_assignments_read_scoped on public.teacher_assignments;
create policy teacher_assignments_read_scoped on public.teacher_assignments for select to authenticated
using (
  teacher_id = auth.uid()
  or exists (
    select 1 from public.classes c
    where c.id = class_id and public.riseup_is_principal(c.school_id)
  )
);

drop policy if exists teacher_assignments_principal_insert on public.teacher_assignments;
create policy teacher_assignments_principal_insert on public.teacher_assignments for insert to authenticated
with check (exists (
  select 1 from public.classes c where c.id = class_id and public.riseup_is_principal(c.school_id)
));

drop policy if exists teacher_assignments_principal_delete on public.teacher_assignments;
create policy teacher_assignments_principal_delete on public.teacher_assignments for delete to authenticated
using (exists (
  select 1 from public.classes c where c.id = class_id and public.riseup_is_principal(c.school_id)
));

-- Alarm schedules: own student record, assigned teacher or principal can read.
drop policy if exists alarm_schedules_read_scoped on public.alarm_schedules;
create policy alarm_schedules_read_scoped on public.alarm_schedules for select to authenticated
using (exists (
  select 1 from public.student_enrollments se
  where se.id = student_id and (
    se.user_id = auth.uid()
    or public.riseup_is_principal(se.school_id)
    or public.riseup_is_teacher_for_class(se.class_id)
  )
));

-- Morning sessions: own, assigned class teacher, or principal can read.
drop policy if exists morning_sessions_read_scoped on public.morning_sessions;
create policy morning_sessions_read_scoped on public.morning_sessions for select to authenticated
using (exists (
  select 1 from public.student_enrollments se
  where se.id = student_id and (
    se.user_id = auth.uid()
    or public.riseup_is_principal(se.school_id)
    or public.riseup_is_teacher_for_class(se.class_id)
  )
));

-- Subjects: all authenticated members of this school can read; principal can manage.
drop policy if exists subjects_read_school on public.subjects;
create policy subjects_read_school on public.subjects for select to authenticated
using (school_id = public.riseup_school_id());

drop policy if exists subjects_principal_insert on public.subjects;
create policy subjects_principal_insert on public.subjects for insert to authenticated
with check (public.riseup_is_principal(school_id));

drop policy if exists subjects_principal_update on public.subjects;
create policy subjects_principal_update on public.subjects for update to authenticated
using (public.riseup_is_principal(school_id))
with check (public.riseup_is_principal(school_id));

-- Study events and segments are read-only to browser clients; writes will be server-mediated.
drop policy if exists study_events_read_scoped on public.study_events;
create policy study_events_read_scoped on public.study_events for select to authenticated
using (exists (
  select 1 from public.morning_sessions ms
  join public.student_enrollments se on se.id = ms.student_id
  where ms.id = session_id and (
    se.user_id = auth.uid()
    or public.riseup_is_principal(se.school_id)
    or public.riseup_is_teacher_for_class(se.class_id)
  )
));

drop policy if exists study_segments_read_scoped on public.study_segments;
create policy study_segments_read_scoped on public.study_segments for select to authenticated
using (exists (
  select 1 from public.morning_sessions ms
  join public.student_enrollments se on se.id = ms.student_id
  where ms.id = session_id and (
    se.user_id = auth.uid()
    or public.riseup_is_principal(se.school_id)
    or public.riseup_is_teacher_for_class(se.class_id)
  )
));

drop policy if exists notifications_read_own on public.notifications;
create policy notifications_read_own on public.notifications for select to authenticated
using (recipient_id = auth.uid());

drop policy if exists audit_logs_principal_read on public.audit_logs;
create policy audit_logs_principal_read on public.audit_logs for select to authenticated
using (public.riseup_is_principal(school_id));

-- No client INSERT/UPDATE/DELETE policies are intentionally provided for:
-- student_enrollments, morning_sessions, study_events, study_segments,
-- registration_requests INSERT, notifications writes, audit_logs writes.
-- Trusted Edge Functions perform these privileged operations.
