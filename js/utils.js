// Shared utilities for RISEUP - VHSS

export const SCHOOL_TIMEZONE = "Asia/Kolkata";

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);
}

export async function readFunctionError(error, data) {
  if (data?.message) return data.message;
  try {
    const response = error?.context;
    if (response && typeof response.clone === "function") {
      const payload = await response.clone().json();
      if (payload?.message) return payload.message;
    }
  } catch {
    // Fall back to safe generic message
  }
  if (error?.message && !error.message.includes("non-2xx")) {
    return error.message;
  }
  return "Request could not be completed. Please try again.";
}

export function getTodayIST(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: SCHOOL_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

export function getPastDateIST(daysAgo) {
  const d = new Date(Date.now() - daysAgo * 86400000);
  return getTodayIST(d);
}

export function getISTTimeString(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: SCHOOL_TIMEZONE,
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const hour = map.hour === "24" ? "00" : map.hour;
  return `${hour}:${map.minute}:${map.second}`;
}

export function formatISTDate(isoOrDate) {
  if (!isoOrDate) return "—";
  const d = typeof isoOrDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(isoOrDate)
    ? new Date(`${isoOrDate}T00:00:00+05:30`)
    : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", {
    timeZone: SCHOOL_TIMEZONE,
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function formatISTDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    timeZone: SCHOOL_TIMEZONE,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

export function formatISTTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString("en-IN", {
    timeZone: SCHOOL_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

export function formatISTWeekday(date = new Date()) {
  return date.toLocaleDateString("en-IN", {
    timeZone: SCHOOL_TIMEZONE,
    weekday: "long",
  });
}

export function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m > 0) return `${m}m ${String(sec).padStart(2, "0")}s`;
  return `${sec}s`;
}

export function formatClockTimer(totalSeconds) {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

export function computeEffectiveWakeStatus(session, schoolDate, reportingDeadline = "07:00:00") {
  if (session && (session.wake_status === "confirmed" || session.wake_status === "late")) {
    return session.wake_status;
  }
  const today = getTodayIST();
  if (schoolDate < today) return "missed";
  if (schoolDate === today) {
    const nowTime = getISTTimeString();
    const normDeadline = reportingDeadline.length === 5 ? `${reportingDeadline}:00` : reportingDeadline;
    if (nowTime > normDeadline) return "missed";
    return "pending";
  }
  return "pending";
}

export function wakeStatusBadge(status) {
  const map = {
    confirmed: { label: "Checked In", cls: "badge-success" },
    late: { label: "Late Check-in", cls: "badge-warning" },
    missed: { label: "Missed", cls: "badge-error" },
    pending: { label: "Not Checked In", cls: "badge-muted" },
  };
  const item = map[status] || map.pending;
  return `<span class="badge ${item.cls}">${escapeHtml(item.label)}</span>`;
}

export function studyStatusBadge(status) {
  const map = {
    completed: { label: "Completed", cls: "badge-success" },
    in_progress: { label: "Studying", cls: "badge-info" },
    paused: { label: "Paused", cls: "badge-warning" },
    not_started: { label: "Not Started", cls: "badge-muted" },
  };
  const item = map[status] || map.not_started;
  return `<span class="badge ${item.cls}">${escapeHtml(item.label)}</span>`;
}

export function showToast(message, type = "info") {
  let container = document.querySelector(".toast-stack");
  if (!container) {
    container = document.createElement("div");
    container.className = "toast-stack";
    document.body.appendChild(container);
  }
  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;
  toast.setAttribute("role", "status");
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.add("toast-hide");
    setTimeout(() => toast.remove(), 260);
  }, 3800);
}

export function exportToCSV(filename, headers, rows) {
  const escapeCsv = (val) => {
    const str = String(val ?? "");
    if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
    return str;
  };
  const lines = [headers.map(escapeCsv).join(",")];
  for (const row of rows) {
    lines.push(row.map(escapeCsv).join(","));
  }
  const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function exportToPrintPDF(title, subtitle, bodyHtml) {
  const win = window.open("", "_blank", "width=980,height=720");
  if (!win) {
    showToast("Please allow pop-ups to export the PDF report.", "warning");
    return;
  }
  const generatedAt = formatISTDateTime(new Date().toISOString());
  win.document.write(`<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${escapeHtml(title)}</title>
<style>
  body{font-family:Inter,system-ui,-apple-system,sans-serif;color:#101C36;margin:32px;font-size:12px}
  .header{border-bottom:2px solid #101C36;padding-bottom:12px;margin-bottom:18px;display:flex;justify-content:space-between;align-items:flex-end}
  h1{margin:0;font-size:20px;color:#101C36}
  .sub{margin:4px 0 0;color:#718096;font-size:12px}
  .meta{text-align:right;font-size:11px;color:#718096}
  table{width:100%;border-collapse:collapse;margin-top:12px}
  th,td{border:1px solid #e2e8f0;padding:7px 9px;text-align:left;font-size:11px}
  th{background:#f5f7fb;font-weight:700;color:#101C36}
  .summary-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:16px}
  .summary-box{border:1px solid #e2e8f0;border-radius:8px;padding:10px;background:#f9fafc}
  .summary-box span{display:block;font-size:10px;color:#718096;text-transform:uppercase}
  .summary-box strong{display:block;font-size:16px;margin-top:3px;color:#101C36}
  @media print{body{margin:16px}}
</style>
</head>
<body>
  <div class="header">
    <div>
      <h1>${escapeHtml(title)}</h1>
      <p class="sub">${escapeHtml(subtitle)}</p>
    </div>
    <div class="meta">
      <strong>RISEUP – VHSS</strong><br>
      Generated: ${escapeHtml(generatedAt)} IST
    </div>
  </div>
  ${bodyHtml}
  <script>window.onload=()=>{setTimeout(()=>window.print(),250);};</script>
</body>
</html>`);
  win.document.close();
}

export function renderBarChart(container, items, options = {}) {
  if (!container) return;
  if (!items || !items.length) {
    container.innerHTML = `<div class="empty-state">${escapeHtml(options.emptyText || "No data available yet.")}</div>`;
    return;
  }
  const maxVal = Math.max(...items.map((i) => Number(i.value) || 0), options.minMax || 1);
  const unit = options.unit || "";
  const barColor = options.color || "#F5CF4E";
  const trackColor = "#EEF2F8";

  container.innerHTML = `
    <div class="svg-bar-chart" role="img" aria-label="${escapeHtml(options.ariaLabel || "Progress chart")}">
      ${items.map((item) => {
        const val = Number(item.value) || 0;
        const pct = Math.min(100, Math.round((val / maxVal) * 100));
        return `
          <div class="chart-col" title="${escapeHtml(`${item.label}: ${item.displayValue ?? (val + unit)}`)}">
            <span class="chart-val">${escapeHtml(item.displayValue ?? `${val}${unit}`)}</span>
            <div class="chart-track" style="background:${trackColor}">
              <div class="chart-fill" style="height:${pct}%;background:${item.color || barColor}"></div>
            </div>
            <span class="chart-lbl">${escapeHtml(item.label)}</span>
          </div>`;
      }).join("")}
    </div>`;
}
