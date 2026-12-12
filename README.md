# RISEUP – VHSS

**Wake Up. Show Up. Level Up.**  
Morning discipline and study monitoring platform for **Vivekananda Higher Secondary School** (Karur, Tamil Nadu, India).

## Features Included
- **Branded Public Pages**: Responsive landing, student registration, and dual-mode login (Student & Staff).
- **Student Registration & Verification**:
  - Numeric roll number (stored as text, preserving leading zeros such as `0071`), class `9–12`, and password.
  - Non-blocking pending requests so unverified or rejected submissions do not permanently block legitimate students.
  - Principal verification dialog with official student name and section assignment, plus duplicate approved enrollment prevention and pilot capacity enforcement.
- **Principal Dashboard**:
  - 10 live school-wide KPI cards, class participation chart, and pending verification queue.
  - Registrations table with status/class filters, Verify & Approve, and Reject actions.
  - Student management (search, filter, view history, suspend/reactivate, pagination).
  - Class management (Classes 9–12, sections, teacher assignments, daily participation).
  - Teacher provisioning (create accounts, assign classes, activate/deactivate).
  - Morning & Study monitoring for any selected IST date (including missed check-ins).
  - Daily, Weekly, Monthly, Class-wise, and School reports with CSV & Print/PDF export.
  - Audit logs viewer and School settings (`pilot_capacity`, `default_wake_time`, `reporting_deadline`).
- **Teacher Dashboard**:
  - Strictly scoped via Supabase RLS to Principal-assigned classes.
  - Overview, My Classes, Students (with individual 30-day history), Morning Monitoring, and CSV/PDF Study Reports.
- **Student Dashboard**:
  - Server-timestamped `"I'M AWAKE"` morning check-in (`Asia/Kolkata` timezone, 4:30 AM target, 7:00 AM reporting deadline, late & missed status handling, duplicate prevention).
  - Server-backed study timer (`START STUDYING`, `PAUSE`, `RESUME`, `STOP STUDYING`) with subject selection and crash/refresh recovery.
  - Daily goal progress, 7-day consistency chart, streak counter, 30-day history, and PWA/browser reminder setup.

## Setup & Deployment
Follow `docs/DEPLOYMENT.md`. The Supabase CLI configuration is `supabase/config.toml` and is linked to the existing hosted project.  
SQL migrations must be run in exact order: `001`, `003`, `004`, `005`, `006`, `007` (do not run superseded `002_student_registration.sql`).

## Security & Architecture
- Browser uses only `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` (`js/config.js`).
- `SUPABASE_SERVICE_ROLE_KEY` and `PRINCIPAL_BOOTSTRAP_SECRET` stay exclusively in Supabase Edge Function secrets.
- Row Level Security (RLS) is enabled on all tables, scoping students to their own records, teachers to assigned classes, and Principal to school-wide data.


## Principal login recovery

If the authorised Principal can authenticate but the portal reports a missing or invalid profile, follow `docs/PRINCIPAL_LOGIN_RECOVERY.md`. It explains the read-only database checks and the restricted one-time recovery function. Never place service-role keys or bootstrap secrets in frontend files.
