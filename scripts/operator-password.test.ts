/**
 * Runs the real seed and repair scripts against a stand-in Supabase server and
 * checks what they send and print. The hosted operator must never be given the
 * public demo password.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { PLATFORM_USER_ID } from "../src/data/seed.ts";
import { DEMO_PASSWORD } from "../src/data/types.ts";

const OPERATOR_EMAIL = "platform.owner@complyrer.com";
const MADE_UP_PASSWORD = "made-up-for-this-test-only";

interface Call { method: string; path: string; body: Record<string, unknown> }

/** `accountsExist` answers like a project that is already seeded. The seed is stopped at profiles, right after the accounts. */
async function run(script: string, env: Record<string, string>, accountsExist = false) {
  const calls: Call[] = [];
  const emails = new Map<string, string>();
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const path = new URL(req.url!, "http://local").pathname;
    const body = raw ? JSON.parse(raw) : {};
    calls.push({ method: req.method!, path, body });
    const send = (status: number, value: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(value));
    };
    const user = (id: string, email: string) => ({ id, email, aud: "authenticated", identities: [{ provider: "email" }] });
    if (path === "/auth/v1/admin/users" && req.method === "POST") {
      emails.set(body.id, body.email);
      return accountsExist
        ? send(422, { code: 422, error_code: "email_exists", msg: "A user with this email address has already been registered" })
        : send(200, user(body.id, body.email));
    }
    if (path === "/auth/v1/admin/users") return send(200, { users: [...emails].map(([id, email]) => user(id, email)) });
    if (path.startsWith("/auth/v1/admin/users/")) return send(200, user(path.split("/").pop()!, body.email));
    if (path === "/auth/v1/token") {
      return send(200, { access_token: "a.b.c", refresh_token: "r", token_type: "bearer", expires_in: 3600, user: user(PLATFORM_USER_ID, body.email) });
    }
    if (path === "/auth/v1/logout") { res.writeHead(204); return res.end(); }
    if (path === "/rest/v1/profiles" && req.method === "POST") return send(400, { message: "stopped by the test" });
    if (path === "/rest/v1/memberships") return send(200, [{ id: "on-file" }]);
    return send(200, []);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    const child = spawn(process.execPath, ["--import", "tsx", `scripts/${script}`], {
      // A clean environment, so a real key on this machine is never picked up.
      env: {
        PATH: process.env.PATH,
        SUPABASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
        ...env,
      },
    });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    const code = await new Promise<number | null>((done) => child.on("close", done));
    return { code, output, calls };
  } finally {
    server.close();
  }
}

for (const [name, env] of [
  ["missing", {}],
  ["empty", { PLATFORM_OWNER_PASSWORD: "" }],
  ["the public demo password", { PLATFORM_OWNER_PASSWORD: DEMO_PASSWORD }],
] as [string, Record<string, string>][]) {
  test(`operator repair changes nothing when PLATFORM_OWNER_PASSWORD is ${name}`, async () => {
    const { code, output, calls } = await run("repair-platform-owner.ts", env);
    assert.deepEqual(calls, [], "no request reaches the server");
    assert.equal(code, 1);
    assert.ok(!output.includes(DEMO_PASSWORD), "the password is not printed");
  });
}

test("operator repair changes nothing without an anon key", async () => {
  const { code, output, calls } = await run("repair-platform-owner.ts", {
    PLATFORM_OWNER_PASSWORD: MADE_UP_PASSWORD,
  });
  assert.equal(code, 1);
  assert.deepEqual(calls, [], "no password update reaches the server");
  assert.match(output, /SUPABASE_ANON_KEY/);
  assert.ok(!output.includes(MADE_UP_PASSWORD), "the private password is not printed");
});

test("operator repair sets the private password, checks it, ends old sessions and never prints it", async () => {
  const { code, output, calls } = await run("repair-platform-owner.ts", {
    PLATFORM_OWNER_PASSWORD: MADE_UP_PASSWORD,
    SUPABASE_ANON_KEY: "test-public-key",
  });
  const change = calls.find((call) => call.path === `/auth/v1/admin/users/${PLATFORM_USER_ID}`);
  assert.ok(change?.body.password === MADE_UP_PASSWORD, "the private password is the one sent");
  assert.ok(calls.some((call) => call.path === "/auth/v1/token"), "signs in with it once");
  assert.ok(calls.some((call) => call.path === "/auth/v1/logout"), "ends the operator's sessions");
  assert.equal(code, 0);
  assert.ok(!output.includes(MADE_UP_PASSWORD) && !output.includes(DEMO_PASSWORD), "no password is printed");
});

for (const accountsExist of [false, true]) {
  test(`the seed never sets an operator password (${accountsExist ? "accounts on file" : "new project"})`, async () => {
    const { output, calls } = await run("seed-evergreen.ts", { SUPABASE_ANON_KEY: "test-public-key" }, accountsExist);
    assert.match(output, /stopped by the test/, "the seed got through every account");
    const accounts = calls.filter((call) => call.path.startsWith("/auth/v1/admin/users") && call.method !== "GET");
    const operator = accounts.filter((call) => call.body.email === OPERATOR_EMAIL);
    const staff = accounts.filter((call) => call.body.email !== OPERATOR_EMAIL);
    assert.equal(operator.length, 2, "the operator account is still created and kept up");
    for (const call of operator) assert.ok(!("password" in call.body), `${call.method} sends no operator password`);
    assert.ok(staff.length > 0 && staff.every((call) => call.body.password === DEMO_PASSWORD), "demo staff keep the demo password");
  });
}

test("neither script prints the demo password as the operator's", () => {
  for (const script of ["seed-evergreen.ts", "repair-platform-owner.ts"]) {
    const lines = readFileSync(new URL(script, import.meta.url), "utf8").split("\n");
    const bad = lines.filter((line) => /COMPLYRER-MO/.test(line) && /DEMO_PASSWORD|Evergreen!demo1/.test(line));
    assert.deepEqual(bad, [], script);
  }
});
