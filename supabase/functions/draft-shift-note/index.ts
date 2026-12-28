import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { handleDraftShiftNote } from "./handler.ts";
import {
  callVertexGenerate,
  parseServiceAccount,
  resolveModelLocation,
  type ServiceAccount,
} from "../extract-pcsp/vertex.ts";

/**
 * draft-shift-note — see handler.ts. Same Vertex AI secrets as extract-pcsp:
 * VERTEX_SERVICE_ACCOUNT_JSON, VERTEX_PROJECT_ID, VERTEX_LOCATION (default
 * `us`). The drafting model comes from platform_ai_settings.drafting_model
 * (GEMINI_DRAFTING_MODEL as a fallback); the location follows the model.
 */
let sa: ServiceAccount | null = null;

Deno.serve((req) =>
  handleDraftShiftNote(req, {
    env: (key) => Deno.env.get(key),
    createClient: (url, key, options) => createClient(url, key, options as never),
    generate: async (model, body) => {
      const saJson = Deno.env.get("VERTEX_SERVICE_ACCOUNT_JSON");
      const projectId = Deno.env.get("VERTEX_PROJECT_ID");
      const location = resolveModelLocation(model, Deno.env.get("VERTEX_LOCATION") || "us");
      if (!saJson || !projectId) return { ok: false, status: 500, reason: "NOT_CONFIGURED", location };
      sa ??= parseServiceAccount(saJson);
      const result = await callVertexGenerate({ sa, projectId, location, model, body });
      return result.ok
        ? { ok: true, json: result.json, location }
        : { ok: false, status: result.status, reason: result.reason, location };
    },
  }),
);
