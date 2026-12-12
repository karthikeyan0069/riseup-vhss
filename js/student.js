import { supabase } from "../js/supabase.js";
import {
  escapeHtml,
  readFunctionError,
  getTodayIST,
  getPastDateIST,
  formatISTDate,
  formatISTTime,
  formatISTWeekday,
  formatDuration,
  formatClockTimer,
  computeEffectiveWakeStatus,
  wakeStatusBadge,
  studyStatusBadge,
  showToast,
  renderBarChart,
} from "../js/utils.js";
import {
  registerServiceWorker,
  getNotificationSupport,
  requestNotificationPermission,
  getMorningReminderStatus,
  startMorningReminderWatcher,
} from "../js/notifications.js";

const QUOTES = [
  "Small steps. Big results.",
  "Discipline creates success.",
  "Your future starts this morning.",
  "Consistency beats motivation.",
  "Show up before the sun, and own your day.",
];

let state = {
  user: null,
  profile: null,
  enrollment: null,
  school: null,
  todaySession: null,
  openSegment: null,
  todaySegments: [],
  subjects: [],
  history: [],
  goalMinutes: 60,
  notifications: [],
  timerInterval: null,
  reminderWatcher: null,
};

// Navigation & Sidebar
const sidebar = document.querySelector("#sidebar");
const backdrop = document.querySelector("#sidebar-backdrop");
document.querySelector("#menu-toggle").addEventListener("click", () => {
  sidebar.classList.toggle("open");
  backdrop.classList.toggle("open");
});
backdrop.addEventListener("click", () => {
  sidebar.classList.remove("open");
  backdrop.classList.remove("open");
});

document.querySelectorAll(".nav-item[data-section]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const sec = btn.dataset.section;
    document.querySelectorAll(".nav-item[data-section]").forEach((b) =>
      b.classList.toggle("active", b === btn),
    );
    document.querySelectorAll(".page-section").forEach((el) => {
      el.hidden = el.id !== `sec-${sec}`;
    });
    document.querySelector("#page-title").textContent = btn.textContent.trim();
    sidebar.classList.remove("open");
    backdrop.classList.remove("open");
  });
});

function updateClock() {
  const now = new Date();
  document.querySelector("#ist-clock").textContent =
    `${now.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: true })} IST`;
}
setInterval(updateClock, 15000);
updateClock();

supabase.auth.onAuthStateChange((event) => {
  if (event === "SIGNED_OUT") location.href = "../login.html";
});

async function guard() {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    location.href = "../login.html";
    return false;
  }

  const { data: profile, error: profErr } = await supabase
    .from("profiles")
    .select("id, school_id, display_name, role, is_active")
    .eq("id", user.id)
    .maybeSingle();

  if (profErr || !profile || profile.role !== "student" || !profile.is_active) {
    await supabase.auth.signOut();
    location.href = "../login.html";
    return false;
  }

  const { data: enrollment, error: enrErr } = await supabase
    .from("student_enrollments")
    .select("id, roll_number, approval_status, approved_at, class_id, classes(class_number, section)")
    .eq("user_id", user.id)
    .maybeSingle();

  if (enrErr || !enrollment || enrollment.approval_status !== "approved") {
    await supabase.auth.signOut();
    location.href = "../login.html";
    return false;
  }

  const { data: school } = await supabase
    .from("schools")
    .select("id, name, default_wake_time, reporting_deadline")
    .eq("id", profile.school_id)
    .maybeSingle();

  state.user = user;
  state.profile = profile;
  state.enrollment = enrollment;
  state.school = school || { default_wake_time: "04:30:00", reporting_deadline: "07:00:00" };
  return true;
}

