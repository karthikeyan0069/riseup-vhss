-- RISEUP - VHSS | Phase 1 foundation
-- Run only in the dedicated RISEUP Supabase project after reviewing the migration.
create extension if not exists pgcrypto;

create table if not exists public.schools (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  timezone text not null default 'Asia/Kolkata',
  pilot_capacity integer not null default 100 check (pilot_capacity between 1 and 280),
  reporting_deadline time not null default '07:00',
  default_wake_time time not null default '04:30',
  created_at timestamptz not null default now()
);

insert into public.schools (name)
values ('Vivekananda Higher Secondary School')
on conflict (name) do nothing;

create table if not exists public.classes (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete restrict,
  class_number smallint not null check (class_number in (9,10,11,12)),
  section text not null,
  unique (school_id, class_number, section)
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  school_id uuid not null references public.schools(id) on delete restrict,
  role text not null check (role in ('principal','teacher','student')),
  display_name text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.student_enrollments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete restrict,
  user_id uuid unique references auth.users(id) on delete set null,
  class_id uuid not null references public.classes(id) on delete restrict,
  roll_number text not null,
  approval_status text not null default 'pending' check (approval_status in ('pending','approved','rejected','suspended')),
  approved_by uuid references public.profiles(id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (school_id, class_id, roll_number)
);

create table if not exists public.teacher_assignments (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  class_id uuid not null references public.classes(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (teacher_id, class_id)
);

create table if not exists public.alarm_schedules (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.student_enrollments(id) on delete cascade,
  wake_time time not null default '04:30',
  timezone text not null default 'Asia/Kolkata',
  is_enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (student_id)
);

create table if not exists public.morning_sessions (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.student_enrollments(id) on delete cascade,
  school_date date not null,
  alarm_status text not null default 'unknown' check (alarm_status in ('scheduled','delivered','failed','unknown')),
  wake_status text not null default 'pending' check (wake_status in ('pending','confirmed','late')),
  wake_confirmed_at timestamptz,
  study_status text not null default 'not_started' check (study_status in ('not_started','in_progress','paused','completed')),
  study_started_at timestamptz,
  study_finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (student_id, school_date)
);

create table if not exists public.subjects (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  name text not null,
  is_active boolean not null default true,
  unique (school_id, name)
);

create table if not exists public.study_events (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.morning_sessions(id) on delete cascade,
  event_type text not null check (event_type in ('start','pause','resume','finish')),
  subject_id uuid references public.subjects(id) on delete set null,
  idempotency_key uuid not null unique,
  occurred_at timestamptz not null default now(),
  received_at timestamptz not null default now(),
  sync_source text not null default 'online' check (sync_source in ('online','offline_sync'))
);

create table if not exists public.study_segments (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.morning_sessions(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete set null,
  started_at timestamptz not null,
  ended_at timestamptz,
  active_seconds integer check (active_seconds is null or active_seconds >= 0),
  created_at timestamptz not null default now(),
  check (ended_at is null or ended_at >= started_at)
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  body text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  target_table text not null,
  target_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_enrollments_class_status on public.student_enrollments(class_id, approval_status);
create index if not exists idx_sessions_date on public.morning_sessions(school_date);
create index if not exists idx_sessions_student_date on public.morning_sessions(student_id, school_date desc);
create index if not exists idx_events_session_time on public.study_events(session_id, occurred_at);
create index if not exists idx_segments_session on public.study_segments(session_id);
create index if not exists idx_notifications_recipient on public.notifications(recipient_id, created_at desc);

-- Enable RLS on all application tables. Policies are added in the next security migration
-- after trusted role/assignment helper functions and server-side approval workflows are installed.
alter table public.schools enable row level security;
alter table public.classes enable row level security;
alter table public.profiles enable row level security;
alter table public.student_enrollments enable row level security;
alter table public.teacher_assignments enable row level security;
alter table public.alarm_schedules enable row level security;
alter table public.morning_sessions enable row level security;
alter table public.subjects enable row level security;
alter table public.study_events enable row level security;
alter table public.study_segments enable row level security;
alter table public.notifications enable row level security;
alter table public.audit_logs enable row level security;

-- Intentionally no permissive policies yet: access is denied until 002_rls_policies.sql
-- is reviewed and applied. Do not disable RLS to make the app appear functional.
