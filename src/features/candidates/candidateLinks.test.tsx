import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { publicRoute } from "../../publicRoutes";
import { isStandaloneHash, parseRouteHash } from "../../navigation/routes";
import { candidateIntakeToken, DEAD_LINK_HELP, DEAD_LINK_MESSAGE, intakeHeading, type PublicIntake } from "./intake";
import PublicCandidateIntake from "./PublicCandidateIntake";
import { ShareLinkBox } from "./CandidateRecord";

// T13 regression pins: the application-packet link and the hiring
// document-request link share one route, one page and one dead end.
const token = "0123456789abcdef".repeat(4);
const base = "https://secure.example.invalid/";
const packetLink = `${base}#/candidate-intake/${token}`;
const documentRequestLink = `${base}#/candidate-intake/${"fedcba9876543210".repeat(4)}`;
const hashOf = (url: string) => url.slice(url.indexOf("#"));

describe("candidate link routing (packet and document request)", () => {
  it("routes a valid packet link and a valid document-request link to the public candidate page", () => {
    assert.deepEqual(publicRoute(hashOf(packetLink)), { kind: "candidate", token });
    assert.deepEqual(publicRoute(hashOf(documentRequestLink)),
      { kind: "candidate", token: "fedcba9876543210".repeat(4) });
  });

  it("keeps a candidate link on the public page however it was pasted", () => {
    assert.equal(candidateIntakeToken(`#/candidate-intake/${token.toUpperCase()}`), token);
    assert.equal(candidateIntakeToken(`#/candidate-intake/${token}.`), token);
    assert.equal(candidateIntakeToken(`#/candidate-intake/${token}%20`), token);
    assert.equal(candidateIntakeToken(`#/candidate-intake/${token}0`), undefined, "65 hex characters is not a token");
  });

  it("sends a truncated or empty candidate link to the dead-end page, never the staff sign-in page", () => {
    // The QA copy carried only the visible part of a single-line field.
    for (const hash of [`#/candidate-intake/${token.slice(0, 51)}`, "#/candidate-intake/", "#/candidate-intake/not-a-token"]) {
      assert.deepEqual(publicRoute(hash), { kind: "candidate", token: "" }, hash);
    }
  });

  it("leaves workspace addresses to the signed-in app", () => {
    assert.equal(publicRoute("#/overview"), null);
    assert.equal(publicRoute(""), null);
    assert.equal(publicRoute("#/candidate-intakes"), null);
  });

  it("resolves a candidate link the same way signed in: the page the link names, not Overview", () => {
    // The public route is decided from the address alone, ahead of the
    // session-backed workspace, and the workspace router treats a candidate
    // address as standalone, so it never rewrites it to Overview.
    for (const hash of [hashOf(documentRequestLink), `#/candidate-intake/${token.slice(0, 51)}`]) {
      assert.equal(publicRoute(hash)?.kind, "candidate");
      assert.equal(isStandaloneHash(hash), true);
      assert.equal(parseRouteHash(hash), null);
    }
  });
});

describe("candidate link page", () => {
  const followUp: PublicIntake = { agency: "Test agency", followUp: true, consentText: null, fields: { resume: "required" } };

  it("names the candidate on a document-request link the way the packet link does", () => {
    assert.equal(intakeHeading({ ...followUp, followUp: false, invitedName: "the test candidate" }),
      "Application packet for the test candidate");
    assert.equal(intakeHeading({ ...followUp, candidateName: "the test candidate" }), "Documents for the test candidate");
    assert.equal(intakeHeading(followUp), "Send documents to Test agency", "an unnamed legacy request still reads sensibly");
  });

  it("shows the shared dead end for a link with no usable token", () => {
    const html = renderToStaticMarkup(<PublicCandidateIntake token="" />);
    assert.ok(html.includes(DEAD_LINK_MESSAGE));
    assert.ok(html.includes(DEAD_LINK_HELP));
    assert.ok(html.includes("candidate-intake-public"));
    assert.doesNotMatch(html, /<form|Sign in|Opening application/);
  });

  it("opens a valid token by loading it, not by showing the dead end", () => {
    const html = renderToStaticMarkup(<PublicCandidateIntake token={token} />);
    assert.ok(html.includes("Opening application"));
    assert.ok(!html.includes(DEAD_LINK_MESSAGE));
  });
});

describe("one-time candidate link box", () => {
  it("shows the whole document-request URL as text, with no single-line field to clip it", () => {
    const html = renderToStaticMarkup(<ShareLinkBox link={documentRequestLink} label="Private document request link"
      onCopy={() => undefined} onHide={() => undefined} />);
    assert.ok(html.includes(`>${documentRequestLink}<`), "every token character is visible text");
    assert.doesNotMatch(html, /<input/);
    assert.doesNotMatch(html, /<a /, "not clickable: HR opening it would mark the packet started");
    assert.ok(html.includes("Private document request link"));
  });
});
