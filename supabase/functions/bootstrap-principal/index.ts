import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// One-time private recovery/bootstrap endpoint for the school's authorised Principal.
// Invoke only from a private terminal. Delete this function and its secret after use.
const ALLOWED_PRINCIPAL_EMAIL = "novaadigitalhub@gmail.com";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

function safeCompare(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

async function findAuthUserByEmail(admin: any, email: string) {
  // Supabase Admin listUsers is paginated. The school deployment is small; cap
  // the scan so this recovery endpoint cannot run indefinitely.
  for (let page = 1; page <= 10; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(`AUTH_USER_LOOKUP_FAILED: ${error.message}`);
    const match = data.users.find((u) => (u.email ?? "").toLowerCase() === email);
    if (match) return match;
    if (data.users.length < 1000) break;
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ message: "Method not allowed." }, 405);

  try {
    const body = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json({ message: "Invalid request body." }, 400);
    }

    const expectedSecret = Deno.env.get("PRINCIPAL_BOOTSTRAP_SECRET") ?? "";
    const suppliedSecret = typeof body.bootstrap_secret === "string" ? body.bootstrap_secret : "";
    if (!expectedSecret || !suppliedSecret || !safeCompare(suppliedSecret, expectedSecret)) {
      return json({ message: "Forbidden." }, 403);
    }

    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    const displayName = typeof body.display_name === "string" ? body.display_name.trim() : "";
    if (email !== ALLOWED_PRINCIPAL_EMAIL) {
      return json({ message: "This recovery endpoint is restricted to the configured school Principal email." }, 403);
    }
    if (password.length < 12 || password.length > 128 || !displayName || displayName.length > 120) {
      return json({ message: "Use a password of 12–128 characters and enter a valid Principal display name." }, 400);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceRoleKey) {
      console.error("BOOTSTRAP_CONFIG_ERROR: SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing.");
      return json({ message: "Server configuration is incomplete. Check the Edge Function secrets." }, 500);
    }

    const admin = createClient(url, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: school, error: schoolError } = await admin
      .from("schools")
      .select("id")
      .eq("name", "Vivekananda Higher Secondary School")
      .single();
    if (schoolError || !school) {
      console.error("BOOTSTRAP_SCHOOL_LOOKUP_ERROR:", schoolError?.message);
      return json({ message: "School record could not be found. Verify the schools table and service-role database permissions." }, 500);
    }

    // Reuse the existing Auth identity when it exists. This repairs the common
    // case where Auth user exists but the matching public.profiles row is absent.
    let authUser = await findAuthUserByEmail(admin, email);
    if (!authUser) {
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { app: "riseup-vhss", role: "principal" },
      });
      if (error || !data.user) {
        console.error("BOOTSTRAP_AUTH_CREATE_ERROR:", error?.message);
        return json({ message: "Could not create the Principal Auth account. Check Auth logs." }, 500);
      }
      authUser = data.user;
    } else {
      const { data, error } = await admin.auth.admin.updateUserById(authUser.id, {
        password,
        email_confirm: true,
        user_metadata: { ...authUser.user_metadata, app: "riseup-vhss", role: "principal" },
      });
      if (error || !data.user) {
        console.error("BOOTSTRAP_AUTH_UPDATE_ERROR:", error?.message);
        return json({ message: "The existing Principal Auth account could not be recovered." }, 500);
      }
      authUser = data.user;
    }

    const { data: existingProfile, error: profileLookupError } = await admin
      .from("profiles")
      .select("id, school_id, role, is_active")
      .eq("id", authUser.id)
      .maybeSingle();
    if (profileLookupError) {
      console.error("BOOTSTRAP_PROFILE_LOOKUP_ERROR:", profileLookupError.message);
      return json({ message: "Could not inspect the Principal profile." }, 500);
    }

    if (existingProfile && (existingProfile.role !== "principal" || existingProfile.school_id !== school.id)) {
      return json({ message: "This Auth account is already linked to a different role or school. No profile changes were made." }, 409);
    }

    const { data: otherPrincipal, error: principalLookupError } = await admin
      .from("profiles")
      .select("id")
      .eq("school_id", school.id)
      .eq("role", "principal");
    if (principalLookupError) {
      console.error("BOOTSTRAP_EXISTING_PRINCIPAL_LOOKUP_ERROR:", principalLookupError.message);
      return json({ message: "Could not verify the existing Principal profile." }, 500);
    }
    if ((otherPrincipal ?? []).some((p) => p.id !== authUser!.id)) {
      return json({ message: "A different Principal profile already exists. No second Principal was created." }, 409);
    }

    const { error: saveProfileError } = await admin.from("profiles").upsert({
      id: authUser.id,
      school_id: school.id,
      role: "principal",
      display_name: displayName,
      is_active: true,
    }, { onConflict: "id" });
    if (saveProfileError) {
      console.error("BOOTSTRAP_PROFILE_SAVE_ERROR:", saveProfileError.message);
      return json({ message: "Auth account is ready, but the Principal profile could not be saved. Check profiles table permissions and constraints." }, 500);
    }

    const { error: auditError } = await admin.from("audit_logs").insert({
      school_id: school.id,
      actor_id: authUser.id,
      action: "principal_account_repaired",
      target_table: "profiles",
      target_id: authUser.id,
      metadata: { email, method: existingProfile ? "existing_profile_recovered" : "profile_created_or_repaired" },
    });
    if (auditError) console.error("BOOTSTRAP_AUDIT_WARNING:", auditError.message);

    return json({
      success: true,
      message: "Principal account is ready. Sign in using the configured Principal email and the new password you entered privately. Delete this one-time function and remove PRINCIPAL_BOOTSTRAP_SECRET now.",
    });
  } catch (error) {
    console.error("PRINCIPAL_BOOTSTRAP_UNEXPECTED_ERROR:", error);
    return json({ message: "Principal recovery failed. Check the bootstrap-principal Edge Function logs." }, 500);
  }
});
