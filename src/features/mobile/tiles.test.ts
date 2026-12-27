import { test } from "node:test";
import assert from "node:assert/strict";
import { mobileTiles, type MobileTileContext } from "./tiles";

function ctx(partial: Partial<MobileTileContext>): MobileTileContext {
  return {
    roleKey: "dsp",
    permissions: {},
    canPage: () => false,
    ...partial,
  };
}

const ids = (context: MobileTileContext) => mobileTiles(context).map((t) => t.id);

test("a DSP sees the daily-driver tiles and nothing they cannot use", () => {
  const tiles = ids(
    ctx({
      roleKey: "dsp",
      permissions: {
        "hub.access": true,
        "individuals.view": true,
        "messages.use": true,
      },
      canPage: (page) => page === "Weekly checklist",
    }),
  );
  assert.deepEqual(tiles, [
    "ispData",
    "health",
    "quickLog",
    "messages",
    "timeClock",
    "myHub",
    "myTasks",
    "individuals",
    "checklists",
  ]);
  // No separate Shift Notes tile: a shift note is an ISP data entry, so
  // ISP Data is the one door for the home's notes.
  assert.ok(!(tiles as string[]).includes("shiftNotes"));
});

test("tiles a role cannot use do not render at all", () => {
  // HR has no chart, shift-note or hub-independent clinical surface here.
  const tiles = ids(ctx({ roleKey: "hr_admin", permissions: {} }));
  assert.deepEqual(tiles, ["myTasks"]);
});

test("an auditor gets read surfaces but no time clock without hub access", () => {
  const tiles = ids(
    ctx({
      roleKey: "auditor",
      permissions: { "individuals.view": true },
      canPage: (page) => page === "Appointments" || page === "Supply forecast",
    }),
  );
  // No standalone Medications tile for ANY role (founder directive,
  // 2026-10-31): medications live under Health — the auditor reaches
  // the MAR through the Health tile's Medications section, read-only.
  assert.ok(!(tiles as string[]).includes("medications"));
  assert.ok(!(tiles as string[]).includes("shiftNotes"));
  assert.ok(tiles.includes("ispData"));
  // Health is a read surface for auditors too (statuses, no log actions) —
  // the tile gate mirrors the chart's canViewHealthTrack.
  assert.ok(tiles.includes("health"));
  assert.ok(tiles.includes("appointments"));
  // No separate Med Count tile either: the count lives in the MAR,
  // under Medications, under Health.
  assert.ok(!tiles.includes("medCount" as never));
  assert.ok(!tiles.includes("timeClock"));
  // Messaging is staff communication, not a record surface: no tile.
  assert.ok(!tiles.includes("messages"));
});

test("the messages tile mirrors canUseMessaging, auditors excluded outright", () => {
  // Operational roles with the permission see the tile.
  assert.ok(
    ids(
      ctx({ roleKey: "dsp", permissions: { "messages.use": true } }),
    ).includes("messages"),
  );
  assert.ok(
    ids(
      ctx({ roleKey: "nurse", permissions: { "messages.use": true } }),
    ).includes("messages"),
  );
  // Without the permission there is no tile, whatever the role.
  assert.ok(!ids(ctx({ roleKey: "dsp", permissions: {} })).includes("messages"));
  // HARD RULE (PR #121): an auditor never gets the tile — even if the
  // messages.use permission was mistakenly granted to the auditor
  // template, the role half of canUseMessaging keeps messaging closed.
  assert.ok(
    !ids(
      ctx({
        roleKey: "auditor",
        permissions: { "messages.use": true, "individuals.view": true },
      }),
    ).includes("messages"),
  );
});

test("the health tile mirrors the chart's health-track view gate", () => {
  // canViewHealthTrack: individuals.view required, and HR never sees it.
  assert.ok(
    ids(ctx({ roleKey: "dsp", permissions: { "individuals.view": true } })).includes("health"),
  );
  assert.ok(
    !ids(ctx({ roleKey: "hr", permissions: { "individuals.view": true } })).includes("health"),
  );
  assert.ok(!ids(ctx({ roleKey: "dsp", permissions: {} })).includes("health"));
});

