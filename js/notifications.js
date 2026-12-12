// Honest Browser & PWA Notification Helper for RISEUP - VHSS
// Limitation: Web browsers cannot guarantee an alarm when the browser is closed or device is powered off.
// Native Android alarm integration (AlarmManager / WorkManager) is required for guaranteed offline alarms.

import { getISTTimeString, getTodayIST } from "./utils.js";

export async function registerServiceWorker(swPath = "../sw.js") {
  if (!("serviceWorker" in navigator)) return null;
  try {
    return await navigator.serviceWorker.register(swPath);
  } catch {
    return null;
  }
}

export function getNotificationSupport() {
  if (!("Notification" in window)) {
    return { supported: false, permission: "unsupported" };
  }
  return { supported: true, permission: Notification.permission };
}

export async function requestNotificationPermission() {
  if (!("Notification" in window)) {
    return { ok: false, message: "Browser notifications are not supported on this device." };
  }
  const perm = await Notification.requestPermission();
  if (perm === "granted") {
    return { ok: true, message: "Morning reminders enabled for open browser / PWA sessions." };
  }
  if (perm === "denied") {
    return { ok: false, message: "Notifications were blocked in browser settings." };
  }
  return { ok: false, message: "Notification permission was dismissed." };
}

export function showLocalReminder(title, body, tag = "riseup-morning-reminder") {
  if (!("Notification" in window) || Notification.permission !== "granted") return false;
  try {
    new Notification(title, { body, tag });
    return true;
  } catch {
    return false;
  }
}

export function getMorningReminderStatus(wakeStatus, wakeTarget = "04:30:00", deadline = "07:00:00") {
  const nowTime = getISTTimeString();
  const normWake = wakeTarget.length === 5 ? `${wakeTarget}:00` : wakeTarget;
  const normDead = deadline.length === 5 ? `${deadline}:00` : deadline;

  if (wakeStatus === "confirmed") {
    return { phase: "done", text: "Morning check-in completed on time today." };
  }
  if (wakeStatus === "late") {
    return { phase: "done", text: "Morning check-in recorded (after 7:00 AM IST deadline)." };
  }
  if (nowTime < normWake) {
    return { phase: "before_wake", text: `Next wake-up target: ${normWake.slice(0, 5)} AM IST.` };
  }
  if (nowTime <= normDead) {
    return { phase: "window_open", text: `Morning window is OPEN — tap "I'M AWAKE" before ${normDead.slice(0, 5)} AM IST.` };
  }
  return { phase: "missed", text: `7:00 AM IST reporting deadline has passed for today.` };
}

// Active-tab reminder checker (runs every 60s while tab is open)
export function startMorningReminderWatcher(getWakeStatus, wakeTarget = "04:30", deadline = "07:00") {
  const fired = new Set();
  const check = () => {
    const status = getWakeStatus();
    if (status === "confirmed" || status === "late") return;
    const today = getTodayIST();
    const hhmm = getISTTimeString().slice(0, 5);
    const wakeHHMM = wakeTarget.slice(0, 5);
    const deadHHMM = deadline.slice(0, 5);

    if (hhmm === wakeHHMM && !fired.has(`wake_${today}`)) {
      fired.add(`wake_${today}`);
      showLocalReminder("RISEUP – 4:30 AM Wake-Up Time", "Time to wake up and tap I'M AWAKE in RISEUP – VHSS.", "riseup-wake");
    }
    if ((hhmm === "06:45" || hhmm === deadHHMM) && !fired.has(`dead_${hhmm}_${today}`)) {
      fired.add(`dead_${hhmm}_${today}`);
      showLocalReminder("RISEUP – Reporting Deadline Reminder", `Morning reporting closes at ${deadHHMM} AM IST. Confirm your check-in now.`, "riseup-deadline");
    }
  };
  check();
  return setInterval(check, 60000);
}
