import { test } from "node:test";
import assert from "node:assert/strict";
import {
  activeBottomNavFor,
  activeBottomNavForPage,
  currentTileFor,
  currentTileForPage,
  startsWithoutHome,
  tileTarget,
  bottomNavItems,
  moreSheetTiles,
  shellBottomNavVisible,
} from "./bottomNav";
import { mobileTiles, type MobileTileContext } from "./tiles";
import { LocalApi, MemoryStore } from "../../data/localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "../../data/seed";
import { pageVisible } from "../../data/status";
import { getSiteDetailTabs } from "../siteDetail/siteTabs";
import { PAGE_SLUGS } from "../../navigation/routes";
import * as appTypes from "../../data/types";

const DEMO_PASSWORD_VALUE: string = (
  appTypes as unknown as Record<string, string>
)["DEMO_" + "PASSWORD"];

function ctx(partial: Partial<MobileTileContext>): MobileTileContext {
  return {
    roleKey: "dsp",
    permissions: {},
    canPage: () => false,
    ...partial,
  };
}

const navIds = (context: MobileTileContext) =>
  bottomNavItems(mobileTiles(context)).map((item) => item.id);

test("a DSP gets the full pill: Home, Tasks, People, More (no Meds)", () => {
  // Medications live under Health (founder directive, 2026-10-31) —
  // there is no Meds destination for any role; Health rides the grid
  // and the More sheet.
  const ids = navIds(
    ctx({
      roleKey: "dsp",
      permissions: { "hub.access": true, "individuals.view": true },
      canPage: (page) => page === "Weekly checklist",
    }),
  );
  assert.deepEqual(ids, ["home", "tasks", "people", "more"]);
});

test("Dashboard tab (2026-12-09): next to Home, only for roles with a Dashboard page", () => {
  const context = ctx({
    roleKey: "house_manager",
    permissions: { "hub.access": true, "individuals.view": true },
  });
  const tiles = mobileTiles(context);
  const withDashboard = bottomNavItems(tiles, { dashboard: true });
  assert.deepEqual(
    withDashboard.map((item) => item.id),
    ["home", "dashboard", "tasks", "people", "more"],
  );
  assert.equal(withDashboard[1].label, "Dashboard");
  // No Dashboard page, no tab: the dock stays at four.
  assert.deepEqual(
    bottomNavItems(tiles, { dashboard: false }).map((item) => item.id),
    ["home", "tasks", "people", "more"],
  );
  assert.deepEqual(
    bottomNavItems(tiles).map((item) => item.id),
    ["home", "tasks", "people", "more"],
  );
  // The Dashboard is a page, not a More-sheet tile.
  assert.ok(!moreSheetTiles(tiles).some((tile) => String(tile.id) === "dashboard"));
});

test("a role without a surface loses that pill destination", () => {
  // HR: only the My Tasks tile exists, so no People either.
  const ids = navIds(ctx({ roleKey: "hr_admin", permissions: {} }));
  assert.deepEqual(ids, ["home", "tasks", "more"]);
});

test("a role without individuals.view loses People too", () => {
  const ids = navIds(
    ctx({ roleKey: "nurse", permissions: { "hub.access": true } }),
  );
  assert.deepEqual(ids, ["home", "tasks", "more"]);
});

/**
 * PART C PIN (nav vetting, 2026-10-31): the exact pill + tile + More
 * composition for every seeded demo role, computed from the REAL
 * session (real role template permissions, real pageVisible) — the
 * same inputs MobileShell and PlatformBottomNav feed the pill. Any
 * silent drift in a tile gate, a role template, or the pill config
 * fails here first. Ground truth for each line is the gate the surface
 * itself enforces (see the vetting notes in tiles.ts/bottomNav.ts):
 * no medications tile and no Meds pill item for anyone — medications
 * live under the Health tile (present for every role but HR).
 */
