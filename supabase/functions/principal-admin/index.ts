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
    if (authError || !user) return reply({ message: "Invalid session. Please sign in again." }, 401);

    const admin = createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: actor } = await admin
      .from("profiles")
      .select("id, school_id, role, is_active")
      .eq("id", user.id)
      .maybeSingle();

    if (!actor || actor.role !== "principal" || !actor.is_active) {
      return reply({ message: "Active Principal access is required." }, 403);
    }

    const body = await req.json();
    const action = String(body?.action ?? "");

    // 1. Create Teacher Account
    if (action === "create_teacher") {
      const displayName = String(body.display_name ?? "").trim();
      const email = String(body.email ?? "").trim().toLowerCase();
      const password = String(body.password ?? "");
      const classIds = Array.isArray(body.class_ids) ? body.class_ids.map(String) : [];

      if (!displayName || displayName.length > 120 || !email.includes("@") || password.length < 8 || password.length > 72) {
        return reply({ message: "Enter teacher name, valid email, and password (8+ characters)." }, 400);
      }

      const { data: userRes, error: createErr } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { app: "riseup-vhss", role: "teacher" },
      });

      if (createErr || !userRes?.user) {
        return reply({ message: "Could not create teacher account. Email may already be in use." }, 409);
      }

      const teacherId = userRes.user.id;
      const { error: profErr } = await admin.from("profiles").insert({
        id: teacherId,
        school_id: actor.school_id,
        role: "teacher",
        display_name: displayName,
        is_active: true,
      });

      if (profErr) {
        await admin.auth.admin.deleteUser(teacherId);
        return reply({ message: "Could not create teacher profile." }, 500);
      }

      if (classIds.length > 0) {
        const rows = classIds.map((cid: string) => ({
          teacher_id: teacherId,
          class_id: cid,
          assigned_by: user.id,
        }));
        await admin.from("teacher_assignments").insert(rows);
      }

      await admin.from("audit_logs").insert({
        school_id: actor.school_id,
        actor_id: user.id,
        action: "teacher_created",
        target_table: "profiles",
        target_id: teacherId,
        metadata: { display_name: displayName, email, assigned_classes: classIds.length },
      });

      return reply({ message: `Teacher account created for ${displayName}.` });
    }

    // 2. Assign Teacher Classes
    if (action === "assign_teacher_classes") {
      const teacherId = String(body.teacher_id ?? "");
      const classIds = Array.isArray(body.class_ids) ? body.class_ids.map(String) : [];

      const { data: teacher } = await admin
        .from("profiles")
        .select("id, display_name")
        .eq("id", teacherId)
        .eq("school_id", actor.school_id)
        .eq("role", "teacher")
        .maybeSingle();

      if (!teacher) return reply({ message: "Teacher not found." }, 404);

      await admin.from("teacher_assignments").delete().eq("teacher_id", teacherId);

      if (classIds.length > 0) {
        const rows = classIds.map((cid: string) => ({
          teacher_id: teacherId,
          class_id: cid,
          assigned_by: user.id,
        }));
        const { error: insErr } = await admin.from("teacher_assignments").insert(rows);
        if (insErr) return reply({ message: "Could not update class assignments." }, 500);
      }

      await admin.from("audit_logs").insert({
        school_id: actor.school_id,
        actor_id: user.id,
        action: "teacher_classes_updated",
        target_table: "teacher_assignments",
        target_id: teacherId,
        metadata: { teacher_name: teacher.display_name, class_ids: classIds },
      });

      return reply({ message: `Updated class assignments for ${teacher.display_name}.` });
    }

    // 3. Toggle Teacher Status
    if (action === "toggle_teacher_status") {
      const teacherId = String(body.teacher_id ?? "");
      const isActive = Boolean(body.is_active);

      const { error: upErr } = await admin
        .from("profiles")
        .update({ is_active: isActive })
        .eq("id", teacherId)
        .eq("school_id", actor.school_id)
        .eq("role", "teacher");

      if (upErr) return reply({ message: "Could not update teacher status." }, 500);

      await admin.from("audit_logs").insert({
        school_id: actor.school_id,
        actor_id: user.id,
        action: isActive ? "teacher_activated" : "teacher_deactivated",
        target_table: "profiles",
        target_id: teacherId,
        metadata: { is_active: isActive },
      });

      return reply({ message: isActive ? "Teacher account activated." : "Teacher account deactivated." });
    }

    // 4. Suspend or Reactivate Student
    if (action === "update_student_status") {
      const enrollmentId = String(body.enrollment_id ?? "");
      const newStatus = String(body.status ?? "");
      if (!["approved", "suspended"].includes(newStatus)) {
        return reply({ message: "Invalid student status." }, 400);
      }

      const { data: enrollment } = await admin
        .from("student_enrollments")
        .select("id, user_id, roll_number, approval_status")
        .eq("id", enrollmentId)
        .eq("school_id", actor.school_id)
        .maybeSingle();

      if (!enrollment) return reply({ message: "Student enrollment not found." }, 404);

      if (newStatus === "approved") {
        const { data: school } = await admin
          .from("schools")
          .select("pilot_capacity")
          .eq("id", actor.school_id)
          .single();

        const { count } = await admin
          .from("student_enrollments")
          .select("id", { count: "exact", head: true })
          .eq("school_id", actor.school_id)
          .eq("approval_status", "approved");

        if (enrollment.approval_status !== "approved" && (count ?? 0) >= (school?.pilot_capacity ?? 100)) {
          return reply({ message: "Pilot capacity limit reached. Increase capacity in Settings before reactivating." }, 409);
        }
      }

      const { error: enrErr } = await admin
        .from("student_enrollments")
        .update({ approval_status: newStatus })
        .eq("id", enrollmentId);

      if (enrErr) return reply({ message: "Could not update student enrollment status." }, 500);

      if (enrollment.user_id) {
        await admin
          .from("profiles")
          .update({ is_active: newStatus === "approved" })
          .eq("id", enrollment.user_id);
      }

      await admin.from("audit_logs").insert({
        school_id: actor.school_id,
        actor_id: user.id,
        action: newStatus === "suspended" ? "student_suspended" : "student_reactivated",
        target_table: "student_enrollments",
        target_id: enrollmentId,
        metadata: { roll_number: enrollment.roll_number, new_status: newStatus },
      });

      return reply({
        message: newStatus === "suspended"
          ? `Student Roll ${enrollment.roll_number} suspended.`
          : `Student Roll ${enrollment.roll_number} reactivated.`,
      });
    }

    // 5. Create Class Section
    if (action === "create_class") {
      const classNumber = Number(body.class_number);
      const section = String(body.section ?? "").trim().toUpperCase();
      if (![9, 10, 11, 12].includes(classNumber) || !/^[A-Z0-9-]{1,10}$/.test(section)) {
        return reply({ message: "Select class 9–12 and enter a valid section (e.g. A, B)." }, 400);
      }

      const { data: clsRow, error: clsErr } = await admin
        .from("classes")
        .upsert(
          { school_id: actor.school_id, class_number: classNumber, section },
          { onConflict: "school_id,class_number,section" },
        )
        .select("*")
        .single();

      if (clsErr || !clsRow) return reply({ message: "Could not create class." }, 500);

      await admin.from("audit_logs").insert({
        school_id: actor.school_id,
        actor_id: user.id,
        action: "class_created",
        target_table: "classes",
        target_id: clsRow.id,
        metadata: { class_number: classNumber, section },
      });

      return reply({ message: `Class ${classNumber}-${section} ready.`, class_row: clsRow });
    }

    // 6. Update School Settings
    if (action === "update_school_settings") {
      const capacity = Number(body.pilot_capacity);
      const wakeTime = String(body.default_wake_time ?? "").trim();
      const deadline = String(body.reporting_deadline ?? "").trim();

      if (!Number.isInteger(capacity) || capacity < 1 || capacity > 280) {
        return reply({ message: "Pilot capacity must be between 1 and 280." }, 400);
      }
      if (!/^\d{2}:\d{2}(:\d{2})?$/.test(wakeTime) || !/^\d{2}:\d{2}(:\d{2})?$/.test(deadline)) {
        return reply({ message: "Enter valid times in HH:MM format." }, 400);
      }

      const { error: setErr } = await admin
        .from("schools")
        .update({
          pilot_capacity: capacity,
          default_wake_time: wakeTime,
          reporting_deadline: deadline,
        })
        .eq("id", actor.school_id);

      if (setErr) return reply({ message: "Could not update school settings." }, 500);

      await admin.from("audit_logs").insert({
        school_id: actor.school_id,
        actor_id: user.id,
        action: "school_settings_updated",
        target_table: "schools",
        target_id: actor.school_id,
        metadata: { pilot_capacity: capacity, default_wake_time: wakeTime, reporting_deadline: deadline },
      });

      return reply({ message: "School settings updated successfully." });
    }

    // 7. Send Official Notification (All Students, Specific Class, Teachers, or All)
    if (action === "send_notification") {
      const audience = String(body.audience ?? "all_students");
      const classId = body.class_id ? String(body.class_id) : null;
      const title = String(body.title ?? "").trim().slice(0, 120);
      const messageBody = String(body.body ?? "").trim().slice(0, 600);

      if (!title || !messageBody) {
        return reply({ message: "Enter both a notification title and message." }, 400);
      }

      let recipientIds: string[] = [];

      if (audience === "class" && classId) {
        const { data: enrs } = await admin
          .from("student_enrollments")
          .select("user_id")
          .eq("school_id", actor.school_id)
          .eq("class_id", classId)
          .eq("approval_status", "approved");
        recipientIds = (enrs || []).map((e) => e.user_id).filter(Boolean);
      } else if (audience === "all_students") {
        const { data: enrs } = await admin
          .from("student_enrollments")
          .select("user_id")
          .eq("school_id", actor.school_id)
          .eq("approval_status", "approved");
        recipientIds = (enrs || []).map((e) => e.user_id).filter(Boolean);
      } else if (audience === "teachers") {
        const { data: profs } = await admin
          .from("profiles")
          .select("id")
          .eq("school_id", actor.school_id)
          .eq("role", "teacher")
          .eq("is_active", true);
        recipientIds = (profs || []).map((p) => p.id);
      } else if (audience === "all_school") {
        const { data: profs } = await admin
          .from("profiles")
          .select("id")
          .eq("school_id", actor.school_id)
          .in("role", ["student", "teacher"])
          .eq("is_active", true);
        recipientIds = (profs || []).map((p) => p.id);
      }

      const uniqueRecipients = Array.from(new Set(recipientIds));
      if (uniqueRecipients.length === 0) {
        return reply({ message: "No active recipients found for the selected audience." }, 400);
      }

      const rows = uniqueRecipients.map((rid) => ({
        recipient_id: rid,
        title,
        body: messageBody,
      }));

      const { error: notifErr } = await admin.from("notifications").insert(rows);
      if (notifErr) {
        console.error("NOTIF_INSERT_ERROR:", notifErr.message);
        return reply({ message: "Could not send notification." }, 500);
      }

      await admin.from("audit_logs").insert({
        school_id: actor.school_id,
        actor_id: user.id,
        action: "notification_sent",
        target_table: "notifications",
        target_id: actor.school_id,
        metadata: { audience, class_id: classId, title, recipient_count: uniqueRecipients.length },
      });

      return reply({
        message: `Notification sent to ${uniqueRecipients.length} recipient${uniqueRecipients.length === 1 ? "" : "s"}.`,
      });
    }

    return reply({ message: "Unsupported admin action." }, 400);
  } catch (err) {
    console.error("PRINCIPAL_ADMIN_ERROR:", err instanceof Error ? err.message : String(err));
    return reply({ message: "Administrative action failed." }, 500);
  }
});