function computeStreak(historyRows) {
  const today = getTodayIST();
  const byDate = new Map(historyRows.map((r) => [r.school_date, r]));
  let streak = 0;
  let startOffset = 0;

  // If today is not yet checked in, check streak up to yesterday
  const todayRow = byDate.get(today);
  if (!todayRow || !["confirmed", "late"].includes(todayRow.wake_status)) {
    startOffset = 1;
  }

  for (let i = startOffset; i < 60; i++) {
    const d = getPastDateIST(i);
    const row = byDate.get(d);
    if (row && ["confirmed", "late"].includes(row.wake_status)) {
      streak++;
    } else {
      break;
    }
  }
  return streak;
}

function getLiveElapsedSeconds() {
  const base = state.todaySession?.total_study_seconds || 0;
  if (state.todaySession?.study_status === "in_progress" && state.openSegment?.started_at) {
    const startedMs = new Date(state.openSegment.started_at).getTime();
    const extra = Math.max(0, Math.floor((Date.now() - startedMs) / 1000));
    return base + extra;
  }
  return base;
}

function updateTimerDisplay() {
  const secs = getLiveElapsedSeconds();
  const formatted = formatClockTimer(secs);
  document.querySelector("#home-timer-display").textContent = formatted;
  document.querySelector("#full-timer-display").textContent = formatted;
  document.querySelector("#kpi-today-study").textContent = formatDuration(secs);

  const goalSecs = state.goalMinutes * 60;
  const pct = Math.min(100, Math.round((secs / goalSecs) * 100));
  document.querySelector("#goal-progress-text").textContent =
    `${Math.floor(secs / 60)}m / ${state.goalMinutes}m completed today`;
  document.querySelector("#goal-pct-badge").textContent = `${pct}%`;
  document.querySelector("#goal-progress-bar").style.width = `${pct}%`;
}

function startTimerTicker() {
  if (state.timerInterval) clearInterval(state.timerInterval);
  updateTimerDisplay();
  if (state.todaySession?.study_status === "in_progress") {
    state.timerInterval = setInterval(updateTimerDisplay, 1000);
  }
}