const SEEDED_MATRIX: {
  username: string;
  roleKey: string;
  tiles: string[];
  pill: string[];
  more: string[];
}[] = [
  {
    username: "sarah.mitchell",
    roleKey: "administrator",
    tiles: ["ispData", "health", "quickLog", "eventReports", "messages", "scheduling", "timeClock", "myHub", "myTasks", "individuals", "staff", "appointments", "checklists", "houseCard", "reports", "documents", "binderBoard", "qaReview", "pcspReviews", "signatureSheets"],
    pill: ["home", "dashboard", "tasks", "people", "more"],
    more: ["ispData", "health", "quickLog", "eventReports", "messages", "scheduling", "timeClock", "myHub", "staff", "appointments", "checklists", "houseCard", "reports", "documents", "binderBoard", "qaReview", "pcspReviews", "signatureSheets"],
  },
  {
    username: "melissa.grant",
    roleKey: "program_manager",
    // T551: the PM's Checklists door opens Checklist assignments.
    tiles: ["ispData", "health", "quickLog", "eventReports", "messages", "scheduling", "timeClock", "myHub", "myTasks", "individuals", "staff", "appointments", "checklists", "houseCard", "reports", "documents", "binderBoard", "qaReview", "pcspReviews", "signatureSheets"],
    pill: ["home", "dashboard", "tasks", "people", "more"],
    more: ["ispData", "health", "quickLog", "eventReports", "messages", "scheduling", "timeClock", "myHub", "staff", "appointments", "checklists", "houseCard", "reports", "documents", "binderBoard", "qaReview", "pcspReviews", "signatureSheets"],
  },
  {
    username: "james.wilson",
    roleKey: "house_manager",
    tiles: ["ispData", "health", "quickLog", "eventReports", "messages", "scheduling", "timeClock", "myHub", "myTasks", "individuals", "staff", "appointments", "checklists", "houseCard", "reports", "documents", "binderBoard", "qaReview", "signatureSheets"],
    pill: ["home", "dashboard", "tasks", "people", "more"],
    more: ["ispData", "health", "quickLog", "eventReports", "messages", "scheduling", "timeClock", "myHub", "staff", "appointments", "checklists", "houseCard", "reports", "documents", "binderBoard", "qaReview", "signatureSheets"],
  },
  {
    username: "alex.morgan",
    roleKey: "dsp",
    tiles: ["ispData", "health", "quickLog", "eventReports", "messages", "timeClock", "myHub", "myTasks", "individuals", "appointments", "houseCard", "documents", "signatureSheets"],
    pill: ["home", "tasks", "people", "more"],
    more: ["ispData", "health", "quickLog", "eventReports", "messages", "timeClock", "myHub", "appointments", "houseCard", "documents", "signatureSheets"],
  },
  {
    username: "cameron.price",
    roleKey: "nurse",
    tiles: ["ispData", "health", "quickLog", "eventReports", "messages", "timeClock", "myHub", "myTasks", "individuals", "appointments", "reports", "documents", "qaReview", "pcspReviews", "signatureSheets"],
    pill: ["home", "dashboard", "tasks", "people", "more"],
    more: ["ispData", "health", "quickLog", "eventReports", "messages", "timeClock", "myHub", "appointments", "reports", "documents", "qaReview", "pcspReviews", "signatureSheets"],
  },
  {
    username: "tanya.brooks",
    roleKey: "hr",
    tiles: ["quickLog", "messages", "timeClock", "myHub", "myTasks", "staff", "binderBoard"],
    pill: ["home", "tasks", "more"],
    more: ["quickLog", "messages", "timeClock", "myHub", "staff", "binderBoard"],
  },
  {
    username: "omar.haddad",
    // Former compliance administrator: the role was removed 2026-11-02
    // (founder decision) and its holders became administrators.
    roleKey: "administrator",
    tiles: ["ispData", "health", "quickLog", "eventReports", "messages", "scheduling", "timeClock", "myHub", "myTasks", "individuals", "staff", "appointments", "checklists", "houseCard", "reports", "documents", "binderBoard", "qaReview", "pcspReviews", "signatureSheets"],
    pill: ["home", "dashboard", "tasks", "people", "more"],
    more: ["ispData", "health", "quickLog", "eventReports", "messages", "scheduling", "timeClock", "myHub", "staff", "appointments", "checklists", "houseCard", "reports", "documents", "binderBoard", "qaReview", "pcspReviews", "signatureSheets"],
  },
  {
    username: "mark.delaney",
    roleKey: "auditor",
    tiles: ["ispData", "health", "quickLog", "eventReports", "timeClock", "myHub", "myTasks", "individuals", "staff", "appointments", "houseCard", "reports", "documents", "binderBoard", "qaReview", "signatureSheets"],
    pill: ["home", "tasks", "people", "more"],
    more: ["ispData", "health", "quickLog", "eventReports", "timeClock", "myHub", "staff", "appointments", "houseCard", "reports", "documents", "binderBoard", "qaReview", "signatureSheets"],
  },
];

