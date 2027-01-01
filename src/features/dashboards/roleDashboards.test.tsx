import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import type { JSDOM } from "jsdom";
import type { WorkspaceView } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import type { Requirement } from "../../domain";
import { pageVisible } from "../../data/status";
import { todayIso } from "../../data/chart";
import { personalQueue, roleDashboardKind, sitesVisibleTo } from "../../data/dashboard";
import {
  EMPTY_FILTERS,
  applyFilters,
  completionTrend,
  namedLists,
  peopleRanking,
  timelineDrill,
  type TimelineBucket,
} from "./dashboardFilters";
import { managerGroups, programManagerScope } from "./dashboardScope";
import type { WorkItem } from "./workItems";
import { apiWith, click, installDom, renderWithData, settle } from "./dashboardTestHarness";

/**
 * Founder redesign (2026-12-07), the comprehensive role dashboards:
 *  - administrator: the whole agency; program manager: the house managers
 *    they supervise and those managers' houses; house manager: their
 *    houses; nurse: the clinical picture of their scope;
 *  - NAMED lists ranked by urgency; filters actually narrow them; every
 *    row drills into the real record.
 */

const TODAY = todayIso(); // the agency's day, as the page reads it
const addDays = (n: number) => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// ───────────────────────────── Pure logic ─────────────────────────────

function item(partial: Partial<WorkItem> & { id: string }): WorkItem {
  return {
    type: "requirement",
    title: `Item ${partial.id}`,
    detail: "",
    subject: { kind: "individual", id: partial.id, name: `Person ${partial.id}` },
    siteId: "site-a",
    siteName: "Home A",
    status: "overdue",
    dueOn: TODAY,
    drill: { kind: "requirement", requirementId: partial.id },
    ...partial,
  } as WorkItem;
}

describe("dashboard filters and named lists", () => {
  const pool: WorkItem[] = [
    item({ id: "1", status: "overdue", dueOn: addDays(-10), subject: { kind: "individual", id: "p1", name: "Alex Morgan" } }),
    item({ id: "2", status: "overdue", dueOn: addDays(-2), siteId: "site-b", siteName: "Home B" }),
    item({ id: "3", status: "dueSoon", dueOn: addDays(3), type: "consent" }),
    item({ id: "4", status: "upcoming", dueOn: addDays(60), type: "health" }),
    item({ id: "5", status: "complete", dueOn: null }),
    item({ id: "6", status: "missing", dueOn: null, type: "training", subject: { kind: "staff", id: "s1", name: "Staff one" } }),
  ];

  it("every filter narrows the one pool, and empty filters mean all", () => {
    assert.equal(applyFilters(pool, EMPTY_FILTERS, TODAY).length, pool.length);
    assert.deepEqual(applyFilters(pool, { ...EMPTY_FILTERS, houseId: "site-b" }, TODAY).map((i) => i.id), ["2"]);
    assert.deepEqual(applyFilters(pool, { ...EMPTY_FILTERS, person: "mor" }, TODAY).map((i) => i.id), ["1"]);
    assert.deepEqual(applyFilters(pool, { ...EMPTY_FILTERS, person: "alex mor" }, TODAY).map((i) => i.id), ["1"]);
    assert.deepEqual(applyFilters(pool, { ...EMPTY_FILTERS, types: ["consent", "health"] }, TODAY).map((i) => i.id), ["3", "4"]);
    assert.deepEqual(applyFilters(pool, { ...EMPTY_FILTERS, statuses: ["missing"] }, TODAY).map((i) => i.id), ["6"]);
    // A 7-day window keeps everything already late, drops the far-off item.
    const week = applyFilters(pool, { ...EMPTY_FILTERS, window: "7" }, TODAY).map((i) => i.id);
    assert.ok(week.includes("1") && week.includes("6") && week.includes("3"));
    assert.ok(!week.includes("4"));
    const managers = new Map([["hm-1", new Set(["site-b"])]]);
    assert.deepEqual(applyFilters(pool, { ...EMPTY_FILTERS, managerId: "hm-1" }, TODAY, managers).map((i) => i.id), ["2"]);
  });

  it("named lists are split by status and ranked by urgency (oldest overdue first)", () => {
    const lists = namedLists(pool);
    assert.deepEqual(lists.overdue.map((i) => i.id).sort(), ["1", "2", "6"]);
    assert.ok(lists.overdue.every((i) => i.status === "overdue" || i.status === "missing"));
    assert.deepEqual(lists.dueSoon.map((i) => i.id), ["3"]);
    assert.deepEqual(lists.upcoming.map((i) => i.id), ["4"]);
    const idx = (id: string) => lists.overdue.findIndex((i) => i.id === id);
    assert.ok(idx("1") < idx("2"), "the longer-overdue item ranks first");
  });

  it("people to follow up are ranked by overdue count, then due soon", () => {
    const rows = peopleRanking([
      ...pool,
      item({ id: "7", status: "overdue", subject: { kind: "individual", id: "p1", name: "Alex Morgan" } }),
    ]);
    assert.equal(rows[0].name, "Alex Morgan");
    assert.equal(rows[0].overdue, 2);
    assert.ok(!rows.some((r) => r.top.status === "complete"), "complete work never lists a person");
  });

  it("due rows drill into a matching list filter, and no trend is drawn without history", () => {
    assert.deepEqual(timelineDrill("overdue").statuses, ["overdue", "missing"]);
    assert.equal(timelineDrill("week1").window, "7");
    for (const bucket of ["week1", "week2", "weeks34"] as const) {
      const listed = applyFilters(pool, { ...EMPTY_FILTERS, ...timelineDrill(bucket) }, TODAY);
      assert.deepEqual(listed.map((i) => i.id), ["3"], `${bucket} lists no overdue work`);
    }
    assert.equal(completionTrend([undefined, null, "2001-01-01"], TODAY), null);
    const trend = completionTrend([TODAY, TODAY], TODAY);
    assert.ok(trend);
    assert.equal(trend.reduce((n, w) => n + w.count, 0), 2);
  });
});

