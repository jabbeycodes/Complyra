import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import type { PersonalWorkItem } from "../../data/dashboard";
import MobileTasks from "./MobileTasks";

const items: PersonalWorkItem[] = [
  { id: "a", kind: "requirement", title: "Seizure plan", detail: "Ellis Hart · Cedar House", tone: "overdue", dueOn: "2026-09-01" },
  { id: "b", kind: "monthly", title: "Home safety report", detail: "Cedar House · due 2026-09-18", tone: "due", dueOn: "2026-09-18", siteName: "Cedar House" },
];
const render = (rows: PersonalWorkItem[]) =>
  new JSDOM(renderToStaticMarkup(<MobileTasks items={rows} agencyName="Evergreen" today="2026-09-12" onOpen={() => {}} />)).window.document;

test("T837: each due group is a named region with its count, and rows keep their badge", () => {
  const doc = render(items);
  const sections = [...doc.querySelectorAll("section")];
  assert.deepEqual(sections.map((s) => s.querySelector("h2")?.textContent), ["Overdue (1)", "Upcoming (1)"]);
  for (const section of sections) {
    assert.equal(doc.getElementById(section.getAttribute("aria-labelledby")!), section.querySelector("h2"));
  }
  assert.deepEqual(
    [...doc.querySelectorAll(".msh-status-text")].map((el) => el.textContent),
    ["Overdue · was due Sep 1, 2026", "Due"],
  );
  assert.equal(doc.querySelectorAll(".msh-status-text svg[aria-hidden]").length, 2);
});

test("T837: an empty queue says so and shows no heading", () => {
  const doc = render([]);
  assert.match(doc.body.textContent!, /Nothing due for you right now\./);
  assert.equal(doc.querySelectorAll("h2").length, 0);
});