test("page-gated tiles follow the desktop page gate exactly", () => {
  const base = ctx({ roleKey: "house_manager", permissions: { "hub.access": true } });
  assert.ok(!ids(base).includes("appointments"));
  const withPages = ctx({
    roleKey: "house_manager",
    permissions: { "hub.access": true },
    canPage: () => true,
  });
  assert.ok(ids(withPages).includes("appointments"));
  assert.ok(ids(withPages).includes("checklists"));
  assert.ok(ids(withPages).includes("houseCard"));
  assert.ok(!ids(withPages).includes("medCount" as never));
  // Messages is NOT page-gated: it follows the messages.use permission,
  // so a permissive page gate alone never surfaces it.
  assert.ok(!ids(withPages).includes("messages"));
});

test("the scheduling tile follows the desktop Scheduling page gate exactly", () => {
  // pageVisible("Scheduling") in the app is the role list — house
  // managers, program managers, administrators. The tile restates that
  // gate through canPage, so it appears exactly when the page does.
  for (const roleKey of ["house_manager", "program_manager", "administrator"]) {
    assert.ok(
      ids(ctx({ roleKey, canPage: (page) => page === "Scheduling" })).includes("scheduling"),
      `${roleKey} with the page gate should see scheduling`,
    );
  }
  // The gate closed means no tile, whatever else the role can open.
  for (const roleKey of ["dsp", "nurse", "auditor", "house_manager"]) {
    assert.ok(
      !ids(
        ctx({
          roleKey,
          permissions: { "hub.access": true, "individuals.view": true },
          canPage: (page) => page === "Weekly checklist" || page === "House Card",
        }),
      ).includes("scheduling"),
      `${roleKey} without the page gate should not see scheduling`,
    );
  }
});

test("the quick log tile opens when the role records in any field-log domain or views health", () => {
  // Menu entry is a role list (dsp included) — no permission keys needed.
  assert.ok(ids(ctx({ roleKey: "dsp", permissions: {} })).includes("quickLog"));
  assert.ok(ids(ctx({ roleKey: "nurse", permissions: {} })).includes("quickLog"));
  // Mileage alone opens it (HR records mileage and nothing else here).
  assert.ok(
    ids(ctx({ roleKey: "hr", permissions: { "mileage.manage": true } })).includes("quickLog"),
  );
  // GER filing alone opens it (HR records nothing else in the field log
  // without a mileage grant, so the GER grant is the only door here).
  assert.ok(
    ids(ctx({ roleKey: "hr", permissions: { "ger.create": true } })).includes("quickLog"),
  );
  // Health viewing alone opens it: an auditor records in NO domain, but
  // health statuses (and filed GERs) are read surfaces for them, so the
  // tile renders with those rows only.
  assert.ok(
    ids(ctx({ roleKey: "auditor", permissions: { "individuals.view": true } })).includes("quickLog"),
  );
  assert.ok(!ids(ctx({ roleKey: "hr", permissions: {} })).includes("quickLog"));
});

test("tile order is daily-driver order, ISP data first, no medications tile", () => {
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
  assert.equal(tiles[0].id, "ispData");
  assert.deepEqual(
    tiles.map((t) => t.id),
    [
      "ispData",
      "health",
      "quickLog",
      "eventReports",
      "messages",
      "scheduling",
      "timeClock",
      "myHub",
      "myTasks",
      "individuals",
      "staff",
      "appointments",
      "checklists",
      "houseCard",
      "reports",
      "documents",
      "binderBoard",
      "qaReview",
      "pcspReviews",
      "signatureSheets",
    ],
  );
  for (const tile of tiles) {
    assert.ok(tile.label.length > 0);
    assert.ok(tile.hint.length > 0);
  }
});

