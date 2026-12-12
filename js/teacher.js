import { supabase } from "../js/supabase.js";
import {
  escapeHtml,
  getTodayIST,
  getPastDateIST,
  formatISTDate,
  formatISTTime,
  formatDuration,
  computeEffectiveWakeStatus,
  wakeStatusBadge,
  studyStatusBadge,
  exportToCSV,
  exportToPrintPDF,
  renderBarChart,
} from "../js/utils.js";

let state = {
  user: null,
  profile: null,
  school: null,
  assignedClasses: [],
  students: [],
  sessionsByDateStudent: new Map(),
  weeklyTotalsByStudent: new Map(),
  selectedClassId: null,
};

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

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("id, school_id, display_name, role, is_active")
    .eq("id", user.id)
    .maybeSingle();

  if (error || !profile || profile.role !== "teacher" || !profile.is_active) {
    await supabase.auth.signOut();
    location.href = "../login.html";
    return false;
  }

  const { data: school } = await supabase
    .from("schools")
    .select("id, reporting_deadline")
    .eq("id", profile.school_id)
    .maybeSingle();

  state.user = user;
  state.profile = profile;
  state.school = school || { reporting_deadline: "07:00:00" };
  return true;
}

async function loadData() {
  const today = getTodayIST();
  const since7 = getPastDateIST(6);

  const { data: assignRows } = await supabase
    .from("teacher_assignments")
    .select("class_id, classes(id, class_number, section)")
    .eq("teacher_id", state.user.id);

  state.assignedClasses = (assignRows || [])
    .map((r) => r.classes)
    .filter(Boolean)
    .sort((a, b) => a.class_number - b.class_number || a.section.localeCompare(b.section));

  const classIds = state.assignedClasses.map((c) => c.id);

  if (classIds.length === 0) {
    state.students = [];
    state.sessionsByDateStudent = new Map();
    state.weeklyTotalsByStudent = new Map();
    renderAll();
    return;
  }

  const { data: enrollRows } = await supabase
    .from("student_enrollments")
    .select("id, user_id, class_id, roll_number, approval_status, profiles!student_enrollments_user_id_fkey(display_name)")
    .in("class_id", classIds)
    .eq("approval_status", "approved")
    .order("roll_number");

  // Note: fallback if foreign key alias differs — fetch profiles separately via RLS
  let students = enrollRows || [];
  if (!students.length) {
    const { data: fallbackEnr } = await supabase
      .from("student_enrollments")
      .select("id, user_id, class_id, roll_number, approval_status")
      .in("class_id", classIds)
      .eq("approval_status", "approved")
      .order("roll_number");
    students = fallbackEnr || [];
  }

  const userIds = students.map((s) => s.user_id).filter(Boolean);
  let profileMap = new Map();
  if (userIds.length > 0) {
    const { data: profs } = await supabase
      .from("profiles")
      .select("id, display_name")
      .in("id", userIds);
    profileMap = new Map((profs || []).map((p) => [p.id, p.display_name]));
  }

  const classMap = new Map(state.assignedClasses.map((c) => [c.id, c]));
  state.students = students.map((s) => ({
    ...s,
    display_name: s.profiles?.display_name || profileMap.get(s.user_id) || "Student",
    class_label: classMap.get(s.class_id)
      ? `Class ${classMap.get(s.class_id).class_number}-${classMap.get(s.class_id).section}`
      : "—",
  }));

  const studentIds = state.students.map((s) => s.id);
  state.sessionsByDateStudent = new Map();
  state.weeklyTotalsByStudent = new Map();

  if (studentIds.length > 0) {
    const monitorDate = document.querySelector("#monitor-date").value || today;
    const reportDate = document.querySelector("#report-date").value || today;
    const minDate = [since7, monitorDate, reportDate].sort()[0];

    const { data: sessRows } = await supabase
      .from("morning_sessions")
      .select("*")
      .in("student_id", studentIds)
      .gte("school_date", minDate);

    for (const row of sessRows || []) {
      state.sessionsByDateStudent.set(`${row.school_date}_${row.student_id}`, row);
      if (row.school_date >= since7 && row.school_date <= today) {
        state.weeklyTotalsByStudent.set(
          row.student_id,
          (state.weeklyTotalsByStudent.get(row.student_id) || 0) + (row.total_study_seconds || 0),
        );
      }
    }
  }

  renderAll();
}

function populateClassSelects() {
  const opts = '<option value="">All assigned classes</option>' +
    state.assignedClasses.map((c) =>
      `<option value="${escapeHtml(c.id)}">Class ${escapeHtml(c.class_number)}-${escapeHtml(c.section)}</option>`,
    ).join("");

  ["#student-class-filter", "#monitor-class", "#report-class"].forEach((selId) => {
    const el = document.querySelector(selId);
    const prev = el.value;
    el.innerHTML = opts;
    if (prev) el.value = prev;
  });
}

