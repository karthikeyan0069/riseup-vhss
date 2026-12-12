import { supabase } from "../js/supabase.js";
import {
  escapeHtml,
  readFunctionError,
  getTodayIST,
  getPastDateIST,
  formatISTDate,
  formatISTDateTime,
  formatISTTime,
  formatDuration,
  computeEffectiveWakeStatus,
  wakeStatusBadge,
  studyStatusBadge,
  showToast,
  exportToCSV,
  exportToPrintPDF,
  renderBarChart,
} from "../js/utils.js";

const PAGE_SIZE = 25;

let state = {
  user: null,
  profile: null,
  school: null,
  requests: [],
  enrollments: [],
  classes: [],
  teachers: [],
  assignments: [],
  notifications: [],
  profilesMap: new Map(),
  sessionsByDateStudent: new Map(),
  weeklyTotals: new Map(),
  auditLogs: [],
  activeRequest: null,
  activeRejectRequest: null,
  activeTeacherId: null,
  studentPage: 1,
};

// Sidebar & Navigation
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

function switchSection(sec) {
  document.querySelectorAll(".nav-item[data-section]").forEach((b) =>
    b.classList.toggle("active", b.dataset.section === sec),
  );
  document.querySelectorAll(".page-section").forEach((el) => {
    el.hidden = el.id !== `sec-${sec}`;
  });
  const activeBtn = document.querySelector(`.nav-item[data-section="${sec}"]`);
  const label = activeBtn?.querySelector("span")?.textContent || activeBtn?.textContent || sec;
  document.querySelector("#page-title").textContent = label.trim();
  sidebar.classList.remove("open");
  backdrop.classList.remove("open");
}

document.querySelectorAll(".nav-item[data-section]").forEach((btn) => {
  btn.addEventListener("click", () => switchSection(btn.dataset.section));
});

document.addEventListener("click", (e) => {
  const jump = e.target.closest("[data-jump]");
  if (jump) switchSection(jump.dataset.jump);
});

function updateClock() {
  const now = new Date();
  document.querySelector("#ist-clock").textContent =
    `${now.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: true })} IST`;
}
setInterval(updateClock, 15000);
updateClock();

// Watch for expired or terminated sessions
supabase.auth.onAuthStateChange((event) => {
  if (event === "SIGNED_OUT") {
    location.href = "login.html?reason=expired";
  }
});

async function guard() {
  const { data: { user }, error: userErr } = await supabase.auth.getUser();
  if (userErr || !user) {
    location.href = "login.html?reason=expired";
    return false;
  }

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("id, school_id, display_name, role, is_active")
    .eq("id", user.id)
    .maybeSingle();

  if (error || !profile || profile.role !== "principal" || !profile.is_active) {
    await supabase.auth.signOut();
    location.href = "login.html?reason=unauthorized";
    return false;
  }

  state.user = user;
  state.profile = profile;
  return true;
}

async function loadAll() {
  const today = getTodayIST();
  const since7 = getPastDateIST(6);

  const wakeDate = document.querySelector("#wake-date").value || today;
  const studyDate = document.querySelector("#study-date").value || today;
  const classRepDate = document.querySelector("#class-rep-date").value || today;
  const attDate = document.querySelector("#att-date").value || today;
  const minDate = [since7, wakeDate, studyDate, classRepDate, attDate].sort()[0];

  const [schoolRes, reqRes, enrRes, clsRes, profRes, assignRes, sessRes, notifRes, auditRes] = await Promise.all([
    supabase.from("schools").select("*").eq("id", state.profile.school_id).single(),
    supabase.from("registration_requests").select("*").order("created_at", { ascending: false }).limit(500),
    supabase.from("student_enrollments").select("*").order("roll_number"),
    supabase.from("classes").select("*").order("class_number").order("section"),
    supabase.from("profiles").select("id, display_name, role, is_active, created_at").eq("school_id", state.profile.school_id),
    supabase.from("teacher_assignments").select("*"),
    supabase.from("morning_sessions").select("*").gte("school_date", minDate),
    supabase.from("notifications").select("*").order("created_at", { ascending: false }).limit(60),
    supabase.from("audit_logs").select("*").order("created_at", { ascending: false }).limit(150),
  ]);

  const queryResults = [
    ["school settings", schoolRes],
    ["registration requests", reqRes],
    ["student enrollments", enrRes],
    ["classes", clsRes],
    ["profiles", profRes],
    ["teacher assignments", assignRes],
    ["morning sessions", sessRes],
    ["notifications", notifRes],
    ["audit logs", auditRes],
  ];
  const failedQueries = queryResults.filter(([, result]) => result?.error);
  if (failedQueries.length) {
    console.error("RISEUP Principal dashboard database query errors:", failedQueries.map(([name, result]) => ({ name, error: result.error })));
    showToast(`Some school records could not be loaded (${failedQueries.map(([name]) => name).join(", ")}). Check Supabase RLS, grants, and migrations.`, "error");
  }

  state.school = schoolRes.data || { name: "Vivekananda Higher Secondary School", pilot_capacity: 100, default_wake_time: "04:30:00", reporting_deadline: "07:00:00" };
  state.requests = reqRes.data || [];
  state.classes = clsRes.data || [];
  state.assignments = assignRes.data || [];
  state.notifications = notifRes.data || [];
  state.auditLogs = auditRes.data || [];

  const profiles = profRes.data || [];
  state.profilesMap = new Map(profiles.map((p) => [p.id, p]));
  state.teachers = profiles.filter((p) => p.role === "teacher");

  const classMap = new Map(state.classes.map((c) => [c.id, c]));
  state.enrollments = (enrRes.data || []).map((e) => {
    const prof = state.profilesMap.get(e.user_id);
    const cls = classMap.get(e.class_id);
    return {
      ...e,
      display_name: prof?.display_name || "Student",
      is_active: prof?.is_active ?? false,
      class_number: cls?.class_number || 0,
      section: cls?.section || "",
      class_label: cls ? `Class ${cls.class_number}-${cls.section}` : "—",
    };
  });

  state.sessionsByDateStudent = new Map();
  state.weeklyTotals = new Map();

  for (const s of sessRes.data || []) {
    state.sessionsByDateStudent.set(`${s.school_date}_${s.student_id}`, s);
    if (s.school_date >= since7 && s.school_date <= today) {
      state.weeklyTotals.set(s.student_id, (state.weeklyTotals.get(s.student_id) || 0) + (s.total_study_seconds || 0));
    }
  }

  populateClassDropdowns();
  renderAll();
}

function populateClassDropdowns() {
  const opts = '<option value="">All classes</option>' +
    state.classes.map((c) => `<option value="${escapeHtml(c.id)}">Class ${escapeHtml(c.class_number)}-${escapeHtml(c.section)}</option>`).join("");

  ["#stu-class-filter", "#wake-class-filter", "#study-class-filter", "#att-class-filter"].forEach((id) => {
    const el = document.querySelector(id);
    const prev = el.value;
    el.innerHTML = opts;
    if (prev) el.value = prev;
  });

  const notifCls = document.querySelector("#notif-class-id");
  notifCls.innerHTML = state.classes.length
    ? state.classes.map((c) => `<option value="${escapeHtml(c.id)}">Class ${escapeHtml(c.class_number)}-${escapeHtml(c.section)}</option>`).join("")
    : '<option value="">No classes available</option>';
}

