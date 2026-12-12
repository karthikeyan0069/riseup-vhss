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
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ message: "Method not allowed." }, 405);

  try {
    const body = await req.json();
    const roll = String(body?.login_id ?? "").trim();
    const cls = Number(body?.class_number);
    const password = body?.password;

    if (
      !/^[0-9]{1,6}$/.test(roll) ||
      ![9, 10, 11, 12].includes(cls) ||
      typeof password !== "string" ||
      password.length < 8
    ) {
      return reply(
        { message: "Enter a valid roll number, class (9–12), and password." },
        400,
      );
    }

    const url = Deno.env.get("SUPABASE_URL");
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const anon = Deno.env.get("SUPABASE_ANON_KEY");
    if (!url || !service || !anon) {
      return reply({ message: "Server configuration is incomplete." }, 500);
    }

    const admin = createClient(url, service, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: school } = await admin
      .from("schools")
      .select("id")
      .eq("name", SCHOOL_NAME)
      .maybeSingle();

    if (!school) {
      return reply({ message: "School configuration not found." }, 500);
    }

    // 1. Check authoritative student_enrollments for this class_number + roll_number
    const { data: enrollment } = await admin
      .from("student_enrollments")
      .select("id, user_id, approval_status, classes!inner(class_number)")
      .eq("school_id", school.id)
      .eq("roll_number", roll)
      .eq("classes.class_number", cls)
      .maybeSingle();

    if (enrollment) {
      if (enrollment.approval_status === "suspended") {
        return reply(
          { message: "Your account is currently suspended. Contact the school office." },
          403,
        );
      }
      if (enrollment.approval_status !== "approved" || !enrollment.user_id) {
        return reply(
          { message: "Your account is not active for login. Contact the school office." },
          403,
        );
      }

      const { data: profile } = await admin
        .from("profiles")
        .select("is_active, role")
        .eq("id", enrollment.user_id)
        .maybeSingle();

      if (!profile || !profile.is_active || profile.role !== "student") {
        return reply(
          { message: "This account is inactive. Contact the school office." },
          403,
        );
      }

      // Resolve internal auth email server-side without ever exposing it to the client.
      const { data: userRes, error: userErr } = await admin.auth.admin.getUserById(
        enrollment.user_id,
      );

      if (userErr || !userRes?.user?.email) {
        return reply({ message: "Invalid login details." }, 401);
      }

      const authClient = createClient(url, anon, {
        auth: { autoRefreshToken: false, persistSession: false },
      });

      const { data: signInData, error: signInErr } =
        await authClient.auth.signInWithPassword({
          email: userRes.user.email,
          password,
        });

      if (signInErr || !signInData.session) {
        return reply({ message: "Invalid roll number, class, or password." }, 401);
      }

      return reply({
        access_token: signInData.session.access_token,
        refresh_token: signInData.session.refresh_token,
        role: "student",
      });
    }

    // 2. Not yet enrolled — check registration_requests for helpful status feedback
    const { data: requests } = await admin
      .from("registration_requests")
      .select("approval_status")
      .eq("school_id", school.id)
      .eq("class_number", cls)
      .eq("roll_number", roll)
      .order("created_at", { ascending: false })
      .limit(1);

    const latest = requests?.[0];
    if (latest?.approval_status === "pending") {
      return reply(
        { message: "Your registration is awaiting Principal approval." },
        403,
      );
    }
    if (latest?.approval_status === "rejected") {
      return reply(
        {
          message:
            "Your registration request was not approved. Please contact the school office or submit a new registration.",
        },
        403,
      );
    }

    return reply({ message: "Invalid roll number, class, or password." }, 401);
  } catch (err) {
    console.error("STUDENT_LOGIN_ERROR:", err instanceof Error ? err.message : String(err));
    return reply(
      { message: "Login could not be completed. Please try again later." },
      500,
    );
  }
});
