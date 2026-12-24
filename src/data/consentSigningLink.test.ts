import { test } from "node:test";
import assert from "node:assert/strict";
import { CONSENT_TOKEN_LENGTH, consentSigningLink, consentSigningRoute } from "./consentSigningLink";

// T499 (2026-12-18): the consent secure-signing link opened the staff Sign in
// page unless its token was exactly 64 lowercase hex characters. These pin
// the route to the signing page for every consent-sign address, and the
// token handling to machine-exact: whole tokens pass unchanged, harmless
// copy damage is undone, and anything short is reported as incomplete.

const token = "0123456789abcdef".repeat(4);

test("a whole link opens with its exact token", () => {
  assert.equal(token.length, CONSENT_TOKEN_LENGTH);
  assert.deepEqual(consentSigningRoute(`#/consent-sign/${token}`), { token, complete: true });
});

test("harmless copy damage is undone without changing the token", () => {
  for (const hash of [
    `#/consent-sign/${token}/`,
    `#/consent-sign/${token}//`,
    `#/consent-sign/${token.toUpperCase()}`,
    `#/consent-sign/%20${token}%20`,
    `#/consent-sign/${encodeURIComponent(token)}`,
  ]) {
    assert.deepEqual(consentSigningRoute(hash), { token, complete: true }, hash);
  }
});

test("a cut-short, empty or malformed token still opens the signing page, marked incomplete", () => {
  for (const [hash, expected] of [
    [`#/consent-sign/${token.slice(0, 57)}`, token.slice(0, 57)],
    [`#/consent-sign/${token.slice(0, 56)}`, token.slice(0, 56)],
    ["#/consent-sign", ""],
    ["#/consent-sign/", ""],
    [`#/consent-sign/${token}z`, `${token}z`],
    [`#/consent-sign/${token}0`, `${token}0`],
    ["#/consent-sign/%E0%A4%A", "%e0%a4%a"],
  ] as const) {
    assert.deepEqual(consentSigningRoute(hash), { token: expected, complete: false }, hash);
  }
});

test("other addresses are not the signing page", () => {
  for (const hash of ["", "#/overview", "#/consents", "#/consent-signing", `#/set-password/${token}`, `#consent-sign/${token}`]) {
    assert.equal(consentSigningRoute(hash), undefined, hash);
  }
});

test("the shared link is built only from a whole token and round-trips exactly", () => {
  const link = consentSigningLink("https://secure.example.test", "/", token);
  assert.equal(link, `https://secure.example.test/#/consent-sign/${token}`);
  assert.deepEqual(consentSigningRoute(new URL(link).hash), { token, complete: true });
  for (const bad of [token.slice(0, 57), token.toUpperCase(), "", `${token}0`, undefined as unknown as string]) {
    assert.throws(() => consentSigningLink("https://secure.example.test", "/", bad), /complete signing link/);
  }
});