describe("when it falls due (T748)", () => {
  let dom: JSDOM;
  before(() => {
    dom = installDom();
  });
  after(() => dom.window.close());

  const show = async (counts: Record<TimelineBucket, number>) => {
    const { DueSummary } = await import("./DashboardCharts");
    const { cleanup, render } = await import("@testing-library/react");
    const picked: string[] = [];
    const buckets = (Object.keys(counts) as TimelineBucket[]).map((bucket) => ({ bucket, count: counts[bucket] }));
    const { container } = render(<DueSummary buckets={buckets} onPick={(b) => picked.push(b)} />);
    return { container, picked, cleanup };
  };

  it("a large overdue count never sets the scale of the work still ahead", async () => {
    const { container, picked, cleanup } = await show({ overdue: 535, week1: 30, week2: 18, weeks34: 27, later: 31, undated: 0 });
    const alert = container.querySelector(".dash-due-alert");
    assert.match(alert?.textContent ?? "", /535\s*overdue or missing now/);
    const rows = [...container.querySelectorAll(".dash-due-bar")];
    assert.deepEqual(rows.map((r) => r.textContent), ["This week30", "Next week18", "Weeks 3–427", "Later31", "No date0"]);
    const widths = rows.map((r) => Math.round(parseFloat(r.querySelector<HTMLElement>(".dash-due-fill")?.style.width ?? "0")));
    assert.deepEqual(widths, [97, 58, 87, 100, 0], "each bar is its share of the largest one ahead");
    assert.match(container.textContent ?? "", /106 not overdue\. The bars compare these 106 only\./);
    await click(alert);
    await click(rows[1]);
    assert.deepEqual(picked, ["overdue", "week2"]);
    cleanup();
  });

  it("says so when nothing is overdue, and when nothing is ahead", async () => {
    const { container, cleanup } = await show({ overdue: 0, week1: 0, week2: 0, weeks34: 0, later: 0, undated: 0 });
    assert.match(container.textContent ?? "", /Nothing is overdue\. *Nothing else is waiting\./);
    assert.equal(container.querySelectorAll("button").length, 0);
    cleanup();
  });
});