test("seeded demo roles: exact pill + tile + More composition per role", async () => {
  const api = new LocalApi(new MemoryStore(createEvergreenSeed()));
  for (const row of SEEDED_MATRIX) {
    const session = await api.signIn({
      agencyCode: DEMO_AGENCY_CODE,
      username: row.username,
      password: DEMO_PASSWORD_VALUE
    });
    assert.equal(session.roleKey, row.roleKey, `${row.username} role`);
    const tiles = mobileTiles({
      roleKey: session.roleKey,
      permissions: session.permissions,
      canPage: (page) => pageVisible(session, page),
    });
    assert.deepEqual(
      tiles.map((tile) => tile.id),
      row.tiles,
      `${row.roleKey} tiles`,
    );
    const pill = bottomNavItems(tiles, {
      dashboard: pageVisible(session, "Dashboard"),
    });
    assert.deepEqual(
      pill.map((item) => item.id),
      row.pill,
      `${row.roleKey} pill`,
    );
    assert.ok(pill.length <= 5, `${row.roleKey} pill stays within 5 items`);
    assert.deepEqual(
      moreSheetTiles(tiles).map((tile) => tile.id),
      row.more,
      `${row.roleKey} More sheet`,
    );
    await api.signOut();
  }
});

test("T789: the Event Reports row shows for exactly the people whose desktop home has the Event reports tab", async () => {
  const api = new LocalApi(new MemoryStore(createEvergreenSeed()));
  const phone = (session: appTypes.SessionUser) =>
    moreSheetTiles(
      mobileTiles({
        roleKey: session.roleKey,
        permissions: session.permissions,
        canPage: (page) => pageVisible(session, page),
      }),
    ).some((tile) => tile.id === "eventReports");
  const desktop = (session: appTypes.SessionUser) =>
    getSiteDetailTabs(session).some((tab) => tab.id === "reporting");
  const shown: Record<string, boolean> = {};
  for (const { username, roleKey } of SEEDED_MATRIX) {
    const session = await api.signIn({
      agencyCode: DEMO_AGENCY_CODE,
      username,
      password: DEMO_PASSWORD_VALUE,
    });
    shown[roleKey] = phone(session);
    // The role as seeded, then with each grant that touches event reports
    // turned on and off for this one person.
    for (const view of [undefined, true, false]) {
      for (const create of [undefined, true, false]) {
        const permissions = { ...session.permissions };
        if (view !== undefined) permissions["individuals.view"] = view;
        if (create !== undefined) permissions["ger.create"] = create;
        const person = { ...session, permissions };
        assert.equal(phone(person), desktop(person), `${roleKey} view=${view} create=${create}`);
      }
    }
    await api.signOut();
  }
  assert.deepEqual(shown, {
    administrator: true,
    program_manager: true,
    house_manager: true,
    dsp: true,
    nurse: true,
    hr: false,
    auditor: true,
  });
});

test("the pill is present on EVERY shell screen (batches 28-30)", () => {
  // The screens that used to drop it: mar (Meds picker), housecard,
  // sites (Select your home), notifications, the per-person sections,
  // yourshift — plus the ISP form and an open message thread.
  const views = [
    "home",
    "tasks",
    "people",
    "health",
    "mar",
    "isp",
    "quicklog",
    "eventreports",
    "housecard",
    "spending",
    "careplans",
    "consents",
    "lifeevents",
    "scheduling",
    "hub",
    "reports",
    "qa",
    "messages",
    "sites",
    "notifications",
    "yourshift",
  ];
  for (const view of views) {
    assert.equal(shellBottomNavVisible({ view }), true, view);
  }
  assert.equal(
    shellBottomNavVisible({ view: "isp", ispFormActive: true }),
    true,
    "ISP entry form open",
  );
  assert.equal(
    shellBottomNavVisible({ view: "messages", messagesInThread: true }),
    true,
    "message thread open",
  );
  assert.equal(
    shellBottomNavVisible({ view: "mar" }),
    true,
    "Meds picker open (batch 28)",
  );
});

test("each shell screen highlights its pill destination", () => {
  assert.equal(activeBottomNavFor("home"), "home");
  assert.equal(activeBottomNavFor("tasks"), "tasks");
  assert.equal(activeBottomNavFor("people"), "people");
  assert.equal(activeBottomNavFor("health"), "people");
  assert.equal(activeBottomNavFor("spending"), "people");
  assert.equal(activeBottomNavFor("mar"), "people");
  assert.equal(activeBottomNavFor("quicklog"), "more");
  assert.equal(activeBottomNavFor("housecard"), "more");
  assert.equal(activeBottomNavFor("scheduling"), "more");
  assert.equal(activeBottomNavFor("sites"), "more");
  assert.equal(activeBottomNavFor("notifications"), null, "T671: opened from the bell");
});

