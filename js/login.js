import { supabase } from "./supabase.js";
import { readFunctionError } from "./utils.js";

const studentForm = document.querySelector("#student-login-form");
const staffForm = document.querySelector("#staff-login-form");

// Redirect if already signed in with a valid active role
(async function checkExistingSession() {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return;
    const { data: profile } = await supabase
      .from("profiles")
      .select("role, is_active")
      .eq("id", session.user.id)
      .maybeSingle();

    if (!profile || !profile.is_active) return;
    if (profile.role === "principal") location.href = "principal/dashboard.html";
    else if (profile.role === "teacher") location.href = "teacher/dashboard.html";
    else if (profile.role === "student") {
      const { data: enr } = await supabase
        .from("student_enrollments")
        .select("approval_status")
        .eq("user_id", session.user.id)
        .maybeSingle();
      if (enr?.approval_status === "approved") {
        location.href = "student/dashboard.html";
      }
    }
  } catch {
    // Stay on login page
  }
})();

// Password show/hide toggles
document.querySelectorAll(".toggle-pass").forEach((btn) => {
  btn.addEventListener("click", () => {
    const input = document.getElementById(btn.dataset.target);
    if (!input) return;
    const isPass = input.type === "password";
    input.type = isPass ? "text" : "password";
    btn.textContent = isPass ? "Hide" : "Show";
  });
});

// Switch between Student and Staff login
document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((b) => {
      const active = b === btn;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", active ? "true" : "false");
    });

    studentForm.hidden = btn.dataset.tab !== "student";
    staffForm.hidden = btn.dataset.tab !== "staff";
  });
});

// Student Login
studentForm.addEventListener("submit", async (e) => {
  e.preventDefault();

  const msg = document.querySelector("#student-message");
  const submitBtn = studentForm.querySelector('[type="submit"]');

  const d = new FormData(studentForm);
  const loginId = String(d.get("loginId") ?? "").trim();
  const classNumber = Number(d.get("classNumber"));
  const password = String(d.get("password") ?? "");

  if (!/^[0-9]{1,6}$/.test(loginId)) {
    msg.className = "message error";
    msg.textContent = "Enter a valid numeric roll number.";
    return;
  }
  if (![9, 10, 11, 12].includes(classNumber)) {
    msg.className = "message error";
    msg.textContent = "Select your class (9–12).";
    return;
  }
  if (password.length < 8) {
    msg.className = "message error";
    msg.textContent = "Password must be at least 8 characters.";
    return;
  }

  msg.className = "message";
  msg.textContent = "Signing in…";
  submitBtn.disabled = true;

  try {
    const { data, error } = await supabase.functions.invoke("student-login", {
      body: { login_id: loginId, class_number: classNumber, password },
    });

    if (error || !data?.access_token || !data?.refresh_token) {
      msg.className = "message error";
      msg.textContent = await readFunctionError(error, data);
      return;
    }

    const { error: sessionError } = await supabase.auth.setSession({
      access_token: data.access_token,
      refresh_token: data.refresh_token,
    });

    if (sessionError) {
      msg.className = "message error";
      msg.textContent = "Could not create a secure session. Please try again.";
      return;
    }

    location.href = "student/dashboard.html";
  } catch {
    msg.className = "message error";
    msg.textContent = "Network error. Please try again.";
  } finally {
    submitBtn.disabled = false;
  }
});

// Principal / Teacher Login
staffForm.addEventListener("submit", async (e) => {
  e.preventDefault();

  const msg = document.querySelector("#staff-message");
  const submitBtn = staffForm.querySelector('[type="submit"]');
  const d = new FormData(staffForm);
  const email = String(d.get("email") ?? "").trim().toLowerCase();
  const password = String(d.get("password") ?? "");

  if (!email || !email.includes("@") || !password) {
    msg.className = "message error";
    msg.textContent = "Enter your official email and password.";
    return;
  }

  msg.className = "message";
  msg.textContent = "Signing in…";
  submitBtn.disabled = true;

  try {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });

    if (error || !data?.user) {
      msg.className = "message error";
      msg.textContent = "Invalid email or password.";
      return;
    }

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("id, role, is_active")
      .eq("id", data.user.id)
      .maybeSingle();

    if (profileError || !profile) {
      await supabase.auth.signOut();
      msg.className = "message error";
      msg.textContent = "Your staff profile could not be verified. Contact the school administrator.";
      return;
    }

    if (!profile.is_active) {
      await supabase.auth.signOut();
      msg.className = "message error";
      msg.textContent = "This staff account is inactive.";
      return;
    }

    if (profile.role === "principal") {
      location.href = "principal/dashboard.html";
    } else if (profile.role === "teacher") {
      location.href = "teacher/dashboard.html";
    } else {
      await supabase.auth.signOut();
      msg.className = "message error";
      msg.textContent = "Please use the Student tab to sign in.";
    }
  } catch {
    await supabase.auth.signOut();
    msg.className = "message error";
    msg.textContent = "Unexpected error. Please try again.";
  } finally {
    submitBtn.disabled = false;
  }
});
