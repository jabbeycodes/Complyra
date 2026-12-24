import { test } from "node:test";
import assert from "node:assert/strict";
import { passwordResetLink, setPasswordRoute } from "./passwordRecovery";
import { isStandaloneHash } from "../navigation/routes";

const TOKEN = "0123456789abcdef".repeat(4);

test("T495: an exact 64-hex set-password link is a complete route", () => {
  assert.equal(TOKEN.length, 64);
  assert.deepEqual(setPasswordRoute(`#/set-password/${TOKEN}`), { token: TOKEN, complete: true });
  const link = passwordResetLink(TOKEN);
  assert.deepEqual(setPasswordRoute(new URL(link).hash), { token: TOKEN, complete: true });
});

test("T495: a cut-short, empty or malformed token still belongs to the set-password page", () => {
  // The retest's truncation artifact: 56 of 64 characters.
  assert.deepEqual(setPasswordRoute(`#/set-password/${TOKEN.slice(0, 56)}`), {
    token: TOKEN.slice(0, 56),
    complete: false,
  });
  assert.deepEqual(setPasswordRoute("#/set-password/"), { token: "", complete: false });
  assert.deepEqual(setPasswordRoute("#/set-password"), { token: "", complete: false });
  assert.equal(setPasswordRoute(`#/set-password/${TOKEN}zz`)?.complete, false);
  assert.equal(setPasswordRoute("#/set-password/%E0%A4%A")?.complete, false, "bad escapes do not throw");
  for (const hash of [`#/set-password/${TOKEN}`, "#/set-password/abc", "#/set-password"]) {
    assert.ok(isStandaloneHash(hash), `${hash} is never rewritten by the router`);
  }
});

test("T495: harmless copy damage is forgiven (case, trailing slash, encoding, spaces)", () => {
  assert.equal(setPasswordRoute(`#/set-password/${TOKEN.toUpperCase()}`)?.complete, true);
  assert.equal(setPasswordRoute(`#/set-password/${TOKEN}/`)?.complete, true);
  assert.equal(setPasswordRoute(`#/set-password/${TOKEN}%20`)?.complete, true);
});

test("other addresses are not set-password routes", () => {
  assert.equal(setPasswordRoute(""), undefined);
  assert.equal(setPasswordRoute("#/overview"), undefined);
  assert.equal(setPasswordRoute("#/set-passwords/abc"), undefined);
  assert.equal(setPasswordRoute(`#/employee-activate/${TOKEN}`), undefined);
});
