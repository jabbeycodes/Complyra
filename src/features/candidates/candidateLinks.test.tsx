import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { publicRoute } from "../../publicRoutes";
import { isStandaloneHash, parseRouteHash } from "../../navigation/routes";
import { candidateIntakeToken, DEAD_LINK_MESSAGE, INCOMPLETE_LINK_HELP, INCOMPLETE_LINK_MESSAGE } from "./intake";
import PublicCandidateIntake from "./PublicCandidateIntake";

// T13: the application-packet link and the document-request link share one
// address and one page, and a damaged copy stays on that page.
const token = "0123456789abcdef".repeat(4);

describe("candidate link routing", () => {
  it("opens the candidate page for a whole link, however it was pasted", () => {
    for (const pasted of [token, token.toUpperCase(), `${token}.`, `${token}%20`, `${token}?utm_source=mail`]) {
      assert.deepEqual(publicRoute(`#/candidate-intake/${pasted}`), { kind: "candidate", token }, pasted);
    }
  });

  it("never guesses a token from text that is not exactly 64 hex characters", () => {
    for (const bad of [token.slice(0, 63), `${token}0`, `x${token}`, token.replace("0", "g")]) {
      assert.equal(candidateIntakeToken(`#/candidate-intake/${bad}`), undefined, bad);
    }
  });

  it("keeps a damaged link on the candidate page, signed in or out, and the app router leaves it alone", () => {
    for (const hash of [`#/candidate-intake/${token.slice(0, 51)}`, `#/candidate-intake/${token}0`,
      "#/candidate-intake", "#/candidate-intake/", "#/candidate-intake/not-a-token"]) {
      assert.deepEqual(publicRoute(hash), { kind: "candidate", token: "" }, hash);
      assert.equal(isStandaloneHash(hash), true, hash);
      assert.equal(parseRouteHash(hash), null, hash);
    }
  });

  it("leaves workspace addresses to the signed-in app", () => {
    for (const hash of ["", "#/overview", "#/candidate-intakes"]) assert.equal(publicRoute(hash), null, hash);
  });

  it("still routes every other public link", () => {
    assert.deepEqual(publicRoute(`#/employee-activate/${token}`), { kind: "activation", token });
    assert.deepEqual(publicRoute(`#/cover-sheet/${token}`), { kind: "cover", token });
    assert.deepEqual(publicRoute(`#/family-activate/${token}`), { kind: "family", token });
    assert.deepEqual(publicRoute(`#/family-activate/${token.slice(0, 53)}`), { kind: "family", token: token.slice(0, 53) });
  });
});

describe("candidate link page", () => {
  it("says a cut-short link is not complete, with no form and no sign-in", () => {
    const html = renderToStaticMarkup(<PublicCandidateIntake token="" />);
    assert.ok(html.includes(INCOMPLETE_LINK_MESSAGE));
    assert.ok(html.includes(INCOMPLETE_LINK_HELP));
    assert.ok(!html.includes(DEAD_LINK_MESSAGE), "it was not used or revoked");
    assert.doesNotMatch(html, /<form|Sign in|Opening application/);
  });

  it("loads a whole link instead of judging it", () => {
    const html = renderToStaticMarkup(<PublicCandidateIntake token={token} />);
    assert.ok(html.includes("Opening application"));
    assert.ok(!html.includes(INCOMPLETE_LINK_MESSAGE));
  });
});
