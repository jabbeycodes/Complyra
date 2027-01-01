import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { ComplyraApi, WorkspaceView } from "./localApi";
import { LocalApi } from "./localApi";
import { HostedApi } from "./hostedApi";
import { demoReadOnlyFetch } from "./demoReadOnly";

/** import.meta.env is undefined outside a Vite bundle (e.g. node tests).
 * NOTE: access import.meta.env directly — assigning import.meta to a variable
 * first defeats Vite's static env replacement and silently drops every
 * VITE_* variable from production bundles (the app then falls back to the
 * local workspace instead of hosted Supabase). */
function viteEnv(): Record<string, string | undefined> {
  return import.meta.env ?? {};
}

export function isSupabaseConfigured() {
  const env = viteEnv();
  return Boolean(env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY);
}

let shared: { url: string; key: string; client: SupabaseClient } | null = null;

/**
 * One client per browser. Every client runs its own auth engine against
 * the same stored session, and they queue on one storage lock: with a
 * client per store and per page, a signed-in session ran dozens of them
 * and pages waiting on the lock took 15+ seconds (full test, 2026-12-05).
 */
export function sharedSupabaseClient(
  url: string,
  key: string,
  make: () => SupabaseClient,
): SupabaseClient {
  if (!shared || shared.url !== url || shared.key !== key) {
    shared = { url, key, client: make() };
  }
  return shared.client;
}

export function resetSharedSupabaseClientForTests() {
  shared = null;
}

export function createSupabaseBrowserClient(): SupabaseClient | null {
  const env = viteEnv();
  const url = env.VITE_SUPABASE_URL;
  const key = env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return sharedSupabaseClient(url, key, () =>
    createClient(url, key, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
      global: { fetch: demoReadOnlyFetch() },
    }),
  );
}

/**
 * When hosted credentials are present, the browser is only a client.
 * The local workspace is used only for development and tests.
 */
export function createApi(): ComplyraApi {
  const client = createSupabaseBrowserClient();
  if (client) return new HostedApi(client);
  // Audit S5: a production bundle without Supabase settings must not quietly
  // become the in-browser demo store (data in localStorage, no real sign-in).
  // The build already refuses this; this is the runtime backstop.
  if (viteEnv().PROD && viteEnv().VITE_DEMO_MODE !== "1") {
    throw new Error(
      "Complyrer is not connected to its database. This build is missing its server settings.",
    );
  }
  return new LocalApi();
}

export type { ComplyraApi, WorkspaceView };
