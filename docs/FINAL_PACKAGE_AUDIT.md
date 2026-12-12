# RISEUP – VHSS | Final Package Audit

## Changes in this package
- Replaced the non-standard `supabase/config.jsonc` with the Supabase CLI-supported `supabase/config.toml`.
- Configured the CLI project reference as `ayaieihxudjmjpmbncik` (no secret keys are stored in this file).
- Kept the existing application UI, pages, modules, SQL migrations, and Edge Function source files.
- Kept the one-time Principal recovery instructions separate from normal production deployment.

## Static checks performed
- All 12 browser JavaScript files passed `node --check`.
- ZIP contents and archive integrity were checked after packaging.
- Frontend configuration contains only the project URL and publishable key.

## Must still be verified against the live Supabase project
A local package cannot modify or prove the state of the hosted database. Before launch:
1. Apply the SQL migrations in `docs/DEPLOYMENT.md` only after checking which migrations have already run. Do not blindly rerun old migrations against production.
2. Confirm Edge Function secrets exist server-side: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `SUPABASE_ANON_KEY` where required.
3. Deploy the five application functions listed in the deployment guide.
4. Recover/verify the authorised Principal account using `docs/PRINCIPAL_LOGIN_RECOVERY.md`.
5. Run every scenario in `docs/TESTING_CHECKLIST.md`.

## Important limitation
The website/PWA cannot guarantee a 4:30 AM alarm when the browser is fully closed or the device is powered off. A native Android companion app is needed for a guaranteed background alarm.