describe("program manager scope", () => {
  const sites = [
    { id: "site-a", name: "Home A" },
    { id: "site-b", name: "Home B" },
    { id: "site-c", name: "Home C" },
  ];
  const staff = [
    { id: "hm-1", name: "Manager one", siteId: "site-a", roleKey: "house_manager", supervisorId: "pm-1" },
    { id: "hm-2", name: "Manager two", siteId: "site-c", roleKey: "house_manager", supervisorId: null },
  ];

  it("covers only the houses of the house managers the PM supervises", () => {
    const scoped = programManagerScope("pm-1", sites, staff);
    assert.equal(scoped.supervised, true);
    assert.deepEqual(scoped.sites.map((s) => s.id), ["site-a"]);
  });

  it("falls back to the PM's own access (never wider) when no one names them", () => {
    const scoped = programManagerScope("pm-2", sites.slice(0, 2), staff);
    assert.equal(scoped.supervised, false);
    assert.deepEqual(scoped.sites.map((s) => s.id), ["site-a", "site-b"]);
  });

  it("groups houses under their managers, with unmanaged houses called out", () => {
    const groups = managerGroups({ sites, staff, items: [], people: [], readinessOf: () => null });
    assert.deepEqual(groups.map((g) => g.name), ["Manager one", "Manager two", "No house manager on record"]);
    assert.deepEqual(groups[2].houses.map((h) => h.siteId), ["site-b"]);
  });
});

describe("Overview Up next is scoped to the viewer's caseload", () => {
  it("drops delegation, training and packet work for Individuals outside the viewer's houses", () => {
    const viewer = { userId: "nurse-1", fullName: "Nurse viewer", roleKey: "nurse", role: "nurse" } as unknown as SessionUser;
    const stack = (id: string, name: string) =>
      ({ individualId: id, individualName: name, required: [], myTraining: { status: "not_started", checklist: { id: `t-${id}` } } }) as never;
    const packet = (id: string, siteId: string, name: string) =>
      ({
        packet: { id, whatAcknowledging: "Rights packet" },
        document: { title: "Rights" },
        individual: { fullName: name },
        site: { id: siteId, name: siteId },
        rows: [{ userId: "nurse-1", signedAt: null }],
      }) as never;
    const queue = personalQueue({
      session: viewer,
      items: [],
      packets: [packet("p-in", "site-a", "In-scope person"), packet("p-out", "site-b", "Other-house person")],
      planStacks: [stack("ind-in", "In-scope person"), stack("ind-out", "Other-house person")],
      canApprove: false,
      individuals: [{ id: "ind-in", name: "In-scope person", site: "Home A" }],
      sites: [{ id: "site-a", name: "Home A" }],
    });
    const text = queue.map((q) => q.detail).join(" | ");
    assert.match(text, /In-scope person/);
    assert.doesNotMatch(text, /Other-house person/);
  });
});

// ───────────────────────────── Rendered pages ─────────────────────────────

const SHIFTS = { dayShiftStart: "07:00", eveningShiftStart: "15:00", overnightShiftStart: "23:00" };
const SITES = ["A", "B", "C"].map((x) => ({
  id: `site-${x.toLowerCase()}`,
  name: `Home ${x}`,
  address: "1 Main",
  program: "Residential",
  manager: "",
  color: "sage",
  ...SHIFTS,
}));

function req(id: string, person: string, site: string, status: Requirement["status"], due = TODAY): Requirement {
  return {
    id, title: `Requirement ${id}`, person, individualId: person.toLowerCase().replace("individual ", "ind-"), site, category: "Required forms", owner: "Staff member",
    role: "dsp", due, status, source: "Register", page: 1, frequency: "Monthly", evidence: "",
  } as Requirement;
}

const REQUIREMENTS = [
  req("ra", "Individual A", "Home A", "Overdue", addDays(-5)),
  req("ra2", "Individual A2", "Home A", "Due soon", addDays(4)),
  req("rb", "Individual B", "Home B", "Overdue", addDays(-3)),
  req("rc", "Individual C", "Home C", "Overdue", addDays(-1)),
];

