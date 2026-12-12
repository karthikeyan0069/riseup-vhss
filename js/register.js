import { supabase } from "./supabase.js";
import { readFunctionError } from "./utils.js";

const form = document.querySelector("#register-form");
const message = document.querySelector("#form-message");
const submitBtn = form.querySelector('[type="submit"]');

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
  message.className = "message";
  message.textContent = "";

  const d = new FormData(form);
  const roll = String(d.get("rollNumber") ?? "").trim();
  const cls = Number(d.get("classNumber"));
  const password = String(d.get("password") ?? "");

  if (!/^[0-9]{1,6}$/.test(roll)) {
    message.className = "message error";
    message.textContent = "Enter a valid numeric roll number (1–6 digits).";
    return;
  }
  if (![9, 10, 11, 12].includes(cls)) {
    message.className = "message error";
    message.textContent = "Please select your class (9, 10, 11, or 12).";
    return;
  }
  if (password.length < 8 || password.length > 72) {
    message.className = "message error";
    message.textContent = "Password must be between 8 and 72 characters.";
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = "Submitting…";
  message.textContent = "Submitting your registration request…";

  try {
    const { data, error } = await supabase.functions.invoke("student-register", {
      body: { roll_number: roll, class_number: cls, password },
    });

    if (error) {
      message.className = "message error";
      message.textContent = await readFunctionError(error, data);
      return;
    }

    message.className = "message success";
    message.textContent =
      data?.message ||
      "Registration submitted! Your Principal will verify your details and approve your account.";
    form.reset();
  } catch {
    message.className = "message error";
    message.textContent = "Network error. Please check your connection and try again.";
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Submit Registration";
  }
});