// 1. OVERVIEW
function renderOverview() {
  const today = getTodayIST();
  const deadline = state.school.reporting_deadline || "07:00:00";

  const approvedEnr = state.enrollments.filter((e) => e.approval_status === "approved");
  const activeStudents = approvedEnr.filter((e) => e.is_active);
  const pendingReqs = state.requests.filter((r) => r.approval_status === "pending");
  const rejectedReqs = state.requests.filter((r) => r.approval_status === "rejected");

  let onTime = 0;
  let late = 0;
  let missed = 0;
  let totalStudySecs = 0;

  for (const st of approvedEnr) {
    const sess = state.sessionsByDateStudent.get(`${today}_${st.id}`);
    const ew = computeEffectiveWakeStatus(sess, today, deadline);
    if (ew === "confirmed") onTime++;
    else if (ew === "late") late++;
    else if (ew === "missed") missed++;
    totalStudySecs += sess?.total_study_seconds || 0;
  }

  const totalConfirmations = onTime + late;
  const studyHours = (totalStudySecs / 3600).toFixed(1);

  document.querySelector("#sidebar-principal-name").textContent = state.profile.display_name || "Principal";
  document.querySelector("#nav-pending-badge").textContent = pendingReqs.length;
  document.querySelector("#kpi-total-registered").textContent = state.requests.length;
  document.querySelector("#kpi-approved").textContent = approvedEnr.length;
  document.querySelector("#kpi-pending").textContent = pendingReqs.length;
  document.querySelector("#kpi-rejected").textContent = rejectedReqs.length;
  document.querySelector("#kpi-active").textContent = activeStudents.length;
  document.querySelector("#kpi-capacity").textContent = `${approvedEnr.length} / ${state.school.pilot_capacity}`;
  document.querySelector("#kpi-capacity-sub").textContent = `${Math.max(0, state.school.pilot_capacity - approvedEnr.length)} seats remaining`;
  document.querySelector("#kpi-checkins").textContent = totalConfirmations;
  document.querySelector("#kpi-ontime").textContent = onTime;
  document.querySelector("#kpi-late").textContent = late;
  document.querySelector("#kpi-missed").textContent = missed;
  document.querySelector("#kpi-study-hours").textContent = `${studyHours} hrs`;
  document.querySelector("#kpi-study-sub").textContent = `${formatDuration(totalStudySecs)} school-wide`;

  // Class participation chart
  const chartData = state.classes.map((c) => {
    const clsStudents = approvedEnr.filter((e) => e.class_id === c.id);
    const clsCheckins = clsStudents.filter((st) => {
      const ew = computeEffectiveWakeStatus(state.sessionsByDateStudent.get(`${today}_${st.id}`), today, deadline);
      return ew === "confirmed" || ew === "late";
    }).length;
    return { label: `${c.class_number}-${c.section}`, value: clsCheckins, displayValue: `${clsCheckins}/${clsStudents.length}` };
  });
  renderBarChart(document.querySelector("#overview-class-chart"), chartData, {
    ariaLabel: "Today check-ins by class",
    emptyText: "No classes configured yet.",
  });

  // Pending preview
  const preview = document.querySelector("#overview-pending-list");
  if (!pendingReqs.length) {
    preview.innerHTML = '<div class="empty-state">All caught up! No pending registration requests.</div>';
  } else {
    preview.innerHTML = `<div class="table-wrap"><table><thead><tr><th>Roll No</th><th>Class</th><th>Submitted</th><th>Actions</th></tr></thead><tbody>` +
      pendingReqs.slice(0, 5).map((r) => `
        <tr>
          <td><strong>${escapeHtml(r.roll_number)}</strong></td>
          <td>Class ${escapeHtml(r.class_number)}</td>
          <td>${escapeHtml(formatISTDateTime(r.created_at))}</td>
          <td>
            <div style="display:flex;gap:6px">
              <button type="button" class="btn approve sm" data-approve-id="${escapeHtml(r.id)}">Approve</button>
              <button type="button" class="btn reject sm" data-reject-id="${escapeHtml(r.id)}">Reject</button>
            </div>
          </td>
        </tr>`).join("") +
      `</tbody></table></div>`;
  }
}

// 2. REGISTRATIONS
function getFilteredRegistrations() {
  const q = document.querySelector("#reg-search").value.trim().toLowerCase();
  const statusFilter = document.querySelector("#reg-status-filter").value;
  const clsFilter = document.querySelector("#reg-class-filter").value;

  return state.requests.filter((r) => {
    if (statusFilter && r.approval_status !== statusFilter) return false;
    if (clsFilter && String(r.class_number) !== clsFilter) return false;
    if (q) {
      const name = (r.verified_name || "").toLowerCase();
      const reason = (r.rejection_reason || "").toLowerCase();
      if (!r.roll_number.toLowerCase().includes(q) && !name.includes(q) && !reason.includes(q)) return false;
    }
    return true;
  });
}

function renderRegistrations() {
  const pendingCount = state.requests.filter((r) => r.approval_status === "pending").length;
  document.querySelector("#queue-count").textContent = `${pendingCount} waiting`;
  const filtered = getFilteredRegistrations();

  const tbody = document.querySelector("#reg-table-body");
  tbody.innerHTML = filtered.length
    ? filtered.map((r) => {
        const badgeCls = r.approval_status === "approved" ? "badge-success" : r.approval_status === "rejected" ? "badge-error" : "badge-warning";
        const infoCol = r.approval_status === "rejected"
          ? `<span class="muted">Reason: ${escapeHtml(r.rejection_reason || "Not specified")}</span>`
          : escapeHtml(r.verified_name || "—");
        const actions = r.approval_status === "pending"
          ? `<div style="display:flex;gap:6px;flex-wrap:wrap">
               <button type="button" class="btn outline sm" data-view-req="${escapeHtml(r.id)}">View</button>
               <button type="button" class="btn approve sm" data-approve-id="${escapeHtml(r.id)}">Verify & Approve</button>
               <button type="button" class="btn reject sm" data-reject-id="${escapeHtml(r.id)}">Reject</button>
             </div>`
          : `<button type="button" class="btn outline sm" data-view-req="${escapeHtml(r.id)}">View Details</button>`;
        return `
          <tr>
            <td><strong>${escapeHtml(r.roll_number)}</strong></td>
            <td>Class ${escapeHtml(r.class_number)}</td>
            <td>${escapeHtml(formatISTDateTime(r.created_at))}</td>
            <td><span class="badge ${badgeCls}">${escapeHtml(r.approval_status)}</span></td>
            <td>${infoCol}</td>
            <td>${actions}</td>
          </tr>`;
      }).join("")
    : '<tr><td colspan="6" class="muted">No registration requests match the filters.</td></tr>';
}

// 3. STUDENT MANAGEMENT
function getFilteredStudents() {
  const q = document.querySelector("#stu-search").value.trim().toLowerCase();
  const clsFilter = document.querySelector("#stu-class-filter").value;
  const statusFilter = document.querySelector("#stu-status-filter").value;
  return state.enrollments.filter((e) => {
    if (clsFilter && e.class_id !== clsFilter) return false;
    if (statusFilter && e.approval_status !== statusFilter) return false;
    if (q && !e.roll_number.toLowerCase().includes(q) && !e.display_name.toLowerCase().includes(q)) return false;
    return true;
  });
}

