/** T779: what HR and the person asked see under an identity row. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { BinderAsk, type BinderAsks } from "./BinderAsk";
import type { BinderRequest } from "../../data/binderRequests";
import type { DerivedBinderItem } from "../../data/newHireBinder";

const DAY = 86_400_000;
const request = (over: Partial<BinderRequest> = {}): BinderRequest => ({
  id: "r1", agencyId: "a", staffId: "s", itemKey: "drivers-license", requestedByName: "HR Person",
  requestedAt: new Date(Date.now() - DAY).toISOString(), expiresAt: new Date(Date.now() + 6 * DAY).toISOString(),
  cancelledAt: null, answeredAt: null, ...over,
});
const asks = (rows: BinderRequest[] | null, over: Partial<BinderAsks> = {}): BinderAsks => ({
  rows, failed: false, busy: false, error: "", ask: async () => {}, cancel: async () => {}, ...over,
});
const row = (over: object = {}): DerivedBinderItem => ({
  item: { key: "drivers-license", label: "Driver's license copy", kind: "certificate", matchKeys: [] },
  status: "missing", satisfied: false, document: null, required: true, note: "", ...over,
} as unknown as DerivedBinderItem);
const text = (state: BinderAsks, mode: "hr" | "self", item = row()) =>
  renderToStaticMarkup(<BinderAsk row={item} asks={state} mode={mode} staffName="Test Worker" />)
    .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("T779 in-app identity request", () => {
  it("HR can ask any staff member; no Candidate intake application is needed", () => {
    assert.match(text(asks([]), "hr"), /Test Worker gets a notice that opens their own binder.*Ask in the app/);
  });
  it("an open request shows who asked, until when, and Cancel instead of Ask", () => {
    const shown = text(asks([request()]), "hr");
    assert.match(shown, /waiting for Test Worker.*HR Person asked on .*Open until .*Cancel request/);
    assert.doesNotMatch(shown, /Ask in the app|Ask again/);
  });
  it("an expired request says so and can be asked again", () => {
    assert.match(text(asks([request({ expiresAt: new Date(Date.now() - 1000).toISOString() })]), "hr"), /with no upload.*Ask again in the app/);
  });
  it("nothing is asked for when a copy is on file; a returned copy can be", () => {
    assert.equal(text(asks([]), "hr", row({ document: { status: "on_file" } })), "");
    assert.match(text(asks([]), "hr", row({ document: { status: "returned" } })), /Ask in the app/);
  });
  it("the person sees only an open request, and never the HR controls", () => {
    assert.match(text(asks([request()]), "self"), /^HR asked for this\. Upload a copy by [A-Z][a-z]{2} \d+, \d{4}\.$/);
    for (const over of [{ cancelledAt: "2026-12-01T00:00:00Z" }, { answeredAt: "2026-12-01T00:00:00Z" }, { expiresAt: "2020-01-01T00:00:00Z" }]) {
      assert.equal(text(asks([request(over)]), "self"), "");
    }
    assert.equal(text(asks([]), "self"), "");
  });
  it("requests that could not be read are never shown as none", () => {
    const shown = text(asks(null, { failed: true }), "hr");
    assert.match(shown, /could not be read/);
    assert.doesNotMatch(shown, /Ask in the app/);
  });
  it("other binder rows offer no request", () => {
    assert.equal(text(asks([]), "hr", row({ item: { key: "mvr", label: "MVR", kind: "document", matchKeys: [] } })), "");
  });
});