function renderDashboard() {
  const name = state.profile.display_name || "Student";
  const cls = state.enrollment.classes;
  const classLabel = cls ? `Class ${cls.class_number}-${cls.section}` : "Class";
  const today = getTodayIST();
  const deadline = state.school.reporting_deadline || "07:00:00";

  document.querySelector("#sidebar-student-name").textContent = name;
  document.querySelector("#student-meta").textContent =
    `${classLabel} · Roll ${state.enrollment.roll_number} · ${formatISTWeekday()}, ${formatISTDate(today)}`;
  document.querySelector("#greeting").textContent = `Good morning, ${name}`;
  document.querySelector("#today-date-label").textContent =
    `${formatISTWeekday().toUpperCase()} · ${formatISTDate(today).toUpperCase()}`;

  const quoteIdx = new Date().getDate() % QUOTES.length;
  document.querySelector("#motivation-quote").textContent = QUOTES[quoteIdx];

  // Wake status
  const wakeStatus = computeEffectiveWakeStatus(state.todaySession, today, deadline);
  const wakeBadgeHtml = wakeStatusBadge(wakeStatus);
  document.querySelector("#home-wake-badge").innerHTML = wakeBadgeHtml;
  document.querySelector("#checkin-wake-badge").innerHTML = wakeBadgeHtml;

  const isCheckedIn = wakeStatus === "confirmed" || wakeStatus === "late";
  const wakeTimeStr = state.todaySession?.wake_confirmed_at
    ? `Confirmed at ${formatISTTime(state.todaySession.wake_confirmed_at)} IST`
    : wakeStatus === "missed"
      ? "Reporting deadline (7:00 AM IST) has passed."
      : "Not checked in yet today.";

  document.querySelector("#home-wake-detail").textContent = wakeTimeStr;
  document.querySelector("#checkin-detail").textContent = wakeTimeStr;
  document.querySelector("#wake-time-label").textContent = isCheckedIn ? wakeTimeStr : "";
  const remBanner = document.querySelector("#inapp-reminder-banner");
  if (remBanner) remBanner.textContent = getMorningReminderStatus(wakeStatus, state.school.default_wake_time, deadline).text;

  [document.querySelector("#awake-btn"), document.querySelector("#awake-btn-2")].forEach((btn) => {
    btn.disabled = isCheckedIn;
    btn.textContent = isCheckedIn ? "CHECKED IN TODAY" : "I'M AWAKE";
  });

  // Study status & controls
  const studyStatus = state.todaySession?.study_status || "not_started";
  const studyBadge = studyStatusBadge(studyStatus);
  document.querySelector("#home-study-badge").innerHTML = studyBadge;
  document.querySelector("#timer-study-badge").innerHTML = studyBadge;

  const isIdle = studyStatus === "not_started" || studyStatus === "completed";
  const isRunning = studyStatus === "in_progress";
  const isPaused = studyStatus === "paused";

  document.querySelector("#home-start-btn").hidden = !isIdle;
  document.querySelector("#timer-start-btn").hidden = !isIdle;
  document.querySelector("#home-pause-btn").hidden = !isRunning;
  document.querySelector("#timer-pause-btn").hidden = !isRunning;
  document.querySelector("#home-resume-btn").hidden = !isPaused;
  document.querySelector("#timer-resume-btn").hidden = !isPaused;
  document.querySelector("#home-stop-btn").hidden = !(isRunning || isPaused);
  document.querySelector("#timer-stop-btn").hidden = !(isRunning || isPaused);

  // KPIs & Streak
  const streak = computeStreak(state.history);
  document.querySelector("#streak-count").textContent = `${streak} day${streak === 1 ? "" : "s"}`;
  document.querySelector("#prog-streak").textContent = `${streak} day${streak === 1 ? "" : "s"}`;
  document.querySelector("#kpi-sessions").textContent = state.todaySession?.completed_sessions || 0;
  document.querySelector("#kpi-goal-sub").textContent = `Goal: ${state.goalMinutes}m`;

  const last7Dates = [];
  for (let i = 6; i >= 0; i--) last7Dates.push(getPastDateIST(i));
  const histMap = new Map(state.history.map((r) => [r.school_date, r]));

  let weekSecs = 0;
  let weekCheckins = 0;
  const chartItems = last7Dates.map((d) => {
    const row = histMap.get(d);
    const secs = d === today ? getLiveElapsedSeconds() : (row?.total_study_seconds || 0);
    weekSecs += secs;
    const effWake = computeEffectiveWakeStatus(row, d, deadline);
    if (effWake === "confirmed" || effWake === "late") weekCheckins++;
    const mins = Math.round(secs / 60);
    const lbl = new Date(`${d}T00:00:00+05:30`).toLocaleDateString("en-IN", {
      timeZone: "Asia/Kolkata",
      weekday: "short",
    });
    return { label: lbl, value: mins, displayValue: `${mins}m` };
  });

  document.querySelector("#kpi-week-study").textContent = formatDuration(weekSecs);
  document.querySelector("#kpi-consistency").textContent = `${weekCheckins}/7`;

  renderBarChart(document.querySelector("#home-weekly-chart"), chartItems, {
    minMax: state.goalMinutes,
    ariaLabel: "7-day study duration in minutes",
  });
  renderBarChart(document.querySelector("#progress-chart"), chartItems, {
    minMax: state.goalMinutes,
    ariaLabel: "7-day study duration in minutes",
    color: "#16835D",
  });

  // 30-day stats
  const total30Checkins = state.history.filter((r) => ["confirmed", "late"].includes(r.wake_status)).length;
  const total30Secs = state.history.reduce((sum, r) => sum + (r.total_study_seconds || 0), 0);
  document.querySelector("#prog-30d-checkins").textContent = total30Checkins;
  document.querySelector("#prog-30d-study").textContent = formatDuration(total30Secs);

  // Today segments table
  const segBody = document.querySelector("#today-segments-body");
  if (!state.todaySegments.length) {
    segBody.innerHTML = '<tr><td colspan="4" class="muted">No study segments recorded today.</td></tr>';
  } else {
    segBody.innerHTML = state.todaySegments.map((seg) => {
      const subName = seg.subjects?.name || "General Study";
      const dur = seg.ended_at
        ? formatDuration(seg.active_seconds || 0)
        : "In progress…";
      return `
        <tr>
          <td><strong>${escapeHtml(subName)}</strong></td>
          <td>${escapeHtml(formatISTTime(seg.started_at))}</td>
          <td>${seg.ended_at ? escapeHtml(formatISTTime(seg.ended_at)) : '<span class="badge badge-info">Active</span>'}</td>
          <td>${escapeHtml(dur)}</td>
        </tr>`;
    }).join("");
  }

  // History table
  const histBody = document.querySelector("#history-body");
  if (!state.history.length) {
    histBody.innerHTML = '<tr><td colspan="6" class="muted">No morning or study history yet.</td></tr>';
  } else {
    histBody.innerHTML = state.history.map((row) => {
      const effWake = computeEffectiveWakeStatus(row, row.school_date, deadline);
      return `
        <tr>
          <td><strong>${escapeHtml(formatISTDate(row.school_date))}</strong></td>
          <td>${wakeStatusBadge(effWake)}</td>
          <td>${row.wake_confirmed_at ? escapeHtml(formatISTTime(row.wake_confirmed_at)) : "—"}</td>
          <td>${studyStatusBadge(row.study_status)}</td>
          <td>${escapeHtml(row.completed_sessions || 0)}</td>
          <td><strong>${escapeHtml(formatDuration(row.total_study_seconds || 0))}</strong></td>
        </tr>`;
    }).join("");
  }

  // Profile
  document.querySelector("#prof-name").textContent = name;
  document.querySelector("#prof-roll").textContent = state.enrollment.roll_number;
  document.querySelector("#prof-class").textContent = classLabel;
  document.querySelector("#prof-approved-at").textContent = formatISTDate(state.enrollment.approved_at);
  document.querySelector("#goal-minutes-input").value = state.goalMinutes;

  const notifEl = document.querySelector("#student-notifs-list");
  if (notifEl) {
    notifEl.innerHTML = state.notifications.length
      ? state.notifications.map((n) => `
          <div style="padding:10px 0;border-bottom:1px solid var(--line-soft)">
            <strong style="font-size:13px">${escapeHtml(n.title)}</strong>
            <p class="muted" style="margin:3px 0 0">${escapeHtml(n.body)}</p>
          </div>`).join("")
      : '<div class="empty-state">No official school announcements yet.</div>';
  }
  startTimerTicker();
}

