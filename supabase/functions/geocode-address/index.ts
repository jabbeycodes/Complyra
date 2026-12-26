import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { handleGeocodeAddress } from "./handler.ts";

Deno.serve((req) =>
  handleGeocodeAddress(req, {
    env: (key) => Deno.env.get(key),
    createClient: (url, key, options) => createClient(url, key, options as never),
    fetch: (url, init) => fetch(url, init),
  }),
);
