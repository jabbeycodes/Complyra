/** Settings says which clock is in use, even when no time zone was ever picked. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AGENCY_TIMEZONES, normalizeAgencyIdentity } from "../../data/agencyIdentity";
import { AgencyIdentityFields } from "./AgencyIdentityFields";

const render = (timezone: string) =>
  renderToStaticMarkup(createElement(AgencyIdentityFields, { value: normalizeAgencyIdentity({ timezone }), onChange: () => {} }));
const picked = (html: string) => /<option[^>]*selected=""[^>]*>([^<]*)</.exec(html)?.[1];

test("an agency with no time zone set sees Central, the clock it is on", () => {
  assert.equal(picked(render("")), "Central time");
  assert.doesNotMatch(render(""), /Choose a time zone/);
  assert.match(render(""), /Central time is used unless you choose another/);
});

test("each zone shows by name, once, and one that is not on the list stays as it was typed", () => {
  for (const { value, label } of AGENCY_TIMEZONES) assert.equal(picked(render(value)), label);
  assert.equal(render("").match(/>Central time</g)?.length, 1);
  assert.equal(picked(render("America/Boise")), "America/Boise");
});