test("no role gets a standalone medications tile — Health is the meds door", () => {
  // Founder directive (2026-10-31): medications live UNDER Health.
  // Every role that can see meds (canSeeMeds — all but HR) reaches the
  // MAR through the Health tile's Medications section instead.
  for (const roleKey of [
    "administrator",
    "compliance_admin",
    "program_manager",
    "house_manager",
    "dsp",
    "nurse",
    "hr",
    "auditor",
  ]) {
    const tiles = ids(
      ctx({
        roleKey,
        permissions: {
          "hub.access": true,
          "individuals.view": true,
          "messages.use": true,
        },
        canPage: () => true,
      }),
    );
    assert.ok(
      !(tiles as string[]).includes("medications"),
      `${roleKey} must not get a medications tile`,
    );
  }
  // The Health tile's hint says it covers medications.
  const health = mobileTiles(
    ctx({ roleKey: "dsp", permissions: { "individuals.view": true } }),
  ).find((tile) => tile.id === "health");
  assert.ok(health && /medications/i.test(health.hint));
});

test("phase 4b tiles follow their desktop gates exactly", () => {
  // My Hub rides hub.access, like the Time Clock tile.
  assert.ok(!ids(ctx({ roleKey: "dsp", permissions: {} })).includes("myHub"));
  assert.ok(
    ids(ctx({ roleKey: "dsp", permissions: { "hub.access": true } })).includes("myHub"),
  );
  // Report Library and QA Review render only when the desktop page
  // gate admits the role — no page access, no tile.
  const noPages = ids(ctx({ roleKey: "house_manager", permissions: {} }));
  assert.ok(!noPages.includes("reports"));
  assert.ok(!noPages.includes("qaReview"));
  const withPages = ids(
    ctx({
      roleKey: "house_manager",
      permissions: {},
      canPage: (page) => page === "Report Library" || page === "QA Review",
    }),
  );
  assert.ok(withPages.includes("reports"));
  assert.ok(withPages.includes("qaReview"));
});

test("T718: Staff has a door on the phone exactly when the Staff page opens", () => {
  assert.ok(ids(ctx({ roleKey: "program_manager", canPage: (page) => page === "Staff" })).includes("staff"));
  assert.ok(!ids(ctx({ roleKey: "program_manager", canPage: (page) => page !== "Staff" })).includes("staff"));
});

test("T692: document records and the Binder Board have a door exactly where their pages open", () => {
  const manager = ctx({
    roleKey: "program_manager",
    permissions: { "hub.access": true, "hub.view_team": true },
    canPage: (page) => page === "Documents",
  });
  assert.ok(ids(manager).includes("documents"));
  assert.ok(ids(manager).includes("binderBoard"));
  const dsp = ids(ctx({ roleKey: "dsp", permissions: { "hub.access": true } }));
  assert.ok(!dsp.includes("documents"));
  assert.ok(!dsp.includes("binderBoard"));
  // The board is a tab of the Employee Hub: no hub, no door.
  assert.ok(!ids(ctx({ roleKey: "auditor", permissions: {} })).includes("binderBoard"));
});

test("F-541-1: the PCSP pages have a door on the phone exactly when each page opens", () => {
  const seen = (page: string) => ids(ctx({ roleKey: "program_manager", canPage: (name) => name === page }));
  assert.ok(seen("Extraction review").includes("pcspReviews"));
  assert.ok(!seen("Extraction review").includes("signatureSheets"));
  assert.ok(seen("Acknowledgments").includes("signatureSheets"));
  assert.ok(!seen("Acknowledgments").includes("pcspReviews"));
});

test("T789: Event Reports has a door on the phone exactly where the desktop shows the tab", () => {
  const seen = (page: string) => mobileTiles(ctx({ roleKey: "dsp", canPage: (name) => name === page }));
  assert.equal(seen("Event report").find((row) => row.id === "eventReports")?.label, "Event Reports");
  assert.ok(!seen("Staff").some((row) => row.id === "eventReports"));
  // Filing alone (HR with the grant) opens Quick log, not the report list:
  // the desktop shows that person no Event reports tab either.
  const filesOnly = ids(ctx({ roleKey: "hr", permissions: { "ger.create": true } }));
  assert.ok(filesOnly.includes("quickLog"));
  assert.ok(!filesOnly.includes("eventReports"));
});
