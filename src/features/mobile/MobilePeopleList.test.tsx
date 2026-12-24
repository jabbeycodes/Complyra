/**
 * The shared phone Individuals list: one sheet, age (not the repeated home
 * name) on the second line, and a worded status line when a caller gives one.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import MobilePeopleList from "./MobilePeopleList";
import type { WorkspaceIndividual } from "./types";

function person(id: string, name: string, site: string): WorkspaceIndividual {
  return {
    id,
    name,
    site,
    siteId: site,
    dateOfBirth: "1980-01-15",
    manager: "",
    initials: name.slice(0, 2),
    color: "#3f5c3b",
    profile: null,
  };
}

const noop = () => {};

test("one home: count line, age instead of the home, worded status", () => {
  const html = renderToStaticMarkup(
    <MobilePeopleList
      people={[person("a", "Ellis Hart", "Cedar House"), person("b", "Morgan Pruitt", "Cedar House")]}
      onPick={noop}
      showCount
      statusFor={(p) => (p.id === "a" ? { tone: "overdue", text: "Meds overdue · 8:00 AM" } : null)}
    />,
  );
  assert.match(html, /2 Individuals · Cedar House/);
  assert.match(html, /msh-people-sheet/);
  assert.match(html, /Age \d+/);
  assert.doesNotMatch(html, /<small>[^<]*Cedar House/);
  assert.match(html, /msh-person-status is-overdue[^>]*>.*Meds overdue · 8:00 AM/);
  assert.equal(html.match(/msh-person-status/g)?.length, 1);
});

test("several homes: the home is named on each row; no count unless asked", () => {
  const html = renderToStaticMarkup(
    <MobilePeopleList
      people={[person("a", "Ellis Hart", "Cedar House"), person("b", "Reese Lang", "Oak House")]}
      onPick={noop}
    />,
  );
  assert.match(html, /Cedar House/);
  assert.match(html, /Oak House/);
  assert.doesNotMatch(html, /msh-people-count/);
});

test("empty list shows the caller's empty text and no sheet", () => {
  const html = renderToStaticMarkup(
    <MobilePeopleList people={[]} onPick={noop} emptyText="No Individuals at this home." />,
  );
  assert.match(html, /No Individuals at this home\./);
  assert.doesNotMatch(html, /msh-people-sheet/);
});

test("T581: the Individuals tab always offers name search; other pickers keep the 6+ rule", () => {
  const two = [person("a", "Ellis Hart", "Cedar House"), person("b", "Reese Lang", "Cedar House")];
  const tab = renderToStaticMarkup(<MobilePeopleList people={two} onPick={noop} showCount searchable />);
  assert.match(tab, /aria-label="Find an Individual by name"/);
  assert.match(tab, /type="search"/);
  const picker = renderToStaticMarkup(<MobilePeopleList people={two} onPick={noop} />);
  assert.doesNotMatch(picker, /type="search"/);
  const one = renderToStaticMarkup(<MobilePeopleList people={two.slice(0, 1)} onPick={noop} searchable />);
  assert.doesNotMatch(one, /type="search"/, "one person needs no search");
});