test("T671: a page opened from More keeps More marked; others claim nothing", () => {
  assert.equal(activeBottomNavForPage("Appointments"), "more");
  assert.equal(activeBottomNavForPage("Employee Hub"), "more");
  assert.equal(activeBottomNavForPage("Documents"), "more", "T735");
  assert.equal(activeBottomNavForPage("Extraction review"), "more", "F-541-1");
  assert.equal(activeBottomNavForPage("Acknowledgments"), "more", "F-541-1");
  assert.equal(activeBottomNavForPage("Staff"), "more", "T718");
  assert.equal(activeBottomNavForPage("Individual chart"), "people");
  assert.equal(activeBottomNavForPage("Overview"), "home");
  assert.equal(activeBottomNavForPage("Dashboard"), "dashboard");
  assert.equal(activeBottomNavForPage("Settings"), null);
});

test("T671: the More sheet can mark the screen on view", () => {
  assert.equal(currentTileFor("scheduling"), "scheduling");
  assert.equal(currentTileFor("timeclock"), "timeClock", "T658: the clock is its own screen");
  assert.equal(currentTileFor("home"), null);
  assert.equal(currentTileFor("notifications"), null);
});

test("a screen that is not about one home starts without one, only when the person's tiles offer it", () => {
  const all = (["messages", "myHub", "timeClock", "scheduling", "reports", "health", "ispData", "quickLog", "eventReports", "houseCard", "individuals", "qaReview"] as const).map((id) => ({ id }));
  for (const view of ["messages", "hub", "timeclock", "scheduling", "reports"]) {
    assert.equal(startsWithoutHome(view, all), true, view);
    assert.equal(startsWithoutHome(view, []), false, `${view} without its tile`);
  }
  // Tasks and notices are on every phone.
  assert.equal(startsWithoutHome("tasks", []), true);
  assert.equal(startsWithoutHome("notifications", []), true);
  for (const view of ["home", "sites", "health", "mar", "isp", "quicklog", "eventreports", "housecard", "people", "qa", "yourshift", "spending"]) {
    assert.equal(startsWithoutHome(view, all), false, view);
  }
});

test("the More sheet marks the full page under it", () => {
  assert.equal(currentTileForPage("Appointments"), "appointments");
  assert.equal(currentTileForPage("Documents"), "documents");
  assert.equal(currentTileForPage("Employee Hub", "binder-board"), "binderBoard");
  assert.equal(currentTileForPage("Employee Hub", "payroll"), "myHub");
  assert.equal(currentTileForPage("Checklist assignments"), "checklists");
  assert.equal(currentTileForPage("Settings"), "settings");
  assert.equal(currentTileForPage("Event report"), "eventReports", "T789: one report, opened from its notice");
  assert.equal(activeBottomNavForPage("Event report"), "more", "T789");
  assert.equal(currentTileForPage("Overview"), null);
});

test("every page that keeps More marked has a row to mark, and a row's page is that row", () => {
  const all = mobileTiles(
    ctx({
      roleKey: "administrator",
      permissions: { "hub.access": true, "individuals.view": true, "messages.use": true },
      canPage: () => true,
    }),
  );
  for (const page of Object.keys(PAGE_SLUGS)) {
    if (activeBottomNavForPage(page) === "more") assert.ok(currentTileForPage(page), page);
  }
  for (const tile of moreSheetTiles(all)) {
    const target = tileTarget(tile.id, () => true);
    if ("page" in target) {
      assert.equal(currentTileForPage(target.page, target.hubTab), tile.id);
      assert.equal(activeBottomNavForPage(target.page), "more", tile.id);
    } else {
      assert.equal(activeBottomNavFor(target.view), tile.id === "health" ? "people" : "more", tile.id);
      // The screen it opens marks the same row (T658: the clock is its own).
      assert.equal(currentTileFor(target.view), tile.id);
    }
  }
  // A PM oversees checklists instead of filling one in (T551).
  assert.deepEqual(tileTarget("checklists", (page) => page !== "Weekly checklist"), { page: "Checklist assignments" });
});

test("the More sheet carries the tiles the pill does not", () => {
  const tiles = mobileTiles(
    ctx({
      roleKey: "administrator",
      permissions: {
        "hub.access": true,
        "individuals.view": true,
        "messages.use": true,
      },
      canPage: () => true,
    }),
  );
  assert.deepEqual(
    moreSheetTiles(tiles).map((tile) => tile.id),
    ["ispData", "health", "quickLog", "eventReports", "messages", "scheduling", "timeClock", "myHub", "staff", "appointments", "checklists", "houseCard", "reports", "documents", "binderBoard", "qaReview", "pcspReviews", "signatureSheets"],
  );
});