function renderStudents() {
  const today = getTodayIST();
  const deadline = state.school.reporting_deadline || "07:00:00";
  const filtered = getFilteredStudents();

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  if (state.studentPage > totalPages) state.studentPage = totalPages;
  const start = (state.studentPage - 1) * PAGE_SIZE;
  const pageItems = filtered.slice(start, start + PAGE_SIZE);

  const tbody = document.querySelector("#stu-table-body");
  tbody.innerHTML = pageItems.length
    ? pageItems.map((st) => {
        const sess = state.sessionsByDateStudent.get(`${today}_${st.id}`);
        const ew = computeEffectiveWakeStatus(sess, today, deadline);
        const weekSecs = state.weeklyTotals.get(st.id) || 0;
        const statusBadge = st.approval_status === "approved"
          ? '<span class="badge badge-success">Active</span>'
          : '<span class="badge badge-error">Suspended</span>';
        const toggleBtn = st.approval_status === "approved"
          ? `<button type="button" class="btn reject sm" data-toggle-stu="${escapeHtml(st.id)}" data-next-status="suspended">Deactivate</button>`
          : `<button type="button" class="btn approve sm" data-toggle-stu="${escapeHtml(st.id)}" data-next-status="approved">Activate</button>`;
        return `
          <tr>
            <td><strong>${escapeHtml(st.roll_number)}</strong></td>
            <td>${escapeHtml(st.display_name)}</td>
            <td>${escapeHtml(st.class_label)}</td>
            <td>${statusBadge}</td>
            <td>${escapeHtml(formatISTDate(st.approved_at))}</td>
            <td>${wakeStatusBadge(ew)}</td>
            <td>${escapeHtml(formatDuration(sess?.total_study_seconds || 0))}</td>
            <td>${escapeHtml(formatDuration(weekSecs))}</td>
            <td>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <button type="button" class="btn outline sm" data-view-stu="${escapeHtml(st.id)}">History</button>
                ${toggleBtn}
              </div>
            </td>
          </tr>`;
      }).join("")
    : '<tr><td colspan="9" class="muted">No students match the filters.</td></tr>';

  document.querySelector("#stu-pagination").innerHTML = `
    <span>Showing ${filtered.length ? start + 1 : 0}–${Math.min(start + PAGE_SIZE, filtered.length)} of ${filtered.length} students</span>
    <div style="display:flex;gap:8px">
      <button type="button" class="btn outline sm" id="stu-prev-page" ${state.studentPage <= 1 ? "disabled" : ""}>Previous</button>
      <button type="button" class="btn outline sm" id="stu-next-page" ${state.studentPage >= totalPages ? "disabled" : ""}>Next</button>
    </div>`;
}

// 4. DAILY WAKE-UP REPORTS
function getWakeRows() {
  const dateVal = document.querySelector("#wake-date").value || getTodayIST();
  const clsFilter = document.querySelector("#wake-class-filter").value;
  const statusFilter = document.querySelector("#wake-status-filter").value;
  const deadline = state.school.reporting_deadline || "07:00:00";

  const base = state.enrollments
    .filter((e) => e.approval_status === "approved" && (!clsFilter || e.class_id === clsFilter))
    .map((st) => {
      const sess = state.sessionsByDateStudent.get(`${dateVal}_${st.id}`);
      const ew = computeEffectiveWakeStatus(sess, dateVal, deadline);
      return { st, sess, ew, dateVal };
    });

  return {
    dateVal,
    allForDate: base,
    filtered: base.filter((item) => !statusFilter || item.ew === statusFilter),
  };
}

function renderWakeupReports() {
  const { allForDate, filtered } = getWakeRows();
  const onTime = allForDate.filter((x) => x.ew === "confirmed").length;
  const late = allForDate.filter((x) => x.ew === "late").length;
  const missed = allForDate.filter((x) => x.ew === "missed").length;
  const pending = allForDate.filter((x) => x.ew === "pending").length;

  document.querySelector("#wake-date-kpis").innerHTML = `
    <div class="kpi-card success"><span>On-Time</span><strong>${onTime}</strong></div>
    <div class="kpi-card warning"><span>Late</span><strong>${late}</strong></div>
    <div class="kpi-card danger"><span>Missed</span><strong>${missed}</strong></div>
    <div class="kpi-card"><span>Not Checked In Yet</span><strong>${pending}</strong></div>
  `;

  const tbody = document.querySelector("#wake-table-body");
  tbody.innerHTML = filtered.length
    ? filtered.map(({ st, sess, ew, dateVal }) => `
        <tr>
          <td><strong>${escapeHtml(st.roll_number)}</strong></td>
          <td>${escapeHtml(st.display_name)}</td>
          <td>${escapeHtml(st.class_label)}</td>
          <td>${wakeStatusBadge(ew)}</td>
          <td>${sess?.wake_confirmed_at ? escapeHtml(formatISTTime(sess.wake_confirmed_at)) : "—"}</td>
          <td>${escapeHtml(formatISTDate(dateVal))}</td>
        </tr>`).join("")
    : '<tr><td colspan="6" class="muted">No wake-up records match the selected filters.</td></tr>';
}

// 5. STUDY MONITORING
function getStudyRows() {
  const dateVal = document.querySelector("#study-date").value || getTodayIST();
  const clsFilter = document.querySelector("#study-class-filter").value;
  const statusFilter = document.querySelector("#study-status-filter").value;

  const rows = state.enrollments
    .filter((e) => e.approval_status === "approved" && (!clsFilter || e.class_id === clsFilter))
    .map((st) => {
      const sess = state.sessionsByDateStudent.get(`${dateVal}_${st.id}`);
      const studyStatus = sess?.study_status || "not_started";
      return { st, sess, studyStatus };
    })
    .filter((item) => !statusFilter || item.studyStatus === statusFilter);

  return { dateVal, rows };
}

function renderStudyMonitoring() {
  const { rows } = getStudyRows();
  const tbody = document.querySelector("#study-table-body");
  tbody.innerHTML = rows.length
    ? rows.map(({ st, sess, studyStatus }) => `
        <tr>
          <td><strong>${escapeHtml(st.roll_number)}</strong></td>
          <td>${escapeHtml(st.display_name)}</td>
          <td>${escapeHtml(st.class_label)}</td>
          <td>${studyStatusBadge(studyStatus)}</td>
          <td>${sess?.study_started_at ? escapeHtml(formatISTTime(sess.study_started_at)) : "—"}</td>
          <td>${sess?.study_finished_at ? escapeHtml(formatISTTime(sess.study_finished_at)) : "—"}</td>
          <td>${escapeHtml(sess?.completed_sessions || 0)}</td>
          <td><strong>${escapeHtml(formatDuration(sess?.total_study_seconds || 0))}</strong></td>
        </tr>`).join("")
    : '<tr><td colspan="8" class="muted">No study records match the selected filters.</td></tr>';
}

