-- RISEUP - VHSS | Phase 3+ Full Platform Schema Enhancements
-- Run in Supabase SQL Editor after 001, 003, 004, and 005 migrations.
-- Non-destructive migration: preserves all existing tables and records.

-- 1. Fix registration_requests uniqueness so rejected or unverified pending
-- requests do not permanently block legitimate students from registering.
alter table public.registration_requests
  drop constraint if exists registration_requests_school_id_class_number_roll_number_key;

-- Enforce at most ONE approved registration request per (school, class, roll_number).
create unique index if not exists idx_reg_requests_one_approved_per_roll
  on public.registration_requests(school_id, class_number, roll_number)
  where approval_status = 'approved';

-- Index for fast lookup during student login and queue filtering.
create index if not exists idx_reg_requests_lookup
  on public.registration_requests(school_id, class_number, roll_number, approval_status);

-- 2. Enhance teacher_assignments with assigned_by audit reference.
alter table public.teacher_assignments
  add column if not exists assigned_by uuid references public.profiles(id) on delete set null;

-- 3. Enhance morning_sessions to support missed status and fast daily totals.
alter table public.morning_sessions
  drop constraint if exists morning_sessions_wake_status_check;

alter table public.morning_sessions
  add constraint morning_sessions_wake_status_check
  check (wake_status in ('pending', 'confirmed', 'late', 'missed'));

alter table public.morning_sessions
  add column if not exists total_study_seconds integer not null default 0 check (total_study_seconds >= 0),
  add column if not exists completed_sessions integer not null default 0 check (completed_sessions >= 0);

-- Prevent more than one open (unclosed) study segment per morning session.
create unique index if not exists idx_one_open_segment_per_session
  on public.study_segments(session_id)
  where ended_at is null;

-- 4. Student Daily Summaries (materialized/synced historical daily record per student).
create table if not exists public.student_daily_summaries (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  student_id uuid not null references public.student_enrollments(id) on delete cascade,
  summary_date date not null,
  wakeup_status text not null default 'pending' check (wakeup_status in ('pending', 'confirmed', 'late', 'missed')),
  checkin_time timestamptz,
  total_study_seconds integer not null default 0 check (total_study_seconds >= 0),
  completed_sessions integer not null default 0 check (completed_sessions >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (student_id, summary_date)
);

create index if not exists idx_daily_summaries_school_date
  on public.student_daily_summaries(school_id, summary_date desc);

create index if not exists idx_daily_summaries_student_date
  on public.student_daily_summaries(student_id, summary_date desc);

alter table public.student_daily_summaries enable row level security;

-- 5. Student Goals (personal study targets and permitted preferences).
create table if not exists public.student_goals (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  student_id uuid not null unique references public.student_enrollments(id) on delete cascade,
  daily_study_minutes integer not null default 60 check (daily_study_minutes between 15 and 360),
  target_wake_time time not null default '04:30',
  updated_at timestamptz not null default now()
);

alter table public.student_goals enable row level security;

-- 6. Automatic updated_at trigger helper.
create or replace function public.riseup_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_morning_sessions_updated_at on public.morning_sessions;
create trigger trg_morning_sessions_updated_at
  before update on public.morning_sessions
  for each row execute function public.riseup_set_updated_at();

drop trigger if exists trg_student_daily_summaries_updated_at on public.student_daily_summaries;
create trigger trg_student_daily_summaries_updated_at
  before update on public.student_daily_summaries
  for each row execute function public.riseup_set_updated_at();

drop trigger if exists trg_student_goals_updated_at on public.student_goals;
create trigger trg_student_goals_updated_at
  before update on public.student_goals
  for each row execute function public.riseup_set_updated_at();

-- 7. Seed default school subjects for Vivekananda Higher Secondary School.
insert into public.subjects (school_id, name)
select s.id, sub.name
from public.schools s
cross join (
  values
    ('Mathematics'),
    ('Science'),
    ('English'),
    ('Tamil'),
    ('Social Science'),
    ('Physics'),
    ('Chemistry'),
    ('Biology'),
    ('Computer Science'),
    ('Commerce'),
    ('Accountancy'),
    ('General Study')
) as sub(name)
where s.name = 'Vivekananda Higher Secondary School'
on conflict (school_id, name) do nothing;
