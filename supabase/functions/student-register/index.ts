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

const SCHOOL_NAME = "Vivekananda Higher Secondary School";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: cors });
  }

  if (req.method !== "POST") {
    return reply({ message: "Method not allowed." }, 405);
  }

  let admin: ReturnType<typeof createClient> | null = null;
  let createdUserId: string | null = null;

  try {
    const body = await req.json();
    const { roll_number, class_number, password } = body ?? {};

    // Preserve leading zeros by treating roll_number strictly as text.
    const roll = String(roll_number ?? "").trim();
    const cls = Number(class_number);

    if (
      !/^[0-9]{1,6}$/.test(roll) ||
      ![9, 10, 11, 12].includes(cls) ||
      typeof password !== "string" ||
      password.length < 8 ||
      password.length > 72
    ) {
      return reply(
        {
          message:
            "Enter a valid numeric roll number, select class 9–12, and use a password of 8–72 characters.",
        },
        400,
      );
    }

    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!url || !key) {
      console.error("CONFIG_ERROR: Supabase server credentials missing.");
      return reply(
        { message: "Server configuration error. Contact the administrator." },
        500,
      );
    }

    admin = createClient(url, key, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Look up the school dynamically by name.
    const { data: school, error: schoolError } = await admin
      .from("schools")
      .select("id")
      .eq("name", SCHOOL_NAME)
      .maybeSingle();

    if (schoolError || !school) {
      console.error(
        "SCHOOL_LOOKUP_ERROR:",
        schoolError?.message || "School not found",
      );
      return reply(
        { message: "School configuration error. Contact the administrator." },
        500,
      );
    }

    // Prevent duplicate APPROVED or SUSPENDED enrollments for the same class_number + roll_number.
    // Do NOT block legitimate pending requests if an unverified request exists.
    const { data: existingEnrollments, error: enrollCheckError } = await admin
      .from("student_enrollments")
      .select("id, approval_status, classes!inner(class_number)")
      .eq("school_id", school.id)
      .eq("roll_number", roll)
      .eq("classes.class_number", cls)
      .in("approval_status", ["approved", "suspended"]);

    if (enrollCheckError) {
      console.error("ENROLLMENT_CHECK_ERROR:", enrollCheckError.message);
      return reply(
        { message: "Could not verify registration eligibility. Please try again." },
        500,
      );
    }

    if (existingEnrollments && existingEnrollments.length > 0) {
      return reply(
        {
          message:
            "An approved student account already exists for this class and roll number. Please sign in or contact the school office.",
        },
        409,
      );
    }

    // Unique internal auth identity (never exposed to the student).
    // Using a short random suffix prevents unverified/rejected requests from blocking legitimate students.
    const uniqueSuffix = crypto.randomUUID().slice(0, 8);
    const email = `s${cls}-${roll}-${uniqueSuffix}@login.riseup-vhss.invalid`;

    const { data: userData, error: userError } =
      await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {
          app: "riseup-vhss",
          role: "student",
        },
      });

    if (userError || !userData.user) {
      console.error("AUTH_CREATE_ERROR:", userError?.message);
      return reply(
        {
          message:
            "Registration could not be created. Please check your details and try again.",
        },
        409,
      );
    }

    createdUserId = userData.user.id;

    const { error: profileError } = await admin.from("profiles").insert({
      id: createdUserId,
      school_id: school.id,
      role: "student",
      display_name: null,
      is_active: true,
    });

    if (profileError) {
      console.error("PROFILE_INSERT_ERROR:", profileError.message);
      throw new Error("Could not create student profile.");
    }

    const { error: requestError } = await admin
      .from("registration_requests")
      .insert({
        school_id: school.id,
        user_id: createdUserId,
        class_number: cls,
        roll_number: roll,
        approval_status: "pending",
      });

    if (requestError) {
      console.error("REQUEST_INSERT_ERROR:", requestError.message);
      throw new Error("Could not save registration request.");
    }

    await admin.from("audit_logs").insert({
      school_id: school.id,
      actor_id: createdUserId,
      action: "student_registration_submitted",
      target_table: "registration_requests",
      target_id: createdUserId,
      metadata: { class_number: cls, roll_number: roll },
    });

    return reply({
      message:
        "Registration submitted successfully. Your Principal will verify your details and approve your account.",
    });
  } catch (error) {
    console.error(
      "STUDENT_REGISTRATION_ERROR:",
      error instanceof Error ? error.message : String(error),
    );

    if (admin && createdUserId) {
      const { error: deleteError } =
        await admin.auth.admin.deleteUser(createdUserId);
      if (deleteError) {
        console.error("ROLLBACK_ERROR:", deleteError.message);
      }
    }

    return reply(
      {
        message: "Registration could not be completed. Please try again later.",
      },
      500,
    );
  }
});
