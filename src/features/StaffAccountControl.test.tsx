import { it } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { StaffAccountPanel } from "./StaffAccountControl";
import StaffStatusBadge from "./StaffStatusBadge";
import type { StaffAccountView } from "../data/staffDeactivation";

const view = (patch: Partial<StaffAccountView> = {}): StaffAccountView =>
  ({ status: "active", blocked: null, upcomingShifts: 0, clockedIn: false, shiftInProgress: false, history: [], ...patch });
const render = (status: StaffAccountView) => renderToStaticMarkup(
  <StaffAccountPanel name="Test Worker" view={status} onChange={async () => {}} />,
);

it("an active account offers Deactivate and says what it means", () => {
  const html = render(view());
  assert.match(html, />Deactivate account</);
  assert.match(html, /can sign in/);
  assert.doesNotMatch(html, /Reactivate/);
});

it("a deactivated account says sign-in is off and offers Reactivate", () => {
  const html = render(view({ status: "deactivated", history: [{
    id: "1", reason: "Resigned", deactivatedBy: "Test HR", deactivatedAt: "2026-12-20T15:00:00Z",
    reactivatedBy: null, reactivatedAt: null, reactivatedReason: null,
  }] }));
  assert.match(html, /Sign-in is off/);
  assert.match(html, />Reactivate account</);
  assert.doesNotMatch(html, />Deactivate account</);
  assert.match(html, /Deactivated by Test HR/);
  assert.match(html, /Resigned/);
});

it("a blocked account shows the reason instead of a button", () => {
  const html = render(view({ blocked: "You cannot deactivate your own account. Ask another administrator." }));
  assert.match(html, /You cannot deactivate your own account/);
  assert.doesNotMatch(html, /<button/);
});

it("every status is words plus an icon, never colour alone", () => {
  for (const [status, words] of [["active", "Active"], ["deactivated", "Deactivated"], ["ended", "Access ended"], ["not_started", "Sign-in not set up yet"]] as const) {
    const html = renderToStaticMarkup(<StaffStatusBadge status={status} />);
    assert.match(html, new RegExp(words));
    assert.match(html, /<svg[^>]*aria-hidden="true"/);
  }
});
