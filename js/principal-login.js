import { supabase } from "./supabase.js";

const form = document.querySelector("#principal-login-form");
const msg = document.querySelector("#principal-login-message");
const submitBtn = form.querySelector('[type="submit"]');

// Show session-expired or unauthorized notices from query string
const params = new URLSearchParams(location.search);
if (params.get("reason") === "expired") {
  msg.className = "message error";
  msg.textContent = "Your session expired. Please sign in again.";
} else if (params.get("reason") === "unauthorized") {
  msg.className = "message error";
  msg.textContent = "Authorized Principal access is required.";
} else if (params.get("reason") === "signed_out") {
  msg.className = "message success";
  msg.textContent = "You have been signed out securely.";
}

// If already signed in as an active Principal, go straight to dashboard
(async function checkExistingPrincipalSession() {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return;
    const { data: profile } = await supabase
      .from("profiles")
      .select("role, is_active")
      .eq("id", session.user.id)
      .maybeSingle();

    if (profile?.role === "principal" && profile.is_active) {
      location.href = "dashboard.html";
    }
  } catch {
    // Stay on Principal login page
  }
})();

// Password toggle
document.querySelectorAll(".toggle-pass").forEach((btn) => {
  btn.addEventListener("click", () => {
    const input = document.getElementById(btn.dataset.target);
    if (!input) return;
    const isPass = input.type === "password";
    input.type = isPass ? "text" : "password";
    btn.textContent = isPass ? "Hide" : "Show";
  });
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const d = new FormData(form);
  const email = String(d.get("email") ?? "").trim().toLowerCase();
  const password = String(d.get("password") ?? "");

  if (!email || !email.includes("@") || !password) {
    msg.className = "message error";
    msg.textContent = "Enter your official Principal email and password.";
    return;
  }

  msg.className = "message";
  msg.textContent = "Verifying Principal credentials…";
  submitBtn.disabled = true;

  try {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error || !data?.user) {
      msg.className = "message error";
      msg.textContent = "Invalid email or password.";
      return;
    }

    const { data: profile, error: profErr } = await supabase
      .from("profiles")
      .select("id, role, is_active")
      .eq("id", data.user.id)
      .maybeSingle();

    if (profErr || !profile) {
      await supabase.auth.signOut();
      msg.className = "message error";
      msg.textContent = "Could not verify Principal profile. Contact the system administrator.";
      return;
    }

    if (!profile.is_active) {
      await supabase.auth.signOut();
      msg.className = "message error";
      msg.textContent = "This Principal account is inactive.";
      return;
    }

    if (profile.role !== "principal") {
      await supabase.auth.signOut();
      msg.className = "message error";
      msg.textContent = "Access denied. This portal is restricted to the Principal. Please use the Student or Teacher login.";
      return;
    }

    location.href = "dashboard.html";
  } catch {
    await supabase.auth.signOut();
    msg.className = "message error";
    msg.textContent = "Network error while signing in. Please try again.";
  } finally {
    submitBtn.disabled = false;
  }
});
