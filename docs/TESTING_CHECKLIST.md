# RISEUP – VHSS | End-to-End Testing Checklist

Run these scenarios against your deployed Supabase project after applying migrations `001`–`008` and deploying all Edge Functions.

## 1. Principal Portal & Authentication
- [ ] Open `/principal/login.html` and sign in with the existing authorized Principal email & password.
- [ ] Refresh `/principal/dashboard.html` — confirm session persists and all 11 Overview KPI cards load from real database counts.
- [ ] Attempt to sign in to `/principal/login.html` with a Student or Teacher account — confirm access is denied and user is signed out.
- [ ] Attempt to open `/principal/dashboard.html` while signed out — confirm redirect to `/principal/login.html?reason=expired`.
- [ ] Sign out from Profile & Logout — confirm clean redirect to `/principal/login.html?reason=signed_out`.

## 2. Student Registration, Approval & Rejection
- [ ] Register a new student at `/register.html` with a leading-zero roll number (e.g. `0071`), Class `10`, and 8+ character password.
- [ ] Confirm the request appears in **Principal Dashboard → Student Registrations** with roll number `0071` preserved as text.
- [ ] Attempt to log in as the pending student at `/login.html` — confirm login is blocked with pending status message.
- [ ] In Principal Dashboard, click **View** to inspect request details, then **Verify & Approve** with verified name and section (e.g. `A`).
- [ ] Confirm the student moves to **Student Management**, **Audit Logs** records `registration_approved`, and welcome notification is created.
- [ ] Submit a second test request and click **Reject** with a rejection reason — confirm status becomes `rejected`, reason is retained in history, and student cannot log in.

## 3. Student Morning Check-in & Study Monitoring
- [ ] Log in as the approved student (`0071`, Class `10`, password) at `/login.html`.
- [ ] Confirm Student Dashboard displays verified name, roll `0071`, class, and current IST date.
- [ ] Tap **I'M AWAKE** — confirm server timestamp is saved (`confirmed` before 7:00 AM IST, `late` after 7:00 AM IST) and duplicate check-in is prevented.
- [ ] Tap **START STUDYING**, wait 10+ seconds, refresh the page — confirm timer resumes from server timestamp without losing progress.
- [ ] Test **PAUSE**, **RESUME**, and **STOP STUDYING** — confirm duration is saved in `morning_sessions` and `student_daily_summaries`.

## 4. Principal Monitoring, Reports, Notifications & Exports
- [ ] Confirm Principal **Overview**, **Daily Wake-up Reports**, **Study Monitoring**, **Class-wise Reports**, **Daily Attendance**, and **Weekly Analytics** reflect the student's real check-in and study session.
- [ ] Filter reports by date and class — confirm missing students appear as `Missed` / `Not Checked In` (never fabricated).
- [ ] Export CSV and Print/PDF reports — confirm downloaded CSV matches database records.
- [ ] Send an announcement from **Principal Dashboard → Notifications** — confirm it appears in Student Dashboard announcements.

## 5. Teacher Portal & RLS Security
- [ ] Create a Teacher account in **Principal Dashboard → Teacher Management** and assign one class (e.g. `10-A`).
- [ ] Log in as the Teacher at `/login.html` — confirm Teacher sees ONLY `10-A` students and cannot access Principal pages or unassigned classes.
- [ ] Confirm browser DevTools/network never exposes `service_role` keys or internal student auth emails.