// 6. CLASS-WISE REPORTS
function getClassReportData() {
  const dateVal = document.querySelector("#class-rep-date").value || getTodayIST();
  const deadline = state.school.reporting_deadline || "07:00:00";

  const rows = state.classes.map((c) => {
    const clsStudents = state.enrollments.filter((e) => e.class_id === c.id && e.approval_status === "approved");
    const teacherNames = state.assignments
      .filter((a) => a.class_id === c.id)
      .map((a) => state.profilesMap.get(a.teacher_id)?.display_name || "Teacher")
      .join(", ") || "Unassigned";

    let onTime = 0, late = 0, missedOrPend = 0, dayStudy = 0, weekStudy = 0;
    for (const st of clsStudents) {
      const sess = state.sessionsByDateStudent.get(`${dateVal}_${st.id}`);
      const ew = computeEffectiveWakeStatus(sess, dateVal, deadline);
      if (ew === "confirmed") onTime++;
      else if (ew === "late") late++;
      else missedOrPend++;
      dayStudy += sess?.total_study_seconds || 0;
      weekStudy += state.weeklyTotals.get(st.id) || 0;
    }
    return { c, label: `Class ${c.class_number}-${c.section}`, count: clsStudents.length, teacherNames, onTime, late, missedOrPend, dayStudy, weekStudy };
  });

  return { dateVal, rows };
}

function renderClassReports() {
  const { rows } = getClassReportData();
  const tbody = document.querySelector("#classes-table-body");
  tbody.innerHTML = rows.length
    ? rows.map((r) => `
        <tr>
          <td><strong>${escapeHtml(r.label)}</strong></td>
          <td>${r.count}</td>
          <td>${escapeHtml(r.teacherNames)}</td>
          <td><span class="badge badge-success">${r.onTime}</span></td>
          <td><span class="badge badge-warning">${r.late}</span></td>
          <td><span class="badge badge-error">${r.missedOrPend}</span></td>
          <td><strong>${escapeHtml(formatDuration(r.dayStudy))}</strong></td>
          <td>${escapeHtml(formatDuration(r.weekStudy))}</td>
        </tr>`).join("")
    : '<tr><td colspan="8" class="muted">No classes configured yet. Click "+ Add Class Section" to create one.</td></tr>';

  renderBarChart(
    document.querySelector("#class-rep-chart"),
    rows.map((r) => ({ label: `${r.c.class_number}-${r.c.section}`, value: Math.round(r.dayStudy / 60), displayValue: `${Math.round(r.dayStudy / 60)}m` })),
    { ariaLabel: "Class daily study minutes", emptyText: "No class study data for this date." },
  );
}

// 7. TEACHERS
function renderTeachers() {
  const classMap = new Map(state.classes.map((c) => [c.id, `Class ${c.class_number}-${c.section}`]));
  const tbody = document.querySelector("#teachers-table-body");
  tbody.innerHTML = state.teachers.length
    ? state.teachers.map((t) => {
        const assigned = state.assignments
          .filter((a) => a.teacher_id === t.id)
          .map((a) => classMap.get(a.class_id))
          .filter(Boolean)
          .join(", ") || "None assigned";
        const badge = t.is_active
          ? '<span class="badge badge-success">Active</span>'
          : '<span class="badge badge-error">Inactive</span>';
        return `
          <tr>
            <td><strong>${escapeHtml(t.display_name || "Teacher")}</strong></td>
            <td>${escapeHtml(assigned)}</td>
            <td>${badge}</td>
            <td>${escapeHtml(formatISTDate(t.created_at))}</td>
            <td>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <button type="button" class="btn outline sm" data-assign-teacher="${escapeHtml(t.id)}">Assign Classes</button>
                <button type="button" class="btn ${t.is_active ? "reject" : "approve"} sm" data-toggle-teacher="${escapeHtml(t.id)}" data-next-active="${!t.is_active}">
                  ${t.is_active ? "Deactivate" : "Activate"}
                </button>
              </div>
            </td>
          </tr>`;
      }).join("")
    : '<tr><td colspan="5" class="muted">No teacher accounts yet. Click "+ Create Teacher" to add one.</td></tr>';
}

// 8. DAILY ATTENDANCE
function getAttendanceRows() {
  const dateVal = document.querySelector("#att-date").value || getTodayIST();
  const clsFilter = document.querySelector("#att-class-filter").value;
  const deadline = state.school.reporting_deadline || "07:00:00";

  const rows = state.enrollments
    .filter((e) => e.approval_status === "approved" && (!clsFilter || e.class_id === clsFilter))
    .map((st) => {
      const sess = state.sessionsByDateStudent.get(`${dateVal}_${st.id}`);
      const ew = computeEffectiveWakeStatus(sess, dateVal, deadline);
      const present = ew === "confirmed" || ew === "late";
      const attLabel = present ? (ew === "confirmed" ? "Present (On-Time)" : "Present (Late)") : (ew === "missed" ? "Absent / Missed" : "Pending");
      return { st, sess, ew, present, attLabel };
    });

  return { dateVal, rows };
}

function renderDailyAttendance() {
  const { rows } = getAttendanceRows();
  const tbody = document.querySelector("#att-table-body");
  tbody.innerHTML = rows.length
    ? rows.map(({ st, sess, ew, present, attLabel }) => {
        const attBadge = present
          ? `<span class="badge ${ew === "confirmed" ? "badge-success" : "badge-warning"}">${escapeHtml(attLabel)}</span>`
          : `<span class="badge ${ew === "missed" ? "badge-error" : "badge-muted"}">${escapeHtml(attLabel)}</span>`;
        return `
          <tr>
            <td><strong>${escapeHtml(st.roll_number)}</strong></td>
            <td>${escapeHtml(st.display_name)}</td>
            <td>${escapeHtml(st.class_label)}</td>
            <td>${attBadge}</td>
            <td>${sess?.wake_confirmed_at ? escapeHtml(formatISTTime(sess.wake_confirmed_at)) : "—"}</td>
            <td>${studyStatusBadge(sess?.study_status)}</td>
            <td>${escapeHtml(formatDuration(sess?.total_study_seconds || 0))}</td>
          </tr>`;
      }).join("")
    : '<tr><td colspan="7" class="muted">No approved students found.</td></tr>';
}

// 9. WEEKLY ANALYTICS
function getWeeklyAnalyticsData() {
  const deadline = state.school.reporting_deadline || "07:00:00";
  const dates = [];
  for (let i = 6; i >= 0; i--) dates.push(getPastDateIST(i));
  const approved = state.enrollments.filter((e) => e.approval_status === "approved");

  let totalOnTime = 0, totalLate = 0, totalMissed = 0, totalWeekStudySecs = 0;

  const dailyPoints = dates.map((d) => {
    let dayCheckins = 0, dayStudySecs = 0;
    for (const st of approved) {
      const sess = state.sessionsByDateStudent.get(`${d}_${st.id}`);
      const ew = computeEffectiveWakeStatus(sess, d, deadline);
      if (ew === "confirmed") { dayCheckins++; totalOnTime++; }
      else if (ew === "late") { dayCheckins++; totalLate++; }
      else if (ew === "missed") { totalMissed++; }
      dayStudySecs += sess?.total_study_seconds || 0;
    }
    totalWeekStudySecs += dayStudySecs;
    const lbl = new Date(`${d}T00:00:00+05:30`).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short" });
    return { date: d, label: lbl, checkins: dayCheckins, studyMins: Math.round(dayStudySecs / 60) };
  });

  const studentRows = approved.map((st) => {
    let onTimeDays = 0, lateDays = 0, studySecs = 0;
    for (const d of dates) {
      const sess = state.sessionsByDateStudent.get(`${d}_${st.id}`);
      const ew = computeEffectiveWakeStatus(sess, d, deadline);
      if (ew === "confirmed") onTimeDays++;
      else if (ew === "late") lateDays++;
      studySecs += sess?.total_study_seconds || 0;
    }
    return { st, checkedInDays: onTimeDays + lateDays, onTimeDays, lateDays, studySecs };
  });

  return { dailyPoints, studentRows, totalOnTime, totalLate, totalMissed, totalWeekStudySecs };
}

