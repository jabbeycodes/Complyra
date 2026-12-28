import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { agencyLogoDataUrl, EDGE_LOGO_MAX_BYTES } from "../_shared/agencyLogo.ts";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, apikey",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers });
  if (request.method !== "POST") return new Response(null, { status: 405, headers });
  let logo: string | null = null;
  try {
    const body = await request.text();
    if (body.length <= 256) {
      const { token } = JSON.parse(body);
      if (typeof token === "string" && /^[0-9a-f]{64}$/.test(token)) {
        const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
          { auth: { persistSession: false } });
        const { data: path } = await db.rpc("candidate_intake_logo", { p_token: token });
        if (typeof path === "string") {
          const { data: file } = await db.storage.from("agency-assets").download(path);
          if (file && file.size <= EDGE_LOGO_MAX_BYTES) logo = agencyLogoDataUrl(new Uint8Array(await file.arrayBuffer()));
        }
      }
    }
  } catch {
    // The name remains visible if agency artwork is absent or unreadable.
  }
  return new Response(JSON.stringify({ logo }), { headers });
});
