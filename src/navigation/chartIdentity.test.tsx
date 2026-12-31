/**
 * Two Individuals may share a name: intake only asks about a match on name plus
 * date of birth, or on DMH ID. Whatever opens a chart must say WHICH of them it
 * is about, so every source hands over the Individual's ID, never the name.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { JSDOM } from "jsdom";
import type { WorkspaceView } from "../data/localApi";
import type { PlanStackView } from "../data/planStack";
import type { SessionUser } from "../data/types";
import type { Requirement } from "../domain";
import { personalQueue } from "../data/dashboard";
import { taskTarget } from "../data/taskQueue";
import { apiWith, click, installDom, renderWithData } from "../features/dashboards/dashboardTestHarness";
import { individualWorkItems, siteDueWorkItems } from "../features/dashboards/workItems";
import { consentRequirementItems } from "../features/overview/consentCompliance";
import { monthlyAttention } from "../features/overview/monthlyAttention";
import { renewalTally } from "../features/roleHome/roleHome";

const NAME = "Same Name";
const TODAY = "2026-12-05";
const SITES = [{ id: "a", name: "Home A" }];
const IDS = ["first", "second"] as const;
const PEOPLE = IDS.map((id) => ({ id, name: NAME, site: "Home A", siteId: "a", color: "sage" }));
/** Every assertion names both people: neither the first nor the last match may win. */
const forEach = (check: (id: string) => void) => IDS.forEach(check);

const requirement = (individualId: string, id: string) =>
  ({ id, title: "Form", person: NAME, individualId, site: "Home A", category: "Required forms",
    owner: "Viewer", status: "Overdue", due: "2026-12-01" }) as Requirement;
const stack = (individualId: string, nextDueOn = "2026-12-01") =>
  ({ individualId, individualName: NAME, required: [], checked: [], appointments: [],
    myTraining: { status: "open", checklist: { id: `t-${individualId}` } },
    renewals: [{ id: `r-${individualId}`, kind: "dental", title: "Dental exam", status: "overdue", nextDueOn }],
  }) as unknown as PlanStackView;
const monthly = {
  equipment: IDS.map((id) => ({ id: `eq-${id}`, individualId: id, name: "Walker", active: true })),
  equipmentLogs: IDS.map((id) => ({ id: `log-${id}`, equipmentId: `eq-${id}`, monthKey: "2026-12" })),
  drills: [], safetyReports: [],
} as never;
const monthlyDue = { safetyDay: 28, drillDay: 28, equipmentDay: 28 };
const viewer = { userId: "v", fullName: "Viewer", agencyId: "ag", roleKey: "nurse", role: "nurse", siteId: "a",
  permissions: { "individuals.view": true } } as unknown as SessionUser;

describe("two Individuals with the same name: each source names the right chart", () => {
  it("Dashboard rows: consents, health renewals and doses due", () => {
    const register = {
      types: [{ id: "photo", label: "Photo", required: true }],
      individuals: IDS.map((id) => ({ id, agencyId: "ag", siteId: "a", fullName: NAME })),
      records: [], revocations: [],
    } as never;
    const items = individualWorkItems({
      people: PEOPLE, sites: SITES, planStacks: [stack("first"), stack("second")], today: TODAY,
      requirements: consentRequirementItems(register, new Map([["a", "Home A"]]), TODAY),
    });
    const due = siteDueWorkItems(SITES[0], {
      items: IDS.map((id) => ({ id: `dose-${id}`, kind: "medication", severity: "overdue", individualId: id,
        individualName: NAME, title: "Dose", line2: "" })),
    }, PEOPLE);
    forEach((id) => {
      for (const row of [
        items.find((item) => item.id === `req:consent:${id}:photo`),
        items.find((item) => item.id === `renewal:r-${id}`),
        due.find((item) => item.id === `due:a:dose-${id}`),
      ]) {
        assert.equal(row?.subject.id, id, `${row?.id} is about ${id}`);
        assert.equal((row?.drill as { individualId?: string }).individualId, id, `${row?.id} opens ${id}`);
      }
    });
  });

  it("My Tasks and Your work", () => {
    const queue = personalQueue({
      session: viewer, items: IDS.map((id) => requirement(id, id)), packets: [], planStacks: [stack("first"), stack("second")],
      canApprove: false, monthly, individuals: PEOPLE, sites: SITES, monthlyDue, today: TODAY,
    });
    forEach((id) => {
      for (const taskId of [`train-t-${id}`, `eq-${id}-2026-12`]) {
        const task = queue.find((item) => item.id === taskId);
        assert.ok(task, taskId);
        const target = taskTarget(task);
        assert.equal(target.to === "chart" && (target as { individualId?: string }).individualId, id, taskId);
      }
      // A requirement this viewer cannot open falls back to its person's chart.
      assert.equal((queue.find((item) => item.id === `req-${id}`) as { individualId?: string }).individualId, id);
    });
  });

  it("the nurse's next-due tile and the monthly check list", () => {
    const next = renewalTally([stack("first", "2026-12-02"), stack("second", "2026-12-01")], new Set(IDS), "dental").next;
    assert.equal((next as { individualId?: string }).individualId, "second");
    const rows = monthlyAttention(
      { session: viewer, individuals: PEOPLE, monthly, monthlyDue } as unknown as WorkspaceView, SITES, TODAY,
    );
    assert.deepEqual(rows.map((row) => (row as { individualId?: string }).individualId).sort(), [...IDS]);
  });
});

describe("two Individuals with the same name: the button pressed opens that chart", () => {
  let dom: JSDOM;
  before(() => { dom = installDom(); });
  after(() => dom.window.close());

  it("Medication orders", async () => {
    const React = await import("react");
    const { default: MedicationOrdersPage } = await import("../features/medicationOrders/MedicationOrdersPage");
    const opened: unknown[] = [];
    const orders = IDS.map((id) => ({
      id: `order-${id}`, individualId: id, individualName: NAME, siteName: "Home A", medicationName: `Med ${id}`,
      dose: "5 mg", route: "oral", schedule: "daily", scheduleTimes: ["08:00"], status: "draft", expiry: "ok",
      daysUntilReview: null, endReviewDate: null, startDate: TODAY, prescriberName: "Dr. Example", reason: "x",
      createdAt: `${TODAY}T12:00:00.000Z`, scriptRequired: true, scriptDocumentId: null,
    }));
    const { container, cleanup } = await renderWithData(
      React.createElement(MedicationOrdersPage, { individuals: PEOPLE, onOpenPerson: (person: unknown) => opened.push(person) } as never),
      { api: apiWith({ listMedicationOrderWorklist: async () => orders }), session: viewer, workspace: { branding: {} } as WorkspaceView },
    );
    for (const id of IDS) {
      const card = [...container.querySelectorAll("article")].find((el) => el.textContent?.includes(`Med ${id}`));
      assert.ok(card, id);
      opened.length = 0;
      await click(card.querySelector("button.table-title"));
      assert.equal((opened[0] as { individualId?: string }).individualId, id);
    }
    await cleanup();
  });
});
