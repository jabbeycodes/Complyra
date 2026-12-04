import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers });
}

async function sendActivationEmail(email: string, token: string, username: string, agencyCode: string): Promise<boolean> {
  const key = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("ACTIVATION_EMAIL_FROM");
  const origin = Deno.env.get("ACTIVATION_APP_URL");
  if (!key || !from || !origin) return false;
  try {
    const target = new URL(origin);
    if (target.protocol !== "https:" || target.username || target.password) return false;
    target.hash = `/employee-activate/${token}`;
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      signal: AbortSignal.timeout(8000),
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from, to: [email], subject: "Activate your ComplyRer employee account",
        text: `Your employer has invited you to ComplyRer. Open this link within three days to choose your password:\n\n${target.href}\n\nProvider code: ${agencyCode}\nUsername: ${username}`,
      }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  try {
    const raw = await request.text();
    if (raw.length > 12000) return json({ error: "Request is too large." }, 413);
    const input = JSON.parse(raw);
    const url = Deno.env.get("SUPABASE_URL")!;
    const db = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    if (input.action === "activate") {
      const password = input.password;
      if (typeof password !== "string" || password.length < 12 || new TextEncoder().encode(password).length > 72) {
        return json({ error: "Choose a password with at least 12 characters and at most 72 UTF-8 bytes." }, 400);
      }
      if (typeof input.token !== "string" || !/^[0-9a-f]{64}$/.test(input.token)) {
        return json({ error: "Activation link is unavailable." }, 410);
      }
      const claim = crypto.randomUUID();
      const { data: employee, error: claimError } = await db.rpc("employee_activation_claim", {
        p_token: input.token, p_claim: claim,
      });
      if (claimError) return json({ error: "Could not verify the activation link." }, 503);
      if (!employee) return json({ error: "Activation link is expired, revoked, or already in use." }, 410);

      const { error: passwordError } = await db.auth.admin.updateUserById(employee, { password });
      if (passwordError) {
        if (passwordError.status && passwordError.status >= 400 && passwordError.status < 500) {
          await db.rpc("employee_activation_finish", { p_employee: employee, p_claim: claim, p_success: false });
          return json({ error: "Choose a stronger password and try again." }, 400);
        }
        return json({ error: "Account activation could not be confirmed. Contact HR for a fresh invitation." }, 503);
      }
      const { data: activated, error } = await db.rpc("employee_activation_finish", {
        p_employee: employee, p_claim: claim, p_success: true,
      });
      if (error || !activated) return json({ error: "Account activation could not be confirmed. Contact HR." }, 503);
      return json({ activated: true });
    }

    const bearer = request.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
    if (!bearer) return json({ error: "Sign in to invite an employee." }, 401);
    const { data: { user }, error: authError } = await db.auth.getUser(bearer);
    if (authError || !user) return json({ error: "Sign in to invite an employee." }, 401);

    const agencyId = input.agencyId;
    const username = typeof input.username === "string" ? input.username.trim().toLowerCase() : "";
    if (typeof agencyId !== "string" || !/^[a-z0-9.]{3,40}$/.test(username)) {
      return json({ error: "Choose an agency and a username with 3–40 letters, numbers, or dots." }, 400);
    }
    const { data: membership } = await db.from("memberships").select("role_key, expires_on")
      .eq("agency_id", agencyId).eq("user_id", user.id).maybeSingle();
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    if (!membership || (membership.expires_on && membership.expires_on < today)) {
      return json({ error: "Employee invitations are unavailable." }, 403);
    }
    const [{ data: role }, { data: profile }, { data: agency }] = await Promise.all([
      db.from("agency_roles").select("permissions").eq("agency_id", agencyId).eq("template_key", membership.role_key).maybeSingle(),
      db.from("profiles").select("active").eq("id", user.id).maybeSingle(),
      db.from("agencies").select("agency_code").eq("id", agencyId).eq("active", true).eq("status", "active").maybeSingle(),
    ]);
    if (!role?.permissions?.["members.invite"] || !profile?.active || !agency ||
      (input.roleKey === "administrator" && membership.role_key !== "administrator") ||
      (input.candidateId && !["hr", "administrator"].includes(membership.role_key))) {
      return json({ error: "Employee invitations are unavailable." }, 403);
    }

    const authEmail = `${username}@${agency.agency_code.toLowerCase()}.complyrer.user`;
    const { data: created, error: createError } = await db.auth.admin.createUser({
      email: authEmail, email_confirm: true,
    });
    if (createError || !created.user) {
      return json({ error: "Could not reserve the account. Check that the username is available." }, 409);
    }
    const employeeId = created.user.id;
    const { data: provisioned, error: provisionError } = await db.rpc("employee_provision", {
      p_actor: user.id, p_agency: agencyId, p_employee: employeeId,
      p_candidate: input.candidateId || null, p_input: { ...input, username },
    });
    if (provisionError || !provisioned) {
      // Deleting an already provisioned profile would also erase its assignments.
      // Compensate only after the database confirms that the profile is unassigned.
      const { data: current } = await db.from("profiles").select("home_agency_id").eq("id", employeeId).maybeSingle();
      if (current?.home_agency_id === null) await db.auth.admin.deleteUser(employeeId);
      const message = provisionError?.code === "P0001" ? provisionError.message : "Could not provision the employee.";
      return json({ error: message }, 400);
    }
    const emailSent = input.sendEmail === true &&
      await sendActivationEmail(provisioned.email, provisioned.token, username, agency.agency_code);
    if (input.sendEmail === true) {
      await db.from("audit_events").insert({
        agency_id: agencyId, actor_id: user.id, target_type: "profile", target_id: employeeId,
        action: emailSent ? "employee.invitation_emailed" : "employee.invitation_email_unconfirmed",
      });
    }
    return json({ employeeId, token: provisioned.token, emailSent });
  } catch {
    return json({ error: "The employee invitation could not be completed." }, 500);
  }
});