const STAFF = [
  { id: "hm-a", name: "Manager A", siteId: "site-a", roleKey: "house_manager", expiresOn: null, hiredOn: null, supervisorId: "viewer-program_manager" },
  { id: "hm-b", name: "Manager B", siteId: "site-b", roleKey: "house_manager", expiresOn: null, hiredOn: null, supervisorId: "viewer-program_manager" },
  { id: "hm-c", name: "Manager C", siteId: "site-c", roleKey: "house_manager", expiresOn: null, hiredOn: null, supervisorId: null },
];

function session(roleKey: string, siteId: string | null): SessionUser {
  return {
    userId: `viewer-${roleKey}`,
    fullName: "Signed-in viewer",
    role: roleKey,
    roleKey,
    agencyId: "agency-dash",
    siteId,
    permissions: { "individuals.view": true },
  } as unknown as SessionUser;
}

function workspace(viewer: SessionUser): WorkspaceView {
  return {
    sites: SITES,
    assignmentSiteIds: [],
    individuals: [
      { id: "ind-a", name: "Individual A", site: "Home A", siteId: "site-a", color: "sage" },
      { id: "ind-a2", name: "Individual A2", site: "Home A", siteId: "site-a", color: "sage" },
      { id: "ind-b", name: "Individual B", site: "Home B", siteId: "site-b", color: "sage" },
      { id: "ind-c", name: "Individual C", site: "Home C", siteId: "site-c", color: "sage" },
    ],
    staff: [
      ...STAFF,
      { id: viewer.userId, name: "Signed-in viewer", siteId: viewer.siteId, roleKey: viewer.roleKey, expiresOn: null, hiredOn: null },
    ],
    roles: [],
    requirements: REQUIREMENTS,
    plans: [],
    activity: [],
    packets: [],
    planStacks: [],
    scorecard: { score: 0, total: 0, done: 0, overdue: 0, dueSoon: 0, review: 0 },
    monthly: { equipment: [], equipmentLogs: [], drills: [], safetyReports: [] },
    monthlyDue: { safetyDay: 28, drillDay: 28, equipmentDay: 28 },
    siteReviews: [],
    branding: { logoUrl: null },
  } as unknown as WorkspaceView;
}

const api = () =>
  apiWith({
    getConsents: async () => ({ types: [], individuals: [], records: [] }),
    getSiteDueItems: async () => ({ items: [], medCount: 0, shiftNoteCount: 0, basedOnAssignedStaff: true, serviceDate: TODAY, doseDate: TODAY }),
    listAgencyGerReports: async () => [],
    listMedicationOrderWorklist: async () => [],
    listWeeklyChecklists: async () => [],
  });

async function renderDashboard(roleKey: string, siteId: string | null) {
  const React = await import("react");
  const { default: RoleDashboardPage } = await import("./RoleDashboardPage");
  const viewer = session(roleKey, siteId);
  const ws = workspace(viewer);
  const visible = sitesVisibleTo(viewer, ws.sites, ws.staff, ws.assignmentSiteIds);
  const names = new Set(visible.map((s) => s.name));
  const opened = { requirements: [] as string[], houses: [] as string[], people: [] as string[] };
  const rendered = await renderWithData(
    React.createElement(RoleDashboardPage, {
      sites: visible,
      requirements: REQUIREMENTS.filter((r) => names.has(r.site)),
      consentScore: { kind: "ready", items: [] } as never,
      onNavigate: () => {},
      onOpenHouse: (id: string) => opened.houses.push(id),
      onOpenPerson: (person: { individualId: string }) => opened.people.push(person.individualId),
      onOpenRequirement: (id: string) => opened.requirements.push(id),
    }),
    { api: api(), session: viewer, workspace: ws },
  );
  await settle();
  const list = (id: string) => rendered.container.querySelector(`#${id}`)?.textContent ?? "";
  return { ...rendered, opened, list };
}

async function setValue(el: Element | null, value: string) {
  if (!el) throw new Error("filter control missing");
  const React = await import("react");
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await React.act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
  await settle(2);
}

