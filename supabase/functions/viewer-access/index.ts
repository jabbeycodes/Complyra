import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { handleViewerAccess } from "./handler.ts";

Deno.serve((req) =>
  handleViewerAccess(req, {
    env: (key) => Deno.env.get(key),
    createClient: (url, key, options) => createClient(url, key, options as never),
  }),
);