function renderWeeklyAnalytics() {
  const { dailyPoints, studentRows, totalOnTime, totalLate, totalMissed, totalWeekStudySecs } = getWeeklyAnalyticsData();

  document.querySelector("#weekly-kpis").innerHTML = `
    <div class="kpi-card success"><span>7-Day On-Time Check-ins</span><strong>${totalOnTime}</strong></div>
    <div class="kpi-card warning"><span>7-Day Late Check-ins</span><strong>${totalLate}</strong></div>
    <div class="kpi-card danger"><span>7-Day Missed Check-ins</span><strong>${totalMissed}</strong></div>
    <div class="kpi-card accent"><span>7-Day School Study Hours</span><strong>${(totalWeekStudySecs / 3600).toFixed(1)} hrs</strong></div>
  `;

  renderBarChart(
    document.querySelector("#weekly-wake-chart"),
    dailyPoints.map((p) => ({ label: p.label, value: p.checkins, displayValue: String(p.checkins) })),
    { ariaLabel: "7-day check-ins", color: "#16835D" },
  );

  renderBarChart(
    document.querySelector("#weekly-study-chart"),
    dailyPoints.map((p) => ({ label: p.label, value: p.studyMins, displayValue: `${p.studyMins}m` })),
    { ariaLabel: "7-day study minutes", color: "#F5CF4E" },
  );

  const tbody = document.querySelector("#weekly-table-body");
  tbody.innerHTML = studentRows.length
    ? studentRows.map((r) => `
        <tr>
          <td><strong>${escapeHtml(r.st.roll_number)}</strong></td>
          <td>${escapeHtml(r.st.display_name)}</td>
          <td>${escapeHtml(r.st.class_label)}</td>
          <td><strong>${r.checkedInDays} / 7</strong></td>
          <td>${r.onTimeDays}</td>
          <td>${r.lateDays}</td>
          <td><strong>${escapeHtml(formatDuration(r.studySecs))}</strong></td>
        </tr>`).join("")
    : '<tr><td colspan="7" class="muted">No approved students yet.</td></tr>';
}

// 10. NOTIFICATIONS
function renderNotifications() {
  const tbody = document.querySelector("#notif-table-body");
  tbody.innerHTML = state.notifications.length
    ? state.notifications.map((n) => {
        const rec = state.profilesMap.get(n.recipient_id)?.display_name || "School Member";
        return `
          <tr>
            <td>${escapeHtml(formatISTDateTime(n.created_at))}</td>
            <td>${escapeHtml(rec)}</td>
            <td><strong>${escapeHtml(n.title)}</strong></td>
            <td>${n.read_at ? '<span class="badge badge-success">Read</span>' : '<span class="badge badge-muted">Sent</span>'}</td>
          </tr>`;
      }).join("")
    : '<tr><td colspan="4" class="muted">No notifications sent yet.</td></tr>';
}

// 11. AUDIT LOGS
function renderAuditLogs() {
  const q = document.querySelector("#audit-search").value.trim().toLowerCase();
  const filtered = state.auditLogs.filter((l) => {
    if (!q) return true;
    const actor = (state.profilesMap.get(l.actor_id)?.display_name || "").toLowerCase();
    return l.action.toLowerCase().includes(q) || actor.includes(q) || JSON.stringify(l.metadata || {}).toLowerCase().includes(q);
  });

  const tbody = document.querySelector("#audit-table-body");
  tbody.innerHTML = filtered.length
    ? filtered.map((l) => {
        const actor = state.profilesMap.get(l.actor_id)?.display_name || "System";
        return `
          <tr>
            <td>${escapeHtml(formatISTDateTime(l.created_at))}</td>
            <td>${escapeHtml(actor)}</td>
            <td><span class="badge badge-navy">${escapeHtml(l.action)}</span></td>
            <td>${escapeHtml(l.target_table)}</td>
            <td><small class="muted">${escapeHtml(JSON.stringify(l.metadata || {}))}</small></td>
          </tr>`;
      }).join("")
    : '<tr><td colspan="5" class="muted">No audit logs found.</td></tr>';
}

// 12 & 13. SETTINGS & PROFILE
function renderSettingsAndProfile() {
  document.querySelector("#set-capacity").value = state.school.pilot_capacity || 100;
  document.querySelector("#set-wake").value = String(state.school.default_wake_time || "04:30").slice(0, 5);
  document.querySelector("#set-deadline").value = String(state.school.reporting_deadline || "07:00").slice(0, 5);

  document.querySelector("#prof-name").textContent = state.profile.display_name || "Principal";
  document.querySelector("#prof-email").textContent = state.user?.email || "—";
  document.querySelector("#prof-school").textContent = state.school.name || "Vivekananda Higher Secondary School";
}

function renderAll() {
  renderOverview();
  renderRegistrations();
  renderStudents();
  renderWakeupReports();
  renderStudyMonitoring();
  renderClassReports();
  renderTeachers();
  renderDailyAttendance();
  renderWeeklyAnalytics();
  renderNotifications();
  renderAuditLogs();
  renderSettingsAndProfile();
}

// Dialog Handlers
const viewReqDialog = document.querySelector("#view-request-dialog");
const approvalDialog = document.querySelector("#approval-dialog");
const rejectDialog = document.querySelector("#reject-dialog");

function openViewRequestModal(reqId) {
  const req = state.requests.find((r) => r.id === reqId);
  if (!req) return;
  const reviewer = req.reviewed_by ? (state.profilesMap.get(req.reviewed_by)?.display_name || "Principal") : "—";
  document.querySelector("#view-request-content").innerHTML = `
    <div><span class="muted">Roll Number:</span> <strong>${escapeHtml(req.roll_number)}</strong></div>
    <div><span class="muted">Class:</span> <strong>Class ${escapeHtml(req.class_number)}</strong></div>
    <div><span class="muted">Status:</span> <strong>${escapeHtml(req.approval_status)}</strong></div>
    <div><span class="muted">Submitted (IST):</span> <strong>${escapeHtml(formatISTDateTime(req.created_at))}</strong></div>
    <div><span class="muted">Verified Name:</span> <strong>${escapeHtml(req.verified_name || "Not verified yet")}</strong></div>
    <div><span class="muted">Reviewed By:</span> <strong>${escapeHtml(reviewer)}</strong></div>
    <div><span class="muted">Reviewed At (IST):</span> <strong>${req.reviewed_at ? escapeHtml(formatISTDateTime(req.reviewed_at)) : "—"}</strong></div>
    ${req.rejection_reason ? `<div><span class="muted">Rejection Reason:</span> <strong style="color:var(--red)">${escapeHtml(req.rejection_reason)}</strong></div>` : ""}
  `;
  viewReqDialog.showModal();
}
document.querySelector("#close-view-request").addEventListener("click", () => viewReqDialog.close());

