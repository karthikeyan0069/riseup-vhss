-- RISEUP - VHSS | Phase 2 manual-verification registration
-- Students may submit the roll number and class they believe are correct.
-- Principal verifies the request manually and assigns the exact section/class_id.
-- No real student data is inserted by this migration.

create table if not exists public.registration_requests (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete restrict,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  class_number smallint not null check (class_number in (9,10,11,12)),
  roll_number text not null check (roll_number ~ '^[0-9]{1,6}$'),
  approval_status text not null default 'pending'
    check (approval_status in ('pending','approved','rejected')),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  assigned_class_id uuid references public.classes(id) on delete restrict,
  created_at timestamptz not null default now(),
  -- A submitted roll number can have only one account per school/class.
  unique (school_id, class_number, roll_number)
);

create index if not exists idx_registration_requests_pending
  on public.registration_requests(school_id, approval_status, created_at desc);

alter table public.registration_requests enable row level security;

-- Intentionally no policies yet. Trusted Edge Functions and reviewed admin
-- policies will provide access. Never disable RLS to make the client work.
