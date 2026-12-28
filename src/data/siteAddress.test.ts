import { test } from "node:test";
import assert from "node:assert/strict";
import {
  agencyStateCode,
  formatSiteAddressLine,
  siteHeroAddressLine,
  siteLocationFields,
} from "./siteAddress";

test("formats street, city, ST zip and drops empty parts", () => {
  assert.equal(
    formatSiteAddressLine({
      address: "3201 Pompey Drive",
      city: "Columbia",
      stateCode: "mo",
      zip: "65202",
    }),
    "3201 Pompey Drive, Columbia, MO 65202",
  );
  assert.equal(
    formatSiteAddressLine({
      address: "3201 Pompey Drive",
      city: "Columbia",
      stateCode: "MO",
    }),
    "3201 Pompey Drive, Columbia, MO",
  );
  assert.equal(
    formatSiteAddressLine({ address: "3201 Pompey Drive" }),
    "3201 Pompey Drive",
  );
  assert.equal(formatSiteAddressLine({ city: "Columbia", zip: "65202" }), "Columbia, 65202");
});

test("never prints undefined or null placeholders", () => {
  assert.equal(
    formatSiteAddressLine({
      address: "9 Willow Court",
      city: undefined,
      zip: "undefined",
      stateCode: null,
    }),
    "9 Willow Court",
  );
  assert.doesNotMatch(
    formatSiteAddressLine({
      address: undefined,
      city: "undefined",
      zip: null,
    }),
    /undefined/i,
  );
});

test("stutters only when name equals street and there is no city/zip", () => {
  assert.deepEqual(
    siteLocationFields({
      name: "3201 Pompey Drive",
      address: "3201 Pompey Drive",
    }),
    { name: "3201 Pompey Drive" },
  );
  assert.deepEqual(
    siteLocationFields({
      name: "3201 Pompey Drive",
      address: "3201 Pompey Drive",
      city: "Columbia",
      stateCode: "MO",
      zip: "65202",
    }),
    {
      name: "3201 Pompey Drive",
      address: "3201 Pompey Drive, Columbia, MO 65202",
    },
  );
  assert.deepEqual(
    siteLocationFields({
      name: "Maple House",
      address: "3201 Pompey Drive",
      city: "Columbia",
      stateCode: "MO",
      zip: "65202",
    }),
    {
      name: "Maple House",
      address: "3201 Pompey Drive, Columbia, MO 65202",
    },
  );
});

test("hero hides the address line when it would duplicate the title", () => {
  assert.equal(
    siteHeroAddressLine({
      name: "Maple House",
      address: "Maple House",
    }),
    "",
  );
  assert.equal(
    siteHeroAddressLine({
      name: "Maple House",
      address: "3201 Pompey Drive",
      city: "Columbia",
      stateCode: "MO",
      zip: "65202",
    }),
    "3201 Pompey Drive, Columbia, MO 65202",
  );
});

test("agency state comes from the agency record or the provider code suffix", () => {
  assert.equal(agencyStateCode({ stateCode: "mo" }, "EVERGREEN-MO"), "MO");
  assert.equal(agencyStateCode(null, "EVERGREEN-MO"), "MO");
  assert.equal(agencyStateCode(null, "TEST"), "");
});

test("T706: a street line typed in full never repeats its city, state or zip", () => {
  const full = "1200 Example Dr, Columbia, MO 65202";
  const at = (address: string, over = {}) => formatSiteAddressLine({ address, city: "Columbia", stateCode: "MO", zip: "65202", ...over });
  for (const typed of [full, "1200 Example Dr, Columbia, MO", "1200 Example Dr, Columbia", "1200 Example Dr, columbia, mo, 65202",
    "1200 Example Dr, Columbia, Missouri 65202", "1200 Example Dr Columbia MO 65202", "1200 Example Dr, 65202"]) {
    assert.equal(at(typed), full, typed);
  }
  assert.equal(at(full, { stateCode: "" }), full);
  assert.equal(at(`${full}-1234`), `${full}-1234`);
  // Two different places on one record: print the line as typed, never both.
  assert.equal(at("9 Oak St, Ashland, MO 65010"), "9 Oak St, Ashland, MO 65010");
  assert.equal(at("9 Oak St, Columbia, MO 65203"), "9 Oak St, Columbia, MO 65203");
  // A street that shares the city's name is still a street.
  assert.equal(at("100 Columbia"), "100 Columbia, Columbia, MO 65202");
});

test("empty-states journey: a home with no address never prints a bare or doubled state", () => {
  assert.equal(formatSiteAddressLine({ stateCode: "MO" }), "");
  assert.equal(formatSiteAddressLine({ address: "", city: "", zip: "", stateCode: "MO" }), "");
  assert.equal(formatSiteAddressLine({ address: "MO", stateCode: "MO" }), "MO");
  assert.equal(formatSiteAddressLine({ city: "MO", stateCode: "MO" }), "");
  assert.equal(
    formatSiteAddressLine({ address: "88 Ash Street, Columbia, MO 65201", stateCode: "MO", zip: "65201" }),
    "88 Ash Street, Columbia, MO 65201",
  );
  assert.equal(
    formatSiteAddressLine({ address: "88 Ash Street, Columbia, MO", stateCode: "MO", zip: "65201" }),
    "88 Ash Street, Columbia, MO 65201",
  );
  assert.deepEqual(siteLocationFields({ name: "Maple House", stateCode: "MO" }), { name: "Maple House" });
});