function openApprovalModal(reqId) {
  const req = state.requests.find((r) => r.id === reqId);
  if (!req) return;
  state.activeRequest = req;
  document.querySelector("#approval-summary").textContent =
    `Verify official name and section for Class ${req.class_number}, Roll ${req.roll_number}.`;
  document.querySelector("#approval-error").textContent = "";
  document.querySelector("#approval-form").reset();
  approvalDialog.showModal();
  document.querySelector("#verified-name").focus();
}

function openRejectModal(reqId) {
  const req = state.requests.find((r) => r.id === reqId);
  if (!req) return;
  state.activeRejectRequest = req;
  document.querySelector("#reject-summary").textContent =
    `Rejecting Class ${req.class_number}, Roll ${req.roll_number}. Rejection history and reason will be permanently stored.`;
  document.querySelector("#reject-error").textContent = "";
  document.querySelector("#reject-form").reset();
  rejectDialog.showModal();
  document.querySelector("#reject-reason-input").focus();
}

document.addEventListener("click", async (e) => {
  const viewReq = e.target.closest("[data-view-req]");
  if (viewReq) { openViewRequestModal(viewReq.dataset.viewReq); return; }

  const appBtn = e.target.closest("[data-approve-id]");
  if (appBtn) { openApprovalModal(appBtn.dataset.approveId); return; }

  const rejBtn = e.target.closest("[data-reject-id]");
  if (rejBtn) { openRejectModal(rejBtn.dataset.rejectId); return; }

  const toggleStu = e.target.closest("[data-toggle-stu]");
  if (toggleStu) {
    const nextStatus = toggleStu.dataset.nextStatus;
    if (!confirm(`${nextStatus === "suspended" ? "Deactivate/Suspend" : "Activate"} this student account?`)) return;
    toggleStu.disabled = true;
    const { data, error } = await supabase.functions.invoke("principal-admin", {
      body: { action: "update_student_status", enrollment_id: toggleStu.dataset.toggleStu, status: nextStatus },
    });
    if (error) {
      showToast(await readFunctionError(error, data), "error");
      toggleStu.disabled = false;
      return;
    }
    showToast(data?.message || "Student status updated.", "success");
    await loadAll();
    return;
  }

  const viewStu = e.target.closest("[data-view-stu]");
  if (viewStu) { openStudentDetailModal(viewStu.dataset.viewStu); return; }

  const assignTeacher = e.target.closest("[data-assign-teacher]");
  if (assignTeacher) { openAssignClassesModal(assignTeacher.dataset.assignTeacher); return; }

  const toggleTeacher = e.target.closest("[data-toggle-teacher]");
  if (toggleTeacher) {
    const nextActive = toggleTeacher.dataset.nextActive === "true";
    toggleTeacher.disabled = true;
    const { data, error } = await supabase.functions.invoke("principal-admin", {
      body: { action: "toggle_teacher_status", teacher_id: toggleTeacher.dataset.toggleTeacher, is_active: nextActive },
    });
    if (error) {
      showToast(await readFunctionError(error, data), "error");
      toggleTeacher.disabled = false;
      return;
    }
    showToast(data?.message || "Teacher status updated.", "success");
    await loadAll();
  }
});

// Approve Submit
document.querySelector("#approval-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!state.activeRequest) return;
  const errEl = document.querySelector("#approval-error");
  const btn = document.querySelector("#confirm-approval");
  btn.disabled = true;
  btn.textContent = "Approving…";
  errEl.textContent = "";

  const { data, error } = await supabase.functions.invoke("approve-registration", {
    body: {
      request_id: state.activeRequest.id,
      decision: "approve",
      verified_name: document.querySelector("#verified-name").value.trim(),
      section: document.querySelector("#verified-section").value.trim().toUpperCase(),
    },
  });

  btn.disabled = false;
  btn.textContent = "Confirm Approval";
  if (error) {
    errEl.textContent = await readFunctionError(error, data);
    return;
  }
  approvalDialog.close();
  state.activeRequest = null;
  showToast(data?.message || "Student approved!", "success");
  await loadAll();
});
document.querySelector("#cancel-approval").addEventListener("click", () => approvalDialog.close());

// Reject Submit
document.querySelector("#reject-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!state.activeRejectRequest) return;
  const errEl = document.querySelector("#reject-error");
  const btn = document.querySelector("#confirm-reject");
  const reason = document.querySelector("#reject-reason-input").value.trim();
  if (!reason) {
    errEl.textContent = "Please enter a rejection reason.";
    return;
  }

  btn.disabled = true;
  btn.textContent = "Rejecting…";
  errEl.textContent = "";

  const { data, error } = await supabase.functions.invoke("approve-registration", {
    body: {
      request_id: state.activeRejectRequest.id,
      decision: "reject",
      rejection_reason: reason,
    },
  });

  btn.disabled = false;
  btn.textContent = "Confirm Rejection";
  if (error) {
    errEl.textContent = await readFunctionError(error, data);
    return;
  }
  rejectDialog.close();
  state.activeRejectRequest = null;
  showToast(data?.message || "Registration rejected.", "success");
  await loadAll();
});
document.querySelector("#cancel-reject").addEventListener("click", () => rejectDialog.close());

// Create Teacher
const createTeacherDialog = document.querySelector("#create-teacher-dialog");
document.querySelector("#open-create-teacher-btn").addEventListener("click", () => {
  document.querySelector("#create-teacher-form").reset();
  document.querySelector("#create-teacher-error").textContent = "";
  document.querySelector("#create-teacher-classes").innerHTML = state.classes.length
    ? state.classes.map((c) => `
        <label class="checkbox-item">
          <input type="checkbox" value="${escapeHtml(c.id)}">
          Class ${escapeHtml(c.class_number)}-${escapeHtml(c.section)}
        </label>`).join("")
    : '<span class="muted">No classes created yet.</span>';
  createTeacherDialog.showModal();
});
document.querySelector("#cancel-create-teacher").addEventListener("click", () => createTeacherDialog.close());
document.querySelector("#create-teacher-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const errEl = document.querySelector("#create-teacher-error");
  const btn = document.querySelector("#confirm-create-teacher");
  const classIds = Array.from(document.querySelectorAll('#create-teacher-classes input:checked')).map((i) => i.value);
  btn.disabled = true;
  errEl.textContent = "";

  const { data, error } = await supabase.functions.invoke("principal-admin", {
    body: {
      action: "create_teacher",
      display_name: document.querySelector("#teacher-name-input").value.trim(),
      email: document.querySelector("#teacher-email-input").value.trim(),
      password: document.querySelector("#teacher-pass-input").value,
      class_ids: classIds,
    },
  });
  btn.disabled = false;
  if (error) { errEl.textContent = await readFunctionError(error, data); return; }
  createTeacherDialog.close();
  showToast(data?.message || "Teacher created.", "success");
  await loadAll();
});