async function loadData() {
  const today = getTodayIST();
  const since30 = getPastDateIST(29);

  const [sessionsRes, subjectsRes, goalRes, notifRes] = await Promise.all([
    supabase
      .from("morning_sessions")
      .select("*")
      .eq("student_id", state.enrollment.id)
      .gte("school_date", since30)
      .order("school_date", { ascending: false }),
    supabase
      .from("subjects")
      .select("id, name")
      .eq("school_id", state.profile.school_id)
      .eq("is_active", true)
      .order("name"),
    supabase
      .from("student_goals")
      .select("daily_study_minutes")
      .eq("student_id", state.enrollment.id)
      .maybeSingle(),
    supabase.from("notifications").select("id, title, body, created_at").eq("recipient_id", state.user.id).order("created_at", { ascending: false }).limit(10),
  ]);

  state.history = sessionsRes.data || [];
  state.todaySession = state.history.find((s) => s.school_date === today) || null;
  state.subjects = subjectsRes.data || [];
  state.goalMinutes = goalRes.data?.daily_study_minutes || 60;
  state.notifications = notifRes.data || [];

  // Populate subjects select
  const sel = document.querySelector("#subject-select");
  const prev = sel.value;
  sel.innerHTML = '<option value="">General Study</option>' +
    state.subjects.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join("");
  if (prev) sel.value = prev;

  if (state.todaySession) {
    const { data: segs } = await supabase
      .from("study_segments")
      .select("id, started_at, ended_at, active_seconds, subject_id, subjects(name)")
      .eq("session_id", state.todaySession.id)
      .order("started_at", { ascending: false });

    state.todaySegments = segs || [];
    state.openSegment = state.todaySegments.find((s) => !s.ended_at) || null;
  } else {
    state.todaySegments = [];
    state.openSegment = null;
  }

  renderDashboard();
}

