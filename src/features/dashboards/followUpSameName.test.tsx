/** People to follow up: two Individuals who share a name are told apart, and "Show items" holds one by ID. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { JSDOM } from "jsdom";
import { click, installDom } from "./dashboardTestHarness";
import { peopleRanking } from "./dashboardFilters";
import type { WorkItem } from "./workItems";

let dom: JSDOM;
before(() => { dom = installDom(); });
after(() => dom.window.close());

const SHARED = "Same Name";
const item = (id: string, kind: WorkItem["subject"]["kind"], subjectId: string, name: string) =>
  ({ id, type: "requirement", title: `Task ${id}`, detail: "", subject: { kind, id: subjectId, name }, siteId: "a",
    siteName: "Home A", status: "overdue", dueOn: null, drill: { kind: "requirement", requirementId: id } }) as WorkItem;
const items = [
  item("1", "individual", "first", SHARED), item("2", "individual", "first", SHARED),
  item("3", "individual", "second", SHARED),
  item("4", "individual", "alone", "Only One"),
  item("5", "staff", "worker", "Staff One"),
];
const rows = peopleRanking(items);
const individuals = [
  { id: "first", name: SHARED, dateOfBirth: "1990-05-05" },
  { id: "second", name: SHARED, dateOfBirth: "1971-02-03" },
  { id: "alone", name: "Only One", dateOfBirth: "1980-01-01" },
];

test("a shared name carries the birth date; each card opens and narrows to its own person", async () => {
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { PeopleList } = await import("./DashboardParts");
  const opened: unknown[] = [];
  const focused: unknown[] = [];
  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  await React.act(async () => root.render(React.createElement(PeopleList, {
    rows, individuals, loading: false,
    onOpen: (row) => opened.push(row.top.subject.id),
    onFocus: (person) => focused.push(person),
  })));
  const cards = [...box.querySelectorAll("li.dash-person")];
  const labels = [`${SHARED} · born May 5, 1990`, "Only One", `${SHARED} · born Feb 3, 1971`, "Staff One"];
  assert.deepEqual(cards.map((card) => card.querySelector("strong")?.textContent), labels);
  assert.deepEqual(cards.map((card) => card.querySelector(".dash-person-focus")?.getAttribute("aria-label")), [
    `Show only items for ${labels[0]}`, "Show only Only One's items",
    `Show only items for ${labels[2]}`, "Show only Staff One's items",
  ]);
  for (const card of cards) {
    await click(card.querySelector(".dash-row"));
    await click(card.querySelector(".dash-person-focus"));
  }
  assert.deepEqual(opened, ["first", "alone", "second", "worker"]);
  assert.deepEqual(focused, [
    { label: labels[0], individualId: "first", staffId: null },
    { label: "Only One", individualId: "alone", staffId: null },
    { label: labels[2], individualId: "second", staffId: null },
    { label: "Staff One", individualId: null, staffId: "worker" },
  ]);
  await React.act(async () => root.unmount());
});

test("the work lists say which of them each item belongs to", async () => {
  const React = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { WorkList } = await import("./DashboardParts");
  const html = renderToStaticMarkup(React.createElement(WorkList, {
    id: "x", title: "Overdue", description: "", items, individuals, today: "2026-12-05", loading: false, emptyText: "", onOpen: () => {},
  }));
  assert.deepEqual([...html.matchAll(/<strong>(.*?)<\/strong>/g)].map(([, name]) => name), [
    `${SHARED} · born May 5, 1990`, `${SHARED} · born May 5, 1990`, `${SHARED} · born Feb 3, 1971`, "Only One", "Staff One",
  ]);
});