// Assign Teacher Classes
const assignDialog = document.querySelector("#assign-classes-dialog");
function openAssignClassesModal(teacherId) {
  state.activeTeacherId = teacherId;
  const teacher = state.teachers.find((t) => t.id === teacherId);
  const currentIds = new Set(state.assignments.filter((a) => a.teacher_id === teacherId).map((a) => a.class_id));
  document.querySelector("#assign-classes-title").textContent = `Assign Classes · ${teacher?.display_name || "Teacher"}`;
  document.querySelector("#assign-classes-list").innerHTML = state.classes.length
    ? state.classes.map((c) => `
        <label class="checkbox-item">
          <input type="checkbox" value="${escapeHtml(c.id)}" ${currentIds.has(c.id) ? "checked" : ""}>
          Class ${escapeHtml(c.class_number)}-${escapeHtml(c.section)}
        </label>`).join("")
    : '<span class="muted">No classes configured yet.</span>';
  assignDialog.showModal();
}
document.querySelector("#cancel-assign-classes").addEventListener("click", () => assignDialog.close());
document.querySelector("#assign-classes-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const classIds = Array.from(document.querySelectorAll('#assign-classes-list input:checked')).map((i) => i.value);
  const { data, error } = await supabase.functions.invoke("principal-admin", {
    body: { action: "assign_teacher_classes", teacher_id: state.activeTeacherId, class_ids: classIds },
  });
  if (error) { showToast(await readFunctionError(error, data), "error"); return; }
  assignDialog.close();
  showToast(data?.message || "Assignments updated.", "success");
  await loadAll();
});

// Add Class
const addClassDialog = document.querySelector("#add-class-dialog");
document.querySelector("#open-add-class-btn").addEventListener("click", () => {
  document.querySelector("#add-class-form").reset();
  addClassDialog.showModal();
});
document.querySelector("#cancel-add-class").addEventListener("click", () => addClassDialog.close());
document.querySelector("#add-class-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const { data, error } = await supabase.functions.invoke("principal-admin", {
    body: {
      action: "create_class",
      class_number: Number(document.querySelector("#new-class-number").value),
      section: document.querySelector("#new-class-section").value.trim(),
    },
  });
  if (error) { showToast(await readFunctionError(error, data), "error"); return; }
  addClassDialog.close();
  showToast(data?.message || "Class created.", "success");
  await loadAll();
});

// Student Detail & History Modal
async function openStudentDetailModal(studentId) {
  const st = state.enrollments.find((e) => e.id === studentId);
  if (!st) return;
  const dialog = document.querySelector("#student-detail-dialog");
  document.querySelector("#stu-modal-title").textContent = `${st.display_name} (Roll ${st.roll_number})`;
  document.querySelector("#stu-modal-sub").textContent = `${st.class_label} · Status: ${st.approval_status}`;
  document.querySelector("#stu-modal-meta").innerHTML = `
    <div><span class="muted">Approved On:</span><br><strong>${escapeHtml(formatISTDateTime(st.approved_at))}</strong></div>
    <div><span class="muted">7-Day Study Total:</span><br><strong>${escapeHtml(formatDuration(state.weeklyTotals.get(st.id) || 0))}</strong></div>
    <div><span class="muted">Account Status:</span><br><strong>${st.is_active ? "Active" : "Inactive"}</strong></div>
  `;
  const tbody = document.querySelector("#stu-modal-body");
  tbody.innerHTML = '<tr><td colspan="6" class="muted">Loading history…</td></tr>';
  dialog.showModal();

  const { data: rows } = await supabase
    .from("morning_sessions")
    .select("*")
    .eq("student_id", st.id)
    .order("school_date", { ascending: false })
    .limit(30);

  const deadline = state.school.reporting_deadline || "07:00:00";
  tbody.innerHTML = rows?.length
    ? rows.map((r) => `
        <tr>
          <td>${escapeHtml(formatISTDate(r.school_date))}</td>
          <td>${wakeStatusBadge(computeEffectiveWakeStatus(r, r.school_date, deadline))}</td>
          <td>${r.wake_confirmed_at ? escapeHtml(formatISTTime(r.wake_confirmed_at)) : "—"}</td>
          <td>${studyStatusBadge(r.study_status)}</td>
          <td>${escapeHtml(r.completed_sessions || 0)}</td>
          <td><strong>${escapeHtml(formatDuration(r.total_study_seconds || 0))}</strong></td>
        </tr>`).join("")
    : '<tr><td colspan="6" class="muted">No morning or study records yet.</td></tr>';
}
document.querySelector("#close-stu-modal").addEventListener("click", () => document.querySelector("#student-detail-dialog").close());

// Notifications Form
document.querySelector("#notif-audience").addEventListener("change", (e) => {
  document.querySelector("#notif-class-wrap").hidden = e.target.value !== "class";
});
document.querySelector("#notif-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = document.querySelector("#notif-submit-btn");
  btn.disabled = true;
  btn.textContent = "Sending…";

  const audience = document.querySelector("#notif-audience").value;
  const { data, error } = await supabase.functions.invoke("principal-admin", {
    body: {
      action: "send_notification",
      audience,
      class_id: audience === "class" ? document.querySelector("#notif-class-id").value : null,
      title: document.querySelector("#notif-title").value.trim(),
      body: document.querySelector("#notif-body").value.trim(),
    },
  });

  btn.disabled = false;
  btn.textContent = "Send Notification";
  if (error) { showToast(await readFunctionError(error, data), "error"); return; }
  document.querySelector("#notif-form").reset();
  document.querySelector("#notif-class-wrap").hidden = true;
  showToast(data?.message || "Notification sent.", "success");
  await loadAll();
});

// Settings Form
document.querySelector("#settings-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const { data, error } = await supabase.functions.invoke("principal-admin", {
    body: {
      action: "update_school_settings",
      pilot_capacity: Number(document.querySelector("#set-capacity").value),
      default_wake_time: document.querySelector("#set-wake").value,
      reporting_deadline: document.querySelector("#set-deadline").value,
    },
  });
  if (error) { showToast(await readFunctionError(error, data), "error"); return; }
  showToast(data?.message || "Settings saved.", "success");
  await loadAll();
});

// Filters & Pagination
["#reg-search", "#reg-status-filter", "#reg-class-filter"].forEach((id) =>
  document.querySelector(id).addEventListener("input", renderRegistrations),
);
["#stu-search", "#stu-class-filter", "#stu-status-filter"].forEach((id) =>
  document.querySelector(id).addEventListener("input", () => { state.studentPage = 1; renderStudents(); }),
);
document.querySelector("#stu-pagination").addEventListener("click", (e) => {
  if (e.target.id === "stu-prev-page" && state.studentPage > 1) { state.studentPage--; renderStudents(); }
  if (e.target.id === "stu-next-page") { state.studentPage++; renderStudents(); }
});
["#wake-date", "#wake-class-filter", "#wake-status-filter"].forEach((id) =>
  document.querySelector(id).addEventListener("change", () => (id === "#wake-date" ? loadAll() : renderWakeupReports())),
);
["#study-date", "#study-class-filter", "#study-status-filter"].forEach((id) =>
  document.querySelector(id).addEventListener("change", () => (id === "#study-date" ? loadAll() : renderStudyMonitoring())),
);
document.querySelector("#class-rep-date").addEventListener("change", loadAll);
["#att-date", "#att-class-filter"].forEach((id) =>
  document.querySelector(id).addEventListener("change", () => (id === "#att-date" ? loadAll() : renderDailyAttendance())),
);
document.querySelector("#audit-search").addEventListener("input", renderAuditLogs);