describe("role dashboards, rendered", () => {
  let dom: JSDOM;
  before(() => {
    dom = installDom();
  });
  after(() => dom.window.close());

  it("every dashboard role gets the separate Dashboard page", () => {
    for (const role of ["administrator", "program_manager", "house_manager", "nurse"]) {
      assert.equal(roleDashboardKind(session(role, "site-a")), role);
      assert.equal(pageVisible(session(role, "site-a"), "Dashboard"), true, role);
      assert.equal(pageVisible(session(role, "site-a"), "Overview"), true, `${role} keeps the Overview`);
    }
    for (const role of ["dsp", "hr", "auditor"]) assert.equal(pageVisible(session(role, "site-a"), "Dashboard"), false, role);
  });

  it("administrator: the whole agency, named and ranked", async () => {
    const { container, list, cleanup } = await renderDashboard("administrator", null);
    assert.match(container.textContent ?? "", /Agency-wide · 3 houses/);
    const overdue = list("dash-overdue");
    for (const name of ["Individual A", "Individual B", "Individual C"]) assert.match(overdue, new RegExp(name));
    assert.ok(overdue.indexOf("Individual A") < overdue.indexOf("Individual B"), "oldest overdue first");
    assert.match(list("dash-duesoon"), /Individual A2/);
    const managers = container.querySelector('[aria-labelledby="dash-managers-title"]')?.textContent ?? "";
    for (const name of ["Manager A", "Manager B", "Manager C"]) assert.match(managers, new RegExp(name));
    await cleanup();
  });

  it("program manager: only the supervised house managers and their houses", async () => {
    const { container, list, cleanup } = await renderDashboard("program_manager", null);
    assert.match(container.textContent ?? "", /house managers you supervise · 2 houses/);
    const managers = container.querySelector('[aria-labelledby="dash-managers-title"]')?.textContent ?? "";
    assert.match(managers, /Manager A/);
    assert.match(managers, /Manager B/);
    assert.doesNotMatch(managers, /Manager C/);
    assert.doesNotMatch(list("dash-overdue"), /Individual C/, "an unsupervised house never appears");
    assert.match(list("dash-overdue"), /Individual B/);
    // Filter by house manager narrows to that manager's houses.
    await setValue(container.querySelector('select[aria-label="Filter by house manager"]'), "hm-b");
    assert.doesNotMatch(list("dash-overdue"), /Individual A\b/);
    assert.match(list("dash-overdue"), /Individual B/);
    await cleanup();
  });

  it("house manager: only their house; filters narrow and Clear resets", async () => {
    const { container, list, opened, cleanup } = await renderDashboard("house_manager", "site-a");
    assert.match(container.textContent ?? "", /Your 1 house/);
    assert.match(list("dash-overdue"), /Individual A/);
    assert.doesNotMatch(list("dash-overdue") + list("dash-duesoon"), /Individual B|Individual C/);
    assert.equal(container.querySelector('[aria-labelledby="dash-managers-title"]'), null, "no manager groups for an HM");
    await setValue(container.querySelector('input[aria-label="Filter by person"]'), "A2");
    assert.doesNotMatch(list("dash-overdue"), /Individual A\b/);
    assert.match(list("dash-duesoon"), /Individual A2/);
    await click([...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Clear filters")));
    assert.match(list("dash-overdue"), /Individual A/);
    // A named row drills into the real requirement.
    await click(container.querySelector("#dash-overdue button.dash-row"));
    assert.deepEqual(opened.requirements, ["ra"]);
    await cleanup();
  });

  it("nurse: clinical types only, never the register's general requirements", async () => {
    const { container, list, cleanup } = await renderDashboard("nurse", "site-a");
    assert.doesNotMatch(list("dash-overdue"), /Requirement ra/);
    const types = container.querySelector('[aria-label="Filter by item type"]')?.textContent ?? "";
    assert.doesNotMatch(types, /Requirements?\b/);
    assert.doesNotMatch(container.textContent ?? "", /Home B|Home C/);
    await cleanup();
  });

  it("status tiles narrow the named lists", async () => {
    const { container, list, cleanup } = await renderDashboard("administrator", null);
    await click(
      [...container.querySelectorAll('[aria-label="Filter by status"] button')].find((b) => /Due soon/.test(b.textContent ?? "")),
    );
    assert.match(list("dash-duesoon"), /Individual A2/);
    assert.doesNotMatch(list("dash-overdue"), /Individual B/);
    await cleanup();
  });
});
