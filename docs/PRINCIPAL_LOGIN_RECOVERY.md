# RISEUP – VHSS | Principal Login Recovery

This project uses the existing Supabase project and existing Auth identity. The browser configuration in `js/config.js` already points to:

- Project URL: `https://ayaieihxudjmjpmbncik.supabase.co`
- Browser key: the supplied `sb_publishable_...` key (publishable key only)

Never put a service-role/secret key or the bootstrap secret in frontend files, screenshots, Git, or chat.

## Why the Principal login can fail

Principal sign-in requires BOTH:
1. An Auth user with the Principal's email and password.
2. A matching `public.profiles` row whose `id` equals that Auth user's UUID, `role = 'principal'`, `is_active = true`, and `school_id` points to Vivekananda Higher Secondary School.

The earlier project checks showed no Principal profile row. In that case, Auth may accept the email/password but the portal correctly rejects the user because the school role profile is missing. The one-time recovery function below repairs the Auth/profile pairing for the allowlisted Principal email; it does not create a second Principal if another Principal profile already exists.

## 1. Verify the current records

Run this read-only SQL in Supabase SQL Editor:

```sql
select id, name, timezone, pilot_capacity
from public.schools
where name = 'Vivekananda Higher Secondary School';

select p.id, p.school_id, p.role, p.display_name, p.is_active, u.email
from public.profiles p
join auth.users u on u.id = p.id
where lower(u.email) = 'novaadigitalhub@gmail.com';

select p.id, p.school_id, p.role, p.display_name, p.is_active, u.email
from public.profiles p
join auth.users u on u.id = p.id
where p.role = 'principal';
```

Expected: one school row, and exactly one matching Principal profile for the authorised Principal email. Do not manually insert a made-up UUID into `profiles`.

## 2. Confirm required database grants

The project includes migrations `005_edge_function_privileges.sql`, `007_rls_and_grants.sql`, and `008_second_pass_enhancements.sql`. If these have already been applied successfully, do not rerun earlier schema migrations unnecessarily. If the earlier `permission denied for table schools` error still appears, rerun the relevant grant statements from `005`, `007`, and `008` in SQL Editor; they are idempotent. Keep RLS enabled.

## 3. Deploy the one-time recovery function

From the project folder:

```powershell
npx.cmd supabase link --project-ref ayaieihxudjmjpmbncik
npx.cmd supabase functions deploy bootstrap-principal
```

In Supabase Dashboard → Edge Functions → `bootstrap-principal` → Settings, temporarily turn **Verify JWT** OFF for this one-time private-secret endpoint. Save the setting.

In Edge Function Secrets, ensure these server-side values exist:
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY` (server-only; never paste it into the website)
- `PRINCIPAL_BOOTSTRAP_SECRET` (a long, random, one-time secret you create privately)

The recovery function only accepts `novaadigitalhub@gmail.com`. It uses the existing Auth user if present, resets its password to the new password you enter privately, and creates/repairs the matching Principal profile. It refuses to take over an account already assigned to another role/school or create a second Principal.

## 4. Invoke privately from PowerShell

Use PowerShell in the project folder. This script prompts securely; do not type the secret or password directly into a command line and do not send either value in chat.

```powershell
$bootstrapSecure = Read-Host "Enter PRINCIPAL_BOOTSTRAP_SECRET" -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($bootstrapSecure)
try { $bootstrapPlain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }

$passwordSecure = Read-Host "Create a NEW Principal password (12+ characters)" -AsSecureString
$ptr2 = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($passwordSecure)
try { $passwordPlain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr2) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr2) }

$payload = @{
  bootstrap_secret = $bootstrapPlain
  email = "novaadigitalhub@gmail.com"
  password = $passwordPlain
  display_name = "vijayasarathi"
} | ConvertTo-Json

Invoke-RestMethod `
  -Method Post `
  -Uri "https://ayaieihxudjmjpmbncik.supabase.co/functions/v1/bootstrap-principal" `
  -ContentType "application/json" `
  -Headers @{ apikey = "sb_publishable_QOn35k5yZBJtm58iDgzquw_Hd4H1Vji" } `
  -Body $payload

Remove-Variable bootstrapPlain, passwordPlain, payload, bootstrapSecure, passwordSecure -ErrorAction SilentlyContinue
```

The expected success response says the Principal account is ready. If it fails, open Supabase → Edge Functions → `bootstrap-principal` → Logs and inspect the error. Do not share secrets or password values.

## 5. Immediately close the recovery endpoint

After success:
1. Delete the `PRINCIPAL_BOOTSTRAP_SECRET` from Edge Function Secrets.
2. Delete the `bootstrap-principal` Edge Function from the Supabase Dashboard, or run `npx.cmd supabase functions delete bootstrap-principal --project-ref ayaieihxudjmjpmbncik` if supported by the installed CLI.
3. Re-enable JWT verification for any remaining public-facing functions that require it; do not leave the one-time bootstrap endpoint deployed.
4. Sign in at `/principal/login.html` using `novaadigitalhub@gmail.com` and the new password.

## 6. Deploy the normal application functions

Deploy only the application functions that changed or are not yet deployed:

```powershell
npx.cmd supabase functions deploy student-register
npx.cmd supabase functions deploy student-login
npx.cmd supabase functions deploy approve-registration
npx.cmd supabase functions deploy student-activity
npx.cmd supabase functions deploy principal-admin
```

The bootstrap function is not part of normal production operation.

## 7. Important verification

The ZIP can be source-audited, but a local ZIP edit cannot directly change your live Supabase database or deploy functions. After applying the steps above, verify:
- Principal login succeeds.
- Principal dashboard loads school, registrations, students, classes, sessions, notifications, and audit logs.
- Approving a test registration updates both the request and student enrollment.
- Student can log in only after approval.
- A check-in and study session appear in the Principal reports after refresh.

If the dashboard shows a database warning, inspect the browser console and Supabase logs. Do not disable RLS as a workaround.
