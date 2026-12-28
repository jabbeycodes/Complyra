import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { clientIp } from "../sign-in/handler.ts";
import { sendAccountLinkEmail } from "../_shared/account-link.ts";
import { cors, json, recoveryLink } from "../_shared/password-recovery.ts";

async function sendRecovery(admin: SupabaseClient, code: string, username: string, ip: string) {
  const { data, error } = await admin.rpc("issue_self_password_recovery", {
    p_code: code, p_username: username, p_ip: ip,
  });
  if (error) throw new Error("Could not issue a recovery link.");
  const entry = data?.[0];
  if (!entry) return;
  const link = recoveryLink(entry.token);
  const sent = await sendAccountLinkEmail(entry.email, "Set your Complyrer password",
    `Use this link within one hour to set your password: ${link}\n\nIf you did not request recovery, you can ignore this email.`);
  if (!sent) throw new Error("Recovery email could not be sent.");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const body = await req.json().catch(() => null);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  // T495: the set-password page asks on OPEN whether its link can still be
  // used, without using it up. 410 = definitely not (expired, used,
  // replaced); anything else lets the page show the form, whose submit is
  // checked again in full.
  if (body?.action === "check") {
    const token = body.token;
    if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token)) {
      return json({ error: "This link is invalid, expired, or already used." }, 410);
    }
    const { data, error } = await admin.rpc("password_recovery_link_usable", { p_token: token });
    if (error) return json({ error: "Could not check the link." }, 500);
    return data === true ? json({ usable: true }) : json({ error: "This link is invalid, expired, or already used." }, 410);
  }

  if (body?.action === "redeem") {
    const { token, password } = body;
    if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token) ||
        typeof password !== "string" || password.length < 8 ||
        new TextEncoder().encode(password).length > 72) {
      return json({ error: "Check the link and choose a password between 8 characters and 72 bytes." }, 400);
    }
    const { data, error } = await admin.rpc("redeem_password_recovery", {
      p_token: token, p_password: password,
    });
    if (error) return json({ error: "Could not set the password. Try again." }, 500);
    if (!data) return json({ error: "This link is invalid, expired, or already used." }, 400);
    return json({ requestedBy: data });
  }

  const code = typeof body?.agencyCode === "string" ? body.agencyCode.trim() : "";
  const username = typeof body?.username === "string" ? body.username.trim() : "";
  if (code && username && code.length <= 40 && username.length <= 80) {
    EdgeRuntime.waitUntil(sendRecovery(admin, code, username, clientIp(req)).catch((error) => {
      console.error(error instanceof Error ? error.message : "Password recovery delivery failed.");
    }));
  }
  // Account resolution, throttling and delivery all happen after this response.
  return json({ accepted: true }, 202);
});
