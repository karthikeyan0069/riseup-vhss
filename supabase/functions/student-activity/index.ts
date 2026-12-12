import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });

function getISTDateAndTime(date: Date) {
  const dateParts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const dMap = Object.fromEntries(dateParts.map((p) => [p.type, p.value]));
  const schoolDate = `${dMap.year}-${dMap.month}-${dMap.day}`;

  const timeParts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const tMap = Object.fromEntries(timeParts.map((p) => [p.type, p.value]));
  const hour = tMap.hour === "24" ? "00" : tMap.hour;
  const istTime = `${hour}:${tMap.minute}:${tMap.second}`;

  return { schoolDate, istTime };
}

function normalizeTimeStr(t: string | null | undefined, fallback: string) {
  if (!t) return fallback;
  const parts = String(t).split(":");
  if (parts.length === 2) return `${parts[0].padStart(2, "0")}:${parts[1].padStart(2, "0")}:00`;
  if (parts.length >= 3) return `${parts[0].padStart(2, "0")}:${parts[1].padStart(2, "0")}:${parts[2].slice(0, 2).padStart(2, "0")}`;
  return fallback;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ message: "Method not allowed." }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return reply({ message: "Please sign in again." }, 401);

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      return reply({ message: "Server configuration is incomplete." }, 500);
    }

    const caller = createClient(url, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: { user }, error: authError } = await caller.auth.getUser();
    if (authError || !user) {
      return reply({ message: "Your session expired. Please sign in again." }, 401);
    }

    const admin = createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: profile } = await admin
      .from("profiles")
      .select("id, school_id, role, is_active")
      .eq("id", user.id)
      .maybeSingle();

    if (!profile || profile.role !== "student" || !profile.is_active) {
      return reply({ message: "Active student account required." }, 403);
    }

    const { data: enrollment } = await admin
      .from("student_enrollments")
      .select("id, school_id, approval_status")
      .eq("user_id", user.id)
      .eq("school_id", profile.school_id)
      .maybeSingle();

    if (!enrollment || enrollment.approval_status !== "approved") {
      return reply({ message: "Your enrollment is not approved or is suspended." }, 403);
    }

    const body = await req.json();
    const action = String(body?.action ?? "");
    const subjectId = body?.subject_id ? String(body.subject_id) : null;
    const idempotencyKey = body?.idempotency_key && /^[0-9a-f-]{36}$/i.test(String(body.idempotency_key))
      ? String(body.idempotency_key)
      : crypto.randomUUID();

    const now = new Date();
    const nowIso = now.toISOString();
    const { schoolDate, istTime } = getISTDateAndTime(now);

    const { data: school } = await admin
      .from("schools")
      .select("reporting_deadline, default_wake_time")
      .eq("id", profile.school_id)
      .single();

    const deadlineStr = normalizeTimeStr(school?.reporting_deadline, "07:00:00");

    // Helper to fetch or create today's morning_session
    async function getOrCreateTodaySession() {
      const { data: existing } = await admin
        .from("morning_sessions")
        .select("*")
        .eq("student_id", enrollment!.id)
        .eq("school_date", schoolDate)
        .maybeSingle();

      if (existing) return existing;

      const { data: created, error: createErr } = await admin
        .from("morning_sessions")
        .insert({
          student_id: enrollment!.id,
          school_date: schoolDate,
          wake_status: "pending",
          study_status: "not_started",
          total_study_seconds: 0,
          completed_sessions: 0,
        })
        .select("*")
        .single();

      if (createErr) throw createErr;
      return created;
    }

    async function syncDailySummary(session: Record<string, unknown>) {
      await admin.from("student_daily_summaries").upsert(
        {
          school_id: profile!.school_id,
          student_id: enrollment!.id,
          summary_date: schoolDate,
          wakeup_status: session.wake_status,
          checkin_time: session.wake_confirmed_at ?? null,
          total_study_seconds: session.total_study_seconds ?? 0,
          completed_sessions: session.completed_sessions ?? 0,
        },
        { onConflict: "student_id,summary_date" },
      );
    }

    if (action === "wake_checkin") {
      const session = await getOrCreateTodaySession();

      if (session.wake_status === "confirmed" || session.wake_status === "late") {
        return reply({
          message: "You have already confirmed your morning wake-up today.",
          session,
          already_checked_in: true,
        }, 409);
      }

      const newWakeStatus = istTime <= deadlineStr ? "confirmed" : "late";

      const { data: updated, error: updateErr } = await admin
        .from("morning_sessions")
        .update({
          wake_status: newWakeStatus,
          wake_confirmed_at: nowIso,
        })
        .eq("id", session.id)
        .select("*")
        .single();

      if (updateErr || !updated) {
        return reply({ message: "Could not save morning check-in." }, 500);
      }

      await syncDailySummary(updated);

      await admin.from("audit_logs").insert({
        school_id: profile.school_id,
        actor_id: user.id,
        action: "morning_checkin",
        target_table: "morning_sessions",
        target_id: updated.id,
        metadata: { school_date: schoolDate, wake_status: newWakeStatus, ist_time: istTime },
      });

      return reply({
        message:
          newWakeStatus === "confirmed"
            ? "Good morning! Your wake-up check-in is recorded."
            : "Wake-up check-in recorded (after 7:00 AM reporting deadline).",
        session: updated,
      });
    }

    if (action === "study_start") {
      const session = await getOrCreateTodaySession();

      if (session.study_status === "in_progress") {
        return reply({ message: "A study session is already in progress.", session }, 409);
      }

      // Check for any dangling open segment
      const { data: openSeg } = await admin
        .from("study_segments")
        .select("id")
        .eq("session_id", session.id)
        .is("ended_at", null)
        .maybeSingle();

      if (openSeg) {
        return reply({ message: "An active study segment is already running.", session }, 409);
      }

      const { error: segErr } = await admin.from("study_segments").insert({
        session_id: session.id,
        subject_id: subjectId,
        started_at: nowIso,
      });

      if (segErr) {
        return reply({ message: "Could not start study segment." }, 500);
      }

      await admin.from("study_events").insert({
        session_id: session.id,
        event_type: "start",
        subject_id: subjectId,
        idempotency_key: idempotencyKey,
        occurred_at: nowIso,
        received_at: nowIso,
      });

      const { data: updated, error: upErr } = await admin
        .from("morning_sessions")
        .update({
          study_status: "in_progress",
          study_started_at: session.study_started_at || nowIso,
        })
        .eq("id", session.id)
        .select("*")
        .single();

      if (upErr || !updated) {
        return reply({ message: "Could not update study status." }, 500);
      }

      await syncDailySummary(updated);

      return reply({ message: "Study session started. Stay focused!", session: updated });
    }

    if (action === "study_pause") {
      const session = await getOrCreateTodaySession();
      if (session.study_status !== "in_progress") {
        return reply({ message: "No active study session to pause.", session }, 409);
      }

      const { data: openSeg } = await admin
        .from("study_segments")
        .select("id, started_at, subject_id")
        .eq("session_id", session.id)
        .is("ended_at", null)
        .maybeSingle();

      let addedSeconds = 0;
      if (openSeg) {
        const startMs = new Date(openSeg.started_at).getTime();
        addedSeconds = Math.max(0, Math.floor((now.getTime() - startMs) / 1000));
        await admin
          .from("study_segments")
          .update({ ended_at: nowIso, active_seconds: addedSeconds })
          .eq("id", openSeg.id);
      }

      const newTotal = (session.total_study_seconds || 0) + addedSeconds;

      await admin.from("study_events").insert({
        session_id: session.id,
        event_type: "pause",
        subject_id: openSeg?.subject_id || subjectId,
        idempotency_key: idempotencyKey,
        occurred_at: nowIso,
        received_at: nowIso,
      });

      const { data: updated, error: upErr } = await admin
        .from("morning_sessions")
        .update({
          study_status: "paused",
          total_study_seconds: newTotal,
        })
        .eq("id", session.id)
        .select("*")
        .single();

      if (upErr || !updated) {
        return reply({ message: "Could not pause study session." }, 500);
      }

      await syncDailySummary(updated);

      return reply({ message: "Study session paused.", session: updated });
    }

    if (action === "study_resume") {
      const session = await getOrCreateTodaySession();
      if (session.study_status !== "paused") {
        return reply({ message: "Study session is not paused.", session }, 409);
      }

      const { data: openSeg } = await admin
        .from("study_segments")
        .select("id")
        .eq("session_id", session.id)
        .is("ended_at", null)
        .maybeSingle();

      if (openSeg) {
        return reply({ message: "A study segment is already active.", session }, 409);
      }

      const { error: segErr } = await admin.from("study_segments").insert({
        session_id: session.id,
        subject_id: subjectId,
        started_at: nowIso,
      });

      if (segErr) {
        return reply({ message: "Could not resume study segment." }, 500);
      }

      await admin.from("study_events").insert({
        session_id: session.id,
        event_type: "resume",
        subject_id: subjectId,
        idempotency_key: idempotencyKey,
        occurred_at: nowIso,
        received_at: nowIso,
      });

      const { data: updated, error: upErr } = await admin
        .from("morning_sessions")
        .update({ study_status: "in_progress" })
        .eq("id", session.id)
        .select("*")
        .single();

      if (upErr || !updated) {
        return reply({ message: "Could not resume study session." }, 500);
      }

      await syncDailySummary(updated);

      return reply({ message: "Study session resumed.", session: updated });
    }

    if (action === "study_stop") {
      const session = await getOrCreateTodaySession();
      if (!["in_progress", "paused"].includes(session.study_status)) {
        return reply({ message: "No active or paused study session to stop.", session }, 409);
      }

      const { data: openSeg } = await admin
        .from("study_segments")
        .select("id, started_at, subject_id")
        .eq("session_id", session.id)
        .is("ended_at", null)
        .maybeSingle();

      let addedSeconds = 0;
      if (openSeg) {
        const startMs = new Date(openSeg.started_at).getTime();
        addedSeconds = Math.max(0, Math.floor((now.getTime() - startMs) / 1000));
        await admin
          .from("study_segments")
          .update({ ended_at: nowIso, active_seconds: addedSeconds })
          .eq("id", openSeg.id);
      }

      const newTotal = (session.total_study_seconds || 0) + addedSeconds;
      const newCompletedCount = (session.completed_sessions || 0) + 1;

      await admin.from("study_events").insert({
        session_id: session.id,
        event_type: "finish",
        subject_id: openSeg?.subject_id || subjectId,
        idempotency_key: idempotencyKey,
        occurred_at: nowIso,
        received_at: nowIso,
      });

      const { data: updated, error: upErr } = await admin
        .from("morning_sessions")
        .update({
          study_status: "completed",
          study_finished_at: nowIso,
          total_study_seconds: newTotal,
          completed_sessions: newCompletedCount,
        })
        .eq("id", session.id)
        .select("*")
        .single();

      if (upErr || !updated) {
        return reply({ message: "Could not finish study session." }, 500);
      }

      await syncDailySummary(updated);

      return reply({
        message: "Study session saved! Great work today.",
        session: updated,
      });
    }

    if (action === "update_goal") {
      const minutes = Number(body?.daily_study_minutes);
      const reminderEnabled = body?.reminder_enabled !== undefined ? Boolean(body.reminder_enabled) : true;

      if (!Number.isInteger(minutes) || minutes < 15 || minutes > 360) {
        return reply({ message: "Daily study goal must be between 15 and 360 minutes." }, 400);
      }

      const { error: goalErr } = await admin.from("student_goals").upsert(
        {
          school_id: profile.school_id,
          student_id: enrollment.id,
          daily_study_minutes: minutes,
          target_wake_time: school?.default_wake_time || "04:30",
        },
        { onConflict: "student_id" },
      );

      if (goalErr) {
        return reply({ message: "Could not update your study goal." }, 500);
      }

      await admin.from("alarm_schedules").upsert(
        {
          student_id: enrollment.id,
          wake_time: school?.default_wake_time || "04:30",
          timezone: "Asia/Kolkata",
          is_enabled: reminderEnabled,
        },
        { onConflict: "student_id" },
      );

      return reply({ message: "Personal preferences saved." });
    }

    return reply({ message: "Unsupported student action." }, 400);
  } catch (err) {
    console.error("STUDENT_ACTIVITY_ERROR:", err instanceof Error ? err.message : String(err));
    return reply({ message: "Action could not be completed. Please try again." }, 500);
  }
});