function renderOverview() {
  const today = getTodayIST();
  const deadline = state.school.reporting_deadline || "07:00:00";

  let checkins = 0;
  let missed = 0;
  let studying = 0;
  let totalStudySecs = 0;

  for (const st of state.students) {
    const sess = state.sessionsByDateStudent.get(`${today}_${st.id}`);
    const effWake = computeEffectiveWakeStatus(sess, today, deadline);
    if (effWake === "confirmed" || effWake === "late") checkins++;
    if (effWake === "missed") missed++;
    if (sess && ["in_progress", "paused", "completed"].includes(sess.study_status)) studying++;
    totalStudySecs += sess?.total_study_seconds || 0;
  }

  document.querySelector("#kpi-classes").textContent = state.assignedClasses.length;
  document.querySelector("#kpi-students").textContent = state.students.length;
  document.querySelector("#kpi-checkins").textContent = checkins;
  document.querySelector("#kpi-missed").textContent = missed;
  document.querySelector("#kpi-studying").textContent = studying;
  document.querySelector("#kpi-study-time").textContent = formatDuration(totalStudySecs);

  const listEl = document.querySelector("#overview-classes-list");
  if (!state.assignedClasses.length) {
    listEl.innerHTML = '<div class="empty-state">No classes assigned yet. Ask the Principal to assign your classes.</div>';
    return;
  }

  listEl.innerHTML = state.assignedClasses.map((c) => {
    const clsStudents = state.students.filter((s) => s.class_id === c.id);
    let clsCheckins = 0;
    let clsStudy = 0;
    for (const st of clsStudents) {
      const sess = state.sessionsByDateStudent.get(`${today}_${st.id}`);
      const ew = computeEffectiveWakeStatus(sess, today, deadline);
      if (ew === "confirmed" || ew === "late") clsCheckins++;
      clsStudy += sess?.total_study_seconds || 0;
    }
    return `
      <div class="kpi-card">
        <span>Class ${escapeHtml(c.class_number)}-${escapeHtml(c.section)}</span>
        <strong>${clsCheckins} / ${clsStudents.length}</strong>
        <small>Checked in today · ${escapeHtml(formatDuration(clsStudy))} total study</small>
      </div>`;
  }).join("");
}

function renderMyClasses() {
  const grid = document.querySelector("#my-classes-grid");
  if (!state.assignedClasses.length) {
    grid.innerHTML = '<div class="empty-state">No classes assigned yet.</div>';
    document.querySelector("#class-detail-panel").hidden = true;
    return;
  }

  grid.innerHTML = state.assignedClasses.map((c) => {
    const count = state.students.filter((s) => s.class_id === c.id).length;
    const isSel = state.selectedClassId === c.id;
    return `
      <div class="kpi-card ${isSel ? "accent" : ""}" style="cursor:pointer" data-open-class="${escapeHtml(c.id)}">
        <span>Class ${escapeHtml(c.class_number)}-${escapeHtml(c.section)}</span>
        <strong>${count}</strong>
        <small>Click to view students</small>
      </div>`;
  }).join("");

  if (state.selectedClassId) {
    const cls = state.assignedClasses.find((c) => c.id === state.selectedClassId);
    if (!cls) return;
    const today = getTodayIST();
    const deadline = state.school.reporting_deadline || "07:00:00";
    const list = state.students.filter((s) => s.class_id === cls.id);

    document.querySelector("#class-detail-panel").hidden = false;
    document.querySelector("#class-detail-title").textContent = `Class ${cls.class_number}-${cls.section} (${list.length} students)`;

    const tbody = document.querySelector("#class-detail-body");
    tbody.innerHTML = list.length
      ? list.map((st) => {
          const sess = state.sessionsByDateStudent.get(`${today}_${st.id}`);
          const ew = computeEffectiveWakeStatus(sess, today, deadline);
          return `
            <tr>
              <td><strong>${escapeHtml(st.roll_number)}</strong></td>
              <td>${escapeHtml(st.display_name)}</td>
              <td>${wakeStatusBadge(ew)}</td>
              <td>${sess?.wake_confirmed_at ? escapeHtml(formatISTTime(sess.wake_confirmed_at)) : "—"}</td>
              <td>${studyStatusBadge(sess?.study_status)}</td>
              <td>${escapeHtml(formatDuration(sess?.total_study_seconds || 0))}</td>
              <td><button type="button" class="btn outline sm" data-history-student="${escapeHtml(st.id)}">History</button></td>
            </tr>`;
        }).join("")
      : '<tr><td colspan="7" class="muted">No approved students in this class yet.</td></tr>';
  }
}

