/**
 * One Supabase client per browser (full test, 2026-12-05): every caller of
 * createSupabaseBrowserClient made its own client, so a signed-in session
 * ran dozens of auth clients racing for the same storage lock. Pages that
 * waited on that lock (Audit Me, the mobile house cards) took 15+ seconds.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { sharedSupabaseClient, resetSharedSupabaseClientForTests } from "./index";

test("the same settings return the same client", () => {
  resetSharedSupabaseClientForTests();
  let made = 0;
  const factory = () => ({ id: ++made }) as never;
  const a = sharedSupabaseClient("https://x.supabase.co", "key-1", factory);
  const b = sharedSupabaseClient("https://x.supabase.co", "key-1", factory);
  assert.equal(a, b);
  assert.equal(made, 1);
});

test("different settings make a new client", () => {
  resetSharedSupabaseClientForTests();
  let made = 0;
  const factory = () => ({ id: ++made }) as never;
  const a = sharedSupabaseClient("https://x.supabase.co", "key-1", factory);
  const b = sharedSupabaseClient("https://x.supabase.co", "key-2", factory);
  assert.notEqual(a, b);
  assert.equal(made, 2);
});