// CSV & PDF Exports
function makeHtmlTable(headers, rows) {
  return `<table><thead><tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

document.querySelector("#reg-export-csv").addEventListener("click", () => {
  const rows = getFilteredRegistrations().map((r) => [
    r.roll_number, `Class ${r.class_number}`, formatISTDateTime(r.created_at), r.approval_status, r.verified_name || "", r.rejection_reason || "",
  ]);
  exportToCSV(`riseup-registrations-${getTodayIST()}.csv`, ["Roll No", "Class", "Submitted (IST)", "Status", "Verified Name", "Rejection Reason"], rows);
});

document.querySelector("#stu-export-csv").addEventListener("click", () => {
  const rows = getFilteredStudents().map((s) => [
    s.roll_number, s.display_name, s.class_label, s.approval_status, formatISTDate(s.approved_at), formatDuration(state.weeklyTotals.get(s.id) || 0),
  ]);
  exportToCSV(`riseup-students-${getTodayIST()}.csv`, ["Roll No", "Verified Name", "Class", "Status", "Approved Date", "7-Day Study"], rows);
});

document.querySelector("#wake-csv-btn").addEventListener("click", () => {
  const { dateVal, filtered } = getWakeRows();
  exportToCSV(`riseup-wakeup-${dateVal}.csv`, ["Roll No", "Student Name", "Class", "Wake Status", "Check-in Time (IST)"],
    filtered.map(({ st, sess, ew }) => [st.roll_number, st.display_name, st.class_label, ew, sess?.wake_confirmed_at ? formatISTTime(sess.wake_confirmed_at) : "—"]));
});
document.querySelector("#wake-pdf-btn").addEventListener("click", () => {
  const { dateVal, filtered } = getWakeRows();
  const h = ["Roll No", "Student Name", "Class", "Wake Status", "Check-in Time (IST)"];
  const r = filtered.map(({ st, sess, ew }) => [st.roll_number, st.display_name, st.class_label, ew, sess?.wake_confirmed_at ? formatISTTime(sess.wake_confirmed_at) : "—"]);
  exportToPrintPDF(`Daily Wake-up Report (${dateVal})`, "Vivekananda Higher Secondary School · Target 4:30 AM / Deadline 7:00 AM IST", makeHtmlTable(h, r));
});

document.querySelector("#study-csv-btn").addEventListener("click", () => {
  const { dateVal, rows } = getStudyRows();
  exportToCSV(`riseup-study-${dateVal}.csv`, ["Roll No", "Student Name", "Class", "Study Status", "Started (IST)", "Ended (IST)", "Sessions", "Duration"],
    rows.map(({ st, sess, studyStatus }) => [st.roll_number, st.display_name, st.class_label, studyStatus, sess?.study_started_at ? formatISTTime(sess.study_started_at) : "—", sess?.study_finished_at ? formatISTTime(sess.study_finished_at) : "—", String(sess?.completed_sessions || 0), formatDuration(sess?.total_study_seconds || 0)]));
});
document.querySelector("#study-pdf-btn").addEventListener("click", () => {
  const { dateVal, rows } = getStudyRows();
  const h = ["Roll No", "Student Name", "Class", "Study Status", "Sessions", "Duration"];
  const r = rows.map(({ st, sess, studyStatus }) => [st.roll_number, st.display_name, st.class_label, studyStatus, String(sess?.completed_sessions || 0), formatDuration(sess?.total_study_seconds || 0)]);
  exportToPrintPDF(`Daily Study Report (${dateVal})`, "Vivekananda Higher Secondary School", makeHtmlTable(h, r));
});

document.querySelector("#class-csv-btn").addEventListener("click", () => {
  const { dateVal, rows } = getClassReportData();
  exportToCSV(`riseup-class-report-${dateVal}.csv`, ["Class", "Approved Students", "Teachers", "On-Time", "Late", "Missed/Pending", "Daily Study", "7-Day Study"],
    rows.map((r) => [r.label, String(r.count), r.teacherNames, String(r.onTime), String(r.late), String(r.missedOrPend), formatDuration(r.dayStudy), formatDuration(r.weekStudy)]));
});
document.querySelector("#class-pdf-btn").addEventListener("click", () => {
  const { dateVal, rows } = getClassReportData();
  const h = ["Class", "Students", "Teachers", "On-Time", "Late", "Missed/Pending", "Daily Study", "7-Day Study"];
  const r = rows.map((x) => [x.label, String(x.count), x.teacherNames, String(x.onTime), String(x.late), String(x.missedOrPend), formatDuration(x.dayStudy), formatDuration(x.weekStudy)]);
  exportToPrintPDF(`Class-wise Report (${dateVal})`, "Vivekananda Higher Secondary School", makeHtmlTable(h, r));
});

document.querySelector("#att-csv-btn").addEventListener("click", () => {
  const { dateVal, rows } = getAttendanceRows();
  exportToCSV(`riseup-attendance-${dateVal}.csv`, ["Roll No", "Student Name", "Class", "Attendance", "Wake Time (IST)", "Study Status", "Study Duration"],
    rows.map(({ st, sess, attLabel }) => [st.roll_number, st.display_name, st.class_label, attLabel, sess?.wake_confirmed_at ? formatISTTime(sess.wake_confirmed_at) : "—", sess?.study_status || "not_started", formatDuration(sess?.total_study_seconds || 0)]));
});
document.querySelector("#att-pdf-btn").addEventListener("click", () => {
  const { dateVal, rows } = getAttendanceRows();
  const h = ["Roll No", "Student Name", "Class", "Attendance", "Wake Time (IST)", "Study Duration"];
  const r = rows.map(({ st, sess, attLabel }) => [st.roll_number, st.display_name, st.class_label, attLabel, sess?.wake_confirmed_at ? formatISTTime(sess.wake_confirmed_at) : "—", formatDuration(sess?.total_study_seconds || 0)]);
  exportToPrintPDF(`Daily Attendance Register (${dateVal})`, "Vivekananda Higher Secondary School", makeHtmlTable(h, r));
});

document.querySelector("#weekly-csv-btn").addEventListener("click", () => {
  const { studentRows } = getWeeklyAnalyticsData();
  exportToCSV(`riseup-weekly-analytics-${getTodayIST()}.csv`, ["Roll No", "Student Name", "Class", "Days Checked In", "On-Time Days", "Late Days", "7-Day Study"],
    studentRows.map((r) => [r.st.roll_number, r.st.display_name, r.st.class_label, `${r.checkedInDays}/7`, String(r.onTimeDays), String(r.lateDays), formatDuration(r.studySecs)]));
});

// Logout handlers
async function signOutPrincipal() {
  await supabase.auth.signOut();
  location.href = "login.html?reason=signed_out";
}
document.querySelector("#logout").addEventListener("click", signOutPrincipal);
document.querySelector("#profile-logout-btn").addEventListener("click", signOutPrincipal);
document.querySelector("#refresh").addEventListener("click", loadAll);

// Init
const today = getTodayIST();
["#wake-date", "#study-date", "#class-rep-date", "#att-date"].forEach((id) => {
  document.querySelector(id).value = today;
});

if (await guard()) {
  await loadAll();
}
