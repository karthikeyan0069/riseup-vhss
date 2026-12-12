# RISEUP – VHSS | Deployment & Database Setup Guide

## 1. Prerequisites

The project includes `supabase/config.toml` for the Supabase CLI and is configured for the existing project ref `ayaieihxudjmjpmbncik`. Run CLI commands from the `RISEUP-VHSS` folder.
- Existing Supabase project (preserves all production records and Principal account).
- Supabase CLI installed locally.
- Static hosting (Vercel, Netlify, Cloudflare Pages, Nginx, or local Python HTTP server).

## 2. Database Setup (Safe Incremental SQL Migration Order)
Run in **Supabase SQL Editor** in this exact order (skip superseded `002_student_registration.sql`):
1. `database/001_phase1_schema.sql`
2. `database/003_manual_registration.sql`
3. `database/004_rls_and_admin.sql`
4. `database/005_edge_function_privileges.sql`
5. `database/006_full_platform_schema.sql`
6. `database/007_rls_and_grants.sql`
7. `database/008_second_pass_enhancements.sql`

> **Why `008_second_pass_enhancements.sql` is critical:** It adds `rejection_reason` to `registration_requests`, adds Principal read policies for `notifications`, and explicitly grants schema usage and table-level privileges to `authenticated` (gated by RLS) and `service_role` (Edge Functions), resolving `"permission denied for table schools"` errors.

Verify RLS is enabled on all tables:
```sql
select tablename, rowsecurity
from pg_tables
where schemaname = 'public'
order by tablename;
```

## 3. Environment Variables & Secrets
### Frontend (`js/config.js`)
Copy `js/config.example.js` to `js/config.js`:
- `SUPABASE_URL`: `https://<PROJECT_REF>.supabase.co`
- `SUPABASE_PUBLISHABLE_KEY`: Your Supabase publishable/anon key.
> Never place `SUPABASE_SERVICE_ROLE_KEY` or `PRINCIPAL_BOOTSTRAP_SECRET` in frontend files.

### Supabase Edge Function Secrets (Server-only)
```bash
supabase login
supabase link --project-ref <YOUR_PROJECT_REF>
supabase secrets set SUPABASE_URL=https://<YOUR_PROJECT_REF>.supabase.co
supabase secrets set SUPABASE_ANON_KEY=<YOUR_ANON_KEY>
supabase secrets set SUPABASE_SERVICE_ROLE_KEY=<YOUR_SERVICE_ROLE_KEY>
```

## 4. Deploy All Edge Functions
```bash
supabase functions deploy student-register
supabase functions deploy student-login
supabase functions deploy approve-registration
supabase functions deploy student-activity
supabase functions deploy principal-admin
```
*(Deploy `bootstrap-principal` only for the one-time Principal account recovery described in `PRINCIPAL_LOGIN_RECOVERY.md`; delete it and remove its secret immediately after use.)*

## 5. Portal URLs
- Landing Page: `/index.html`
- Student Registration: `/register.html`
- Student & Teacher Login: `/login.html`
- **Dedicated Principal Login**: `/principal/login.html`
- Principal Dashboard: `/principal/dashboard.html`
- Teacher Dashboard: `/teacher/dashboard.html`
- Student Dashboard: `/student/dashboard.html`

## 6. Morning Reminders Limitation
Browser and PWA notifications work while the browser or installed PWA is open. A standard web browser cannot guarantee an alarm will ring when the browser is completely closed or the device is powered off. A native Android companion app (`AlarmManager` / `WorkManager`) is required for guaranteed offline background alarms.