function renderStudentsTable() {
  const q = document.querySelector("#student-search").value.trim().toLowerCase();
  const clsFilter = document.querySelector("#student-class-filter").value;
  const today = getTodayIST();
  const deadline = state.school.reporting_deadline || "07:00:00";

  const filtered = state.students.filter((st) => {
    if (clsFilter && st.class_id !== clsFilter) return false;
    if (q && !st.roll_number.toLowerCase().includes(q) && !st.display_name.toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });

  const tbody = document.querySelector("#students-body");
  tbody.innerHTML = filtered.length
    ? filtered.map((st) => {
        const sess = state.sessionsByDateStudent.get(`${today}_${st.id}`);
        const ew = computeEffectiveWakeStatus(sess, today, deadline);
        const weekSecs = state.weeklyTotalsByStudent.get(st.id) || 0;
        return `
          <tr>
            <td><strong>${escapeHtml(st.roll_number)}</strong></td>
            <td>${escapeHtml(st.display_name)}</td>
            <td>${escapeHtml(st.class_label)}</td>
            <td>${wakeStatusBadge(ew)}</td>
            <td>${escapeHtml(formatDuration(sess?.total_study_seconds || 0))}</td>
            <td>${escapeHtml(formatDuration(weekSecs))}</td>
            <td><button type="button" class="btn outline sm" data-history-student="${escapeHtml(st.id)}">View History</button></td>
          </tr>`;
      }).join("")
    : '<tr><td colspan="7" class="muted">No matching students found.</td></tr>';
}

function renderMorningMonitoring() {
  const dateVal = document.querySelector("#monitor-date").value || getTodayIST();
  const clsFilter = document.querySelector("#monitor-class").value;
  const statusFilter = document.querySelector("#monitor-status").value;
  const deadline = state.school.reporting_deadline || "07:00:00";

  const rows = state.students
    .filter((st) => !clsFilter || st.class_id === clsFilter)
    .map((st) => {
      const sess = state.sessionsByDateStudent.get(`${dateVal}_${st.id}`);
      const ew = computeEffectiveWakeStatus(sess, dateVal, deadline);
      return { st, sess, ew };
    })
    .filter((item) => !statusFilter || item.ew === statusFilter);

  const tbody = document.querySelector("#morning-body");
  tbody.innerHTML = rows.length
    ? rows.map(({ st, sess, ew }) => `
        <tr>
          <td><strong>${escapeHtml(st.roll_number)}</strong></td>
          <td>${escapeHtml(st.display_name)}</td>
          <td>${escapeHtml(st.class_label)}</td>
          <td>${wakeStatusBadge(ew)}</td>
          <td>${sess?.wake_confirmed_at ? escapeHtml(formatISTTime(sess.wake_confirmed_at)) : "—"}</td>
          <td>${studyStatusBadge(sess?.study_status)}</td>
          <td>${escapeHtml(formatDuration(sess?.total_study_seconds || 0))}</td>
        </tr>`).join("")
    : '<tr><td colspan="7" class="muted">No records match the selected filters.</td></tr>';
}

function getReportRows() {
  const period = document.querySelector("#report-period").value;
  const dateVal = document.querySelector("#report-date").value || getTodayIST();
  const clsFilter = document.querySelector("#report-class").value;
  const deadline = state.school.reporting_deadline || "07:00:00";
  const list = state.students.filter((st) => !clsFilter || st.class_id === clsFilter);

  if (period === "daily") {
    return {
      period,
      dateVal,
      headers: ["Roll Number", "Student Name", "Class", "Wake Status", "Check-in Time", "Study Status", "Study Duration"],
      rows: list.map((st) => {
        const sess = state.sessionsByDateStudent.get(`${dateVal}_${st.id}`);
        const ew = computeEffectiveWakeStatus(sess, dateVal, deadline);
        return [
          st.roll_number,
          st.display_name,
          st.class_label,
          ew,
          sess?.wake_confirmed_at ? formatISTTime(sess.wake_confirmed_at) : "—",
          sess?.study_status || "not_started",
          formatDuration(sess?.total_study_seconds || 0),
        ];
      }),
    };
  }

  return {
    period,
    dateVal,
    headers: ["Roll Number", "Student Name", "Class", "7-Day Study Total"],
    rows: list.map((st) => [
      st.roll_number,
      st.display_name,
      st.class_label,
      formatDuration(state.weeklyTotalsByStudent.get(st.id) || 0),
    ]),
  };
}

function renderReports() {
  const { headers, rows } = getReportRows();
  document.querySelector("#report-thead").innerHTML =
    `<tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr>`;
  document.querySelector("#report-tbody").innerHTML = rows.length
    ? rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`).join("")
    : `<tr><td colspan="${headers.length}" class="muted">No data available for this report.</td></tr>`;

  // Class summary chart
  const today = getTodayIST();
  const chartData = state.assignedClasses.map((c) => {
    const mins = Math.round(
      state.students
        .filter((s) => s.class_id === c.id)
        .reduce((sum, s) => sum + (state.sessionsByDateStudent.get(`${today}_${s.id}`)?.total_study_seconds || 0), 0) / 60,
    );
    return { label: `${c.class_number}-${c.section}`, value: mins, displayValue: `${mins}m` };
  });
  renderBarChart(document.querySelector("#report-summary-chart"), chartData, {
    ariaLabel: "Today study minutes by class",
    emptyText: "No class study activity today.",
  });
}

async function openStudentHistory(studentId) {
  const st = state.students.find((s) => s.id === studentId);
  if (!st) return;
  const dialog = document.querySelector("#student-history-dialog");
  document.querySelector("#hist-modal-title").textContent = `${st.display_name} (Roll ${st.roll_number})`;
  document.querySelector("#hist-modal-sub").textContent = `${st.class_label} · Last 30 days`;
  const tbody = document.querySelector("#hist-modal-body");
  tbody.innerHTML = '<tr><td colspan="6" class="muted">Loading…</td></tr>';
  dialog.showModal();

  const since30 = getPastDateIST(29);
  const { data: rows } = await supabase
    .from("morning_sessions")
    .select("*")
    .eq("student_id", st.id)
    .gte("school_date", since30)
    .order("school_date", { ascending: false });

  const deadline = state.school.reporting_deadline || "07:00:00";
  tbody.innerHTML = (rows && rows.length)
    ? rows.map((r) => `
        <tr>
          <td>${escapeHtml(formatISTDate(r.school_date))}</td>
          <td>${wakeStatusBadge(computeEffectiveWakeStatus(r, r.school_date, deadline))}</td>
          <td>${r.wake_confirmed_at ? escapeHtml(formatISTTime(r.wake_confirmed_at)) : "—"}</td>
          <td>${studyStatusBadge(r.study_status)}</td>
          <td>${escapeHtml(r.completed_sessions || 0)}</td>
          <td><strong>${escapeHtml(formatDuration(r.total_study_seconds || 0))}</strong></td>
        </tr>`).join("")
    : '<tr><td colspan="6" class="muted">No activity recorded in the last 30 days.</td></tr>';
}

function renderAll() {
  document.querySelector("#sidebar-teacher-name").textContent = state.profile.display_name || "Teacher";
  document.querySelector("#prof-name").textContent = state.profile.display_name || "Teacher";
  document.querySelector("#prof-classes").textContent = state.assignedClasses.length
    ? state.assignedClasses.map((c) => `Class ${c.class_number}-${c.section}`).join(", ")
    : "None assigned";

  populateClassSelects();
  renderOverview();
  renderMyClasses();
  renderStudentsTable();
  renderMorningMonitoring();
  renderReports();
}

// Event Listeners
document.querySelector("#my-classes-grid").addEventListener("click", (e) => {
  const card = e.target.closest("[data-open-class]");
  if (!card) return;
  state.selectedClassId = card.dataset.openClass;
  renderMyClasses();
});

document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-history-student]");
  if (btn) openStudentHistory(btn.dataset.historyStudent);
});

document.querySelector("#close-hist-modal").addEventListener("click", () => {
  document.querySelector("#student-history-dialog").close();
});

["#student-search", "#student-class-filter"].forEach((id) =>
  document.querySelector(id).addEventListener("input", renderStudentsTable),
);

["#monitor-date", "#monitor-class", "#monitor-status"].forEach((id) =>
  document.querySelector(id).addEventListener("change", () => {
    if (id === "#monitor-date") loadData();
    else renderMorningMonitoring();
  }),
);

["#report-period", "#report-date", "#report-class"].forEach((id) =>
  document.querySelector(id).addEventListener("change", () => {
    if (id === "#report-date") loadData();
    else renderReports();
  }),
);

document.querySelector("#export-csv-btn").addEventListener("click", () => {
  const { period, dateVal, headers, rows } = getReportRows();
  exportToCSV(`riseup-teacher-${period}-${dateVal}.csv`, headers, rows);
});

document.querySelector("#export-pdf-btn").addEventListener("click", () => {
  const { period, dateVal, headers, rows } = getReportRows();
  const tableHtml = `<table><thead><tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  exportToPrintPDF(
    `RISEUP – VHSS Teacher Report (${period.toUpperCase()})`,
    `Teacher: ${state.profile.display_name || "Teacher"} · Date: ${dateVal}`,
    tableHtml,
  );
});

document.querySelector("#refresh-btn").addEventListener("click", loadData);
document.querySelector("#logout").addEventListener("click", async () => {
  await supabase.auth.signOut();
  location.href = "../login.html";
});

// Init
document.querySelector("#monitor-date").value = getTodayIST();
document.querySelector("#report-date").value = getTodayIST();
if (await guard()) {
  await loadData();
}
