import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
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
      console.error("APPROVAL_CONFIG_ERROR: Required Supabase secrets are missing.");
      return reply({ message: "Server configuration is incomplete. Contact the administrator." }, 500);
    }

    const caller = createClient(url, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: { user }, error: authError } = await caller.auth.getUser();
    if (authError || !user) return reply({ message: "Your session is invalid. Please sign in again." }, 401);

    const admin = createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: actor, error: actorError } = await admin
      .from("profiles")
      .select("id, school_id, role, is_active")
      .eq("id", user.id)
      .maybeSingle();

    if (actorError) {
      console.error("APPROVAL_ACTOR_LOOKUP_ERROR:", actorError.message);
      return reply({ message: "Could not verify your staff profile." }, 500);
    }
    if (!actor || actor.role !== "principal" || !actor.is_active) {
      return reply({ message: "Active Principal access is required." }, 403);
    }

    const body = await req.json();
    const requestId = String(body.request_id ?? "");
    const decision = String(body.decision ?? "");
    if (!requestId || !["approve", "reject"].includes(decision)) {
      return reply({ message: "Invalid approval request." }, 400);
    }

    const { data: requestRow, error: requestError } = await admin
      .from("registration_requests")
      .select("id, school_id, user_id, class_number, roll_number, approval_status")
      .eq("id", requestId)
      .eq("school_id", actor.school_id)
      .maybeSingle();

    if (requestError) {
      console.error("APPROVAL_REQUEST_LOOKUP_ERROR:", requestError.message);
      return reply({ message: "Could not load the registration request." }, 500);
    }
    if (!requestRow || requestRow.approval_status !== "pending") {
      return reply({ message: "This request is no longer pending. Refresh the dashboard." }, 409);
    }

    const now = new Date().toISOString();

    if (decision === "reject") {
      const rejectionReason = String(body.rejection_reason ?? "").trim().slice(0, 300);
      if (!rejectionReason) {
        return reply({ message: "Please provide a rejection reason for school audit records." }, 400);
      }

      const { error } = await admin.from("registration_requests").update({
        approval_status: "rejected",
        rejection_reason: rejectionReason,
        reviewed_by: user.id,
        reviewed_at: now,
      }).eq("id", requestId).eq("approval_status", "pending");

      if (error) {
        console.error("REJECT_UPDATE_ERROR:", error.message);
        return reply({ message: "Could not reject this request. Ensure migration 008 has been applied." }, 500);
      }

      // Deactivate rejected user's profile so they cannot access protected resources.
      await admin.from("profiles").update({ is_active: false }).eq("id", requestRow.user_id);

      const { error: auditError } = await admin.from("audit_logs").insert({
        school_id: actor.school_id,
        actor_id: user.id,
        action: "registration_rejected",
        target_table: "registration_requests",
        target_id: requestId,
        metadata: {
          class_number: requestRow.class_number,
          roll_number: requestRow.roll_number,
          rejection_reason: rejectionReason,
        },
      });
      if (auditError) console.error("REJECT_AUDIT_ERROR:", auditError.message);

      return reply({ message: "Registration request rejected and recorded in history." });
    }

    const verifiedName = String(body.verified_name ?? "").trim();
    const section = String(body.section ?? "").trim().toUpperCase();
    if (!verifiedName || verifiedName.length > 120 || !/^[A-Z0-9-]{1,10}$/.test(section)) {
      return reply({ message: "Enter the verified student name and a valid section (for example A or B)." }, 400);
    }

    // Prevent duplicate approved/suspended enrollments for the same class_number + roll_number
    const { data: dupEnrollments, error: dupErr } = await admin
      .from("student_enrollments")
      .select("id, classes!inner(class_number)")
      .eq("school_id", actor.school_id)
      .eq("roll_number", requestRow.roll_number)
      .eq("classes.class_number", requestRow.class_number)
      .in("approval_status", ["approved", "suspended"]);

    if (dupErr) {
      console.error("APPROVAL_DUP_CHECK_ERROR:", dupErr.message);
      return reply({ message: "Could not verify existing enrollments." }, 500);
    }
    if (dupEnrollments && dupEnrollments.length > 0) {
      return reply({
        message: `Roll number ${requestRow.roll_number} in Class ${requestRow.class_number} is already enrolled.`,
      }, 409);
    }

    const { data: school, error: schoolError } = await admin
      .from("schools")
      .select("pilot_capacity, default_wake_time, timezone")
      .eq("id", actor.school_id)
      .maybeSingle();

    if (schoolError || !school) {
      console.error("APPROVAL_SCHOOL_LOOKUP_ERROR:", schoolError?.message || "School not found");
      return reply({ message: "Could not read school settings." }, 500);
    }

    const { count: approvedCount, error: countError } = await admin
      .from("student_enrollments")
      .select("id", { count: "exact", head: true })
      .eq("school_id", actor.school_id)
      .eq("approval_status", "approved");

    if (countError) {
      console.error("APPROVAL_CAPACITY_COUNT_ERROR:", countError.message);
      return reply({ message: "Could not check pilot capacity." }, 500);
    }
    if ((approvedCount ?? 0) >= school.pilot_capacity) {
      return reply({ message: `The ${school.pilot_capacity}-student pilot capacity has been reached.` }, 409);
    }

    const { data: classRow, error: classError } = await admin
      .from("classes")
      .upsert({
        school_id: actor.school_id,
        class_number: requestRow.class_number,
        section,
      }, { onConflict: "school_id,class_number,section" })
      .select("id")
      .single();

    if (classError || !classRow) {
      console.error("APPROVAL_CLASS_UPSERT_ERROR:", classError?.message || "Class row missing");
      return reply({ message: "Could not create or find this class section." }, 500);
    }

    const { data: enrollmentRow, error: enrollmentError } = await admin
      .from("student_enrollments")
      .insert({
        school_id: actor.school_id,
        user_id: requestRow.user_id,
        class_id: classRow.id,
        roll_number: requestRow.roll_number,
        approval_status: "approved",
        approved_by: user.id,
        approved_at: now,
      })
      .select("id")
      .single();

    if (enrollmentError || !enrollmentRow) {
      console.error("APPROVAL_ENROLLMENT_INSERT_ERROR:", enrollmentError?.message);
      return reply({
        message: "Could not create the student enrollment. This roll number may already be enrolled.",
      }, 409);
    }

    const { error: profileError } = await admin.from("profiles")
      .update({ display_name: verifiedName, is_active: true })
      .eq("id", requestRow.user_id)
      .eq("school_id", actor.school_id);

    if (profileError) {
      console.error("APPROVAL_PROFILE_UPDATE_ERROR:", profileError.message);
      await admin.from("student_enrollments").delete().eq("id", enrollmentRow.id);
      return reply({ message: "Enrollment was rolled back because the student profile could not be updated." }, 500);
    }

    const { error: requestUpdateError } = await admin.from("registration_requests")
      .update({
        approval_status: "approved",
        reviewed_by: user.id,
        reviewed_at: now,
        assigned_class_id: classRow.id,
        verified_name: verifiedName,
      })
      .eq("id", requestId)
      .eq("approval_status", "pending");

    if (requestUpdateError) {
      console.error("APPROVAL_REQUEST_UPDATE_ERROR:", requestUpdateError.message);
      await admin.from("student_enrollments").delete().eq("id", enrollmentRow.id);
      await admin.from("profiles").update({ display_name: null }).eq("id", requestRow.user_id);
      return reply({ message: "Enrollment was rolled back because the request status could not be updated." }, 500);
    }

    // Initialize alarm schedule and personal study goal for the approved student.
    await admin.from("alarm_schedules").upsert({
      student_id: enrollmentRow.id,
      wake_time: school.default_wake_time || "04:30",
      timezone: school.timezone || "Asia/Kolkata",
      is_enabled: true,
    }, { onConflict: "student_id" });

    await admin.from("student_goals").upsert({
      school_id: actor.school_id,
      student_id: enrollmentRow.id,
      daily_study_minutes: 60,
      target_wake_time: school.default_wake_time || "04:30",
    }, { onConflict: "student_id" });

    // Send a welcome notification to the newly approved student.
    await admin.from("notifications").insert({
      recipient_id: requestRow.user_id,
      title: "Welcome to RISEUP – VHSS",
      body: `Your account has been verified and approved for Class ${requestRow.class_number}-${section}. Target wake-up is 4:30 AM IST.`,
    });

    const { error: auditError } = await admin.from("audit_logs").insert({
      school_id: actor.school_id,
      actor_id: user.id,
      action: "registration_approved",
      target_table: "registration_requests",
      target_id: requestId,
      metadata: {
        verified_name: verifiedName,
        class_number: requestRow.class_number,
        section,
        roll_number: requestRow.roll_number,
      },
    });
    if (auditError) console.error("APPROVAL_AUDIT_ERROR:", auditError.message);

    return reply({
      message: `Student approved successfully — ${verifiedName}, Class ${requestRow.class_number}-${section}, Roll ${requestRow.roll_number}.`,
    });
  } catch (error) {
    console.error("APPROVAL_UNHANDLED_ERROR:", error instanceof Error ? error.message : String(error));
    return reply({ message: "Approval could not be completed. Check the Edge Function logs." }, 500);
  }
});
