import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { json, cors, recoveryLink } from "../_shared/password-recovery.ts";
import { DEMO_READ_ONLY_MESSAGE, demoWritesLocked } from "../_shared/demo-lock.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const authorization = req.headers.get("Authorization");
  if (!authorization) return json({ error: "Sign in to reset passwords." }, 401);

  const caller = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });
  if (await demoWritesLocked(caller)) return json({ error: DEMO_READ_ONLY_MESSAGE }, 403);
  const body = await req.json().catch(() => null);
  const target = typeof body?.userId === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.userId)
    ? body.userId : null;
  const { data, error } = await caller.rpc("issue_staff_password_reset", {
    p_target: target,
    p_reason: typeof body?.reason === "string" ? body.reason : null,
    p_confirmed: body?.confirmed === true,
  });
  if (error?.code === "PT401" || error?.code === "PGRST301") {
    return json({ error: "Your session has ended. Sign in again." }, 401);
  }
  if (error?.code === "42501") return json({ error: error.message }, 403);
  if (error?.code === "22023") return json({ error: error.message }, 400);
  if (error || !data) return json({ error: "Could not reset that password." }, 500);
  return json({ link: recoveryLink(data) });
});