async function invokeActivity(action, extra = {}) {
  const subjectId = document.querySelector("#subject-select")?.value || null;
  const { data, error } = await supabase.functions.invoke("student-activity", {
    body: {
      action,
      subject_id: subjectId || null,
      idempotency_key: crypto.randomUUID(),
      ...extra,
    },
  });

  if (error) {
    const msg = await readFunctionError(error, data);
    showToast(msg, "error");
    return false;
  }
  showToast(data?.message || "Saved.", "success");
  await loadData();
  return true;
}

// Button handlers
async function handleAwake(btn) {
  btn.disabled = true;
  const ok = await invokeActivity("wake_checkin");
  if (!ok) btn.disabled = false;
}
document.querySelector("#awake-btn").addEventListener("click", (e) => handleAwake(e.currentTarget));
document.querySelector("#awake-btn-2").addEventListener("click", (e) => handleAwake(e.currentTarget));

[document.querySelector("#home-start-btn"), document.querySelector("#timer-start-btn")].forEach((b) =>
  b.addEventListener("click", () => invokeActivity("study_start")),
);
[document.querySelector("#home-pause-btn"), document.querySelector("#timer-pause-btn")].forEach((b) =>
  b.addEventListener("click", () => invokeActivity("study_pause")),
);
[document.querySelector("#home-resume-btn"), document.querySelector("#timer-resume-btn")].forEach((b) =>
  b.addEventListener("click", () => invokeActivity("study_resume")),
);
[document.querySelector("#home-stop-btn"), document.querySelector("#timer-stop-btn")].forEach((b) =>
  b.addEventListener("click", () => invokeActivity("study_stop")),
);

document.querySelector("#goal-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const minutes = Number(document.querySelector("#goal-minutes-input").value);
  await invokeActivity("update_goal", { daily_study_minutes: minutes });
});

// Notifications
function updateNotifUI() {
  const { supported, permission } = getNotificationSupport();
  const txt = document.querySelector("#notif-status-text");
  if (!supported) {
    txt.textContent = "Not supported in this browser.";
    document.querySelector("#enable-notif-btn").disabled = true;
  } else if (permission === "granted") {
    txt.textContent = "Enabled for open browser sessions.";
  } else if (permission === "denied") {
    txt.textContent = "Blocked in browser settings.";
  } else {
    txt.textContent = "Not enabled yet.";
  }
}

document.querySelector("#enable-notif-btn").addEventListener("click", async () => {
  const res = await requestNotificationPermission();
  showToast(res.message, res.ok ? "success" : "warning");
  updateNotifUI();
});

document.querySelector("#refresh-btn").addEventListener("click", loadData);
document.querySelector("#logout").addEventListener("click", async () => {
  await supabase.auth.signOut();
  location.href = "../login.html";
});

// Initialize
registerServiceWorker("../sw.js");
updateNotifUI();
if (await guard()) {
  await loadData();
  state.reminderWatcher = startMorningReminderWatcher(
    () => computeEffectiveWakeStatus(state.todaySession, getTodayIST(), state.school.reporting_deadline || "07:00:00"),
    state.school.default_wake_time || "04:30",
    state.school.reporting_deadline || "07:00",
  );
}
