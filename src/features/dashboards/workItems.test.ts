import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Requirement } from "../../domain";
import type { PlanStackView } from "../../data/planStack";
import {
  byUrgency,
  individualWorkItems,
  itemsBySubject,
  personInsight,
  insightText,
  staffWorkItems,
} from "./workItems";

const TODAY = "2026-12-07";

function req(id: string, person: string, site: string, status: Requirement["status"], due = "2026-12-01"): Requirement {
  return {
    id, title: `Item ${id}`, person, individualId: PEOPLE.find((p) => p.name === person)?.id ?? "p-other", site, category: "Required forms", owner: "Staff", role: "dsp",
    due, status, source: "", page: 1, frequency: "", evidence: "",
  } as Requirement;
}

const SITES = [
  { id: "s1", name: "Home A" },
  { id: "s2", name: "Home B" },
];
const PEOPLE = [
  { id: "p1", name: "Person one", site: "Home A", siteId: "s1" },
  { id: "p2", name: "Person two", site: "Home A", siteId: "s1" },
  { id: "p3", name: "Person three", site: "Home A", siteId: "s1" },
];

function stack(individualId: string, name: string, extra: Partial<PlanStackView> = {}): PlanStackView {
  return {
    individualId, individualName: name, required: [], checked: [], renewals: [], appointments: [],
    ...extra,
  } as unknown as PlanStackView;
}

describe("individual work items", () => {
  it("maps register statuses and drops people outside scope", () => {
    const items = individualWorkItems({
      people: PEOPLE,
      sites: SITES,
      requirements: [
        req("r1", "Person one", "Home A", "Overdue"),
        req("r2", "Person two", "Home A", "Due soon"),
        req("r3", "Person three", "Home A", "Compliant"),
        req("r4", "Someone else", "Home B", "Overdue"),
        // The right name at the wrong house is not this person's row.
        req("r5", "Person one", "Home B", "Overdue"),
        req("r6", "Person one", "Home A", "Pending review"),
      ],
      planStacks: [],
      today: TODAY,
    });
    assert.deepEqual(
      items.map((i) => [i.subject.name, i.status]).sort(),
      [["Person one", "overdue"], ["Person three", "complete"], ["Person two", "dueSoon"]],
    );
    assert.equal(items.find((i) => i.subject.name === "Person one")?.drill.kind, "requirement");
  });

  it("reads renewals, open visits and consents with chart drills", () => {
    const items = individualWorkItems({
      people: PEOPLE,
      sites: SITES,
      requirements: [{ ...req("x", "Person two", "Home A", "Expired"), id: "consent:p2:photo" }],
      planStacks: [
        stack("p1", "Person one", {
          renewals: [{ id: "rn1", kind: "dental", title: "Dental exam", status: "due_soon", nextDueOn: "2026-12-20" }] as never,
          appointments: [
            { id: "a1", startsOn: "2026-12-01", completedAt: null, deletedAt: null, specialty: "Dental", consultant: "" },
            { id: "a2", startsOn: "2026-12-09", completedAt: null, deletedAt: null, specialty: "", consultant: "" },
            { id: "a3", startsOn: "2026-11-01", completedAt: "2026-11-01", deletedAt: null, specialty: "", consultant: "" },
          ] as never,
        }),
        stack("p-out", "Outside", { renewals: [{ id: "rn2", kind: "vision", title: "Vision", status: "overdue", nextDueOn: "2025-01-01" }] as never }),
      ],
      today: TODAY,
    });
    const byId = Object.fromEntries(items.map((i) => [i.id, i]));
    assert.equal(byId["renewal:rn1"].status, "dueSoon");
    assert.equal(byId["appt:a1"].status, "overdue", "a past visit not closed out");
    assert.equal(byId["appt:a1"].detail, "Visit not closed out");
    assert.equal(byId["appt:a2"].status, "dueSoon");
    assert.equal(byId["appt:a3"], undefined, "completed visits are not open work");
    assert.equal(byId["renewal:rn2"], undefined, "an Individual outside scope is dropped");
    const consent = byId["req:consent:p2:photo"];
    assert.equal(consent.type, "consent");
    assert.deepEqual(consent.drill, { kind: "chart", individualId: "p2", section: "chart-consents" });
  });

  it("gives one indicator per person, ranked by urgency", () => {
    const items = individualWorkItems({
      people: PEOPLE,
      sites: SITES,
      requirements: [
        req("r1", "Person one", "Home A", "Due soon", "2026-12-12"),
        req("r2", "Person one", "Home A", "Overdue", "2026-11-01"),
        req("r3", "Person two", "Home A", "Due soon"),
        req("r4", "Person three", "Home A", "Compliant"),
      ],
      planStacks: [],
      today: TODAY,
    });
    const by = itemsBySubject(items);
    const one = personInsight(by.get("p1") ?? []);
    assert.deepEqual([one.tone, one.overdue, one.dueSoon, one.top], ["overdue", 1, 1, "Item r2"]);
    assert.equal(insightText(one), "1 overdue");
    assert.equal(insightText(personInsight(by.get("p2") ?? [])), "1 due soon");
    assert.equal(insightText(personInsight(by.get("p3") ?? [])), "On track");
    assert.equal(insightText(personInsight([])), "On track");
    const sorted = [...items].sort(byUrgency).map((i) => i.id);
    assert.equal(sorted[0], "req:r2");
  });
});

describe("staff readiness work items", () => {
  it("hold a plain ISO day even when the readiness engine carries a timestamp", () => {
    const items = staffWorkItems({
      staff: [{ id: "s1", name: "Staff One", siteId: "h1", roleKey: "dsp" }],
      sites: [{ id: "h1", name: "House One" }],
      today: TODAY,
      verdicts: new Map([
        ["s1", {
          verdict: "not_ready" as const,
          reasons: [{ id: "requirement:r1", source: "requirement", label: "CPR", detail: "Expired" }],
          requirements: [
            { requirement: { id: "r1", label: "CPR" }, status: "overdue", dueOn: "2026-12-01T15:00:00.000Z" },
            { requirement: { id: "r2", label: "Handbook" }, status: "due_soon", dueOn: "2026-12-22T15:00:00.000Z" },
          ],
        }],
      ]),
    });
    const overdue = items.find((i) => i.title === "CPR");
    const soon = items.find((i) => i.title === "Handbook");
    assert.equal(overdue?.dueOn, "2026-12-01");
    assert.equal(overdue?.status, "overdue");
    assert.equal(soon?.dueOn, "2026-12-22");
    assert.equal(soon?.status, "dueSoon");
  });
});
