/**
 * delete-account: the person deletes their own account (Apple 5.1.1(v)).
 * Stubbed clients only: no network, no database.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { DELETE_RETRY, handleDeleteAccount } from "./handler.ts";

const ENV: Record<string, string> = {
  SUPABASE_URL: "https://example.invalid",
  SUPABASE_ANON_KEY: "anon",
  SUPABASE_SERVICE_ROLE_KEY: "service",
};

interface Stub {
  user?: { id: string } | null;
  rpcError?: { code?: string; message: string } | null;
  paths?: string[];
  softDeleteError?: { message: string } | null;
  /** Files still in the person's signature folder (a retry after a storage failure). */
  leftover?: string[];
}

function deps(stub: Stub) {
  const calls: string[] = [];
  const caller = {
    auth: { getUser: async () => ({ data: { user: stub.user ?? null }, error: null }) },
    rpc: async (name: string) => {
      calls.push(`rpc:${name}`);
      return stub.rpcError
        ? { data: null, error: stub.rpcError }
        : { data: { signaturePaths: stub.paths ?? [] }, error: null };
    },
  };
  const admin = {
    storage: {
      from: (bucket: string) => ({
        list: async (folder: string) => {
          calls.push(`list:${bucket}:${folder}`);
          return { data: (stub.leftover ?? []).map((name) => ({ name })), error: null };
        },
        remove: async (paths: string[]) => {
          calls.push(`remove:${bucket}:${paths.join(",")}`);
          return { error: null };
        },
      }),
    },
    auth: {
      admin: {
        updateUserById: async (id: string, attrs: { ban_duration?: string }) => {
          calls.push(`ban:${id}:${attrs.ban_duration}`);
          return { error: null };
        },
        deleteUser: async (id: string, soft: boolean) => {
          calls.push(`delete:${id}:${soft}`);
          return { error: stub.softDeleteError ?? null };
        },
      },
    },
  };
  return {
    calls,
    deps: {
      env: (k: string) => ENV[k],
      createClient: (_url: string, key: string) => (key === "service" ? admin : caller),
    },
  };
}

const post = (auth = "Bearer token") =>
  new Request("https://example.invalid/delete-account", {
    method: "POST",
    headers: auth ? { Authorization: auth } : {},
  });

test("signed-out requests are refused before anything is touched", async () => {
  const { calls, deps: d } = deps({ user: null });
  const res = await handleDeleteAccount(post(""), d);
  assert.equal(res.status, 401);
  assert.deepEqual(calls, []);
});

test("deletes the data as the person, then the files, then soft-deletes the sign-in", async () => {
  const { calls, deps: d } = deps({ user: { id: "u1" }, paths: ["u1/sig.png", "u1/ini.png"] });
  const res = await handleDeleteAccount(post(), d);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { deleted: true });
  assert.deepEqual(calls, [
    "rpc:prepare_account_deletion",
    "list:user-signatures:u1",
    "remove:user-signatures:u1/sig.png,u1/ini.png",
    "ban:u1:876000h",
    "delete:u1:true",
  ]);
});

test("a refusal from the database is shown to the person and nothing else runs", async () => {
  const message = "You're your agency's only administrator. Give another person the administrator role first.";
  const { calls, deps: d } = deps({ user: { id: "u1" }, rpcError: { code: "P0001", message } });
  const res = await handleDeleteAccount(post(), d);
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { error: message, code: "refused" });
  assert.deepEqual(calls, ["rpc:prepare_account_deletion"]);
});

test("a failure removing the sign-in asks the person to try again", async () => {
  const { deps: d } = deps({ user: { id: "u1" }, softDeleteError: { message: "db down at 10.0.0.1" } });
  const res = await handleDeleteAccount(post(), d);
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: DELETE_RETRY, code: "server_error" });
});

test("a retry still removes signature files left behind by an earlier storage failure", async () => {
  const { calls, deps: d } = deps({ user: { id: "u1" }, paths: [], leftover: ["sig.png", "ini.png"] });
  const res = await handleDeleteAccount(post(), d);
  assert.equal(res.status, 200);
  assert.ok(calls.includes("remove:user-signatures:u1/sig.png,u1/ini.png"), calls.join(" | "));
});
