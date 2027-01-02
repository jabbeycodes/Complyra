/**
 * T820: who the Report Library's staff picker offers, and who the staff
 * training checklist will print for.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/features/reports/reportStaffScope.test.tsx
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DataContext } from "../../data/DataProvider";
import { isAgencyWideViewer, staffVisibleTo } from "../../data/dashboard";
import { everyStaff } from "../../data/staffDeactivation";
import { demoContext } from "../../testSupport/reportRuns";
import ReportLibraryPage from "./ReportLibraryPage";
import { REPORT_RUNNERS, reportStaff, type ReportRunContext } from "./reportRunners";

/**
 * The house manager as the hosted app loads them. HostedApi reads every
 * membership of the agency (the memberships policy is agency-wide), while the
 * demo store narrows the list first, so the demo alone cannot show the leak.
 */
async function hostedHouseManager(): Promise<ReportRunContext> {
  const [manager, admin] = await Promise.all([demoContext("house_manager"), demoContext("administrator")]);
  return { ...manager, workspace: { ...manager.workspace, staff: admin.workspace.staff } };
}

const ids = (rows: { id: string }[]) => rows.map((row) => row.id).sort();
const checklist = REPORT_RUNNERS["staff-training-checklist"];

test("T820: a house manager is offered the staff of their homes, the same people as the Staff page", async () => {
  const ctx = await hostedHouseManager();
  assert.equal(isAgencyWideViewer(ctx.session), false);
  const offered = reportStaff(ctx);
  assert.deepEqual(ids(offered), ids(staffVisibleTo(ctx.session, ctx.workspace.staff, ctx.workspace.assignmentSiteIds)));
  assert.ok(offered.some((row) => row.id === ctx.session.userId), "still offered themselves");
  assert.ok(offered.length < everyStaff(ctx.workspace).length, "not the whole agency");
  assert.ok(offered.every((row) => row.siteId === ctx.session.siteId || row.id === ctx.session.userId));
});

test("T820: a floater working at the manager's home is offered, one working elsewhere is not", async () => {
  const ctx = await hostedHouseManager();
  const home = ctx.session.siteId!;
  const away = ctx.workspace.sites.find((site) => site.id !== home)?.id ?? "another-home";
  const outsiders = ctx.workspace.staff.filter((row) => row.siteId && row.siteId !== home);
  assert.ok(outsiders.length >= 2, "the demo agency has staff at other homes");
  const [floater, stranger] = outsiders;
  const houseStaffIds = {
    ...ctx.workspace.houseStaffIds,
    [home]: [...(ctx.workspace.houseStaffIds?.[home] ?? []), floater.id],
    [away]: [stranger.id],
  };
  const offered = ids(reportStaff({ ...ctx, workspace: { ...ctx.workspace, houseStaffIds } }));
  assert.ok(offered.includes(floater.id));
  assert.ok(!offered.includes(stranger.id));
});

test("T820: a deactivated person is offered only to a manager of their home", async () => {
  const ctx = await hostedHouseManager();
  const [sample] = ctx.workspace.staff;
  const deactivatedStaff = [
    { ...sample, id: "left-here", siteId: ctx.session.siteId },
    { ...sample, id: "left-elsewhere", siteId: "another-home" },
  ];
  const offered = ids(reportStaff({ ...ctx, workspace: { ...ctx.workspace, deactivatedStaff } }));
  assert.ok(offered.includes("left-here"));
  assert.ok(!offered.includes("left-elsewhere"));
});

test("T820: the report itself refuses a house manager another home's staff member", async () => {
  const ctx = await hostedHouseManager();
  const outsider = ctx.workspace.staff.find((row) => row.siteId && row.siteId !== ctx.session.siteId)!;
  await assert.rejects(checklist(ctx, { staffUserId: outsider.id }), /not in your scope/);
  assert.ok((await checklist(ctx, { staffUserId: ctx.session.userId })).name.endsWith(".pdf"));
});

test("T820: an administrator still gets everyone, and can print for anyone", async () => {
  const ctx = await demoContext("administrator");
  assert.deepEqual(ids(reportStaff(ctx)), ids(everyStaff(ctx.workspace)));
  const outsider = ctx.workspace.staff.find((row) => row.siteId && row.siteId !== ctx.session.siteId)!;
  assert.ok((await checklist(ctx, { staffUserId: outsider.id })).name.endsWith(".pdf"));
});

test("T820: the picker on the page lists only those people", async () => {
  const ctx = await hostedHouseManager();
  const allowed = new Set(ids(reportStaff(ctx)));
  assert.ok(allowed.size < ctx.workspace.staff.length);
  const html = renderToStaticMarkup(
    <DataContext.Provider value={ctx as unknown as React.ContextType<typeof DataContext>}><ReportLibraryPage /></DataContext.Provider>);
  for (const row of ctx.workspace.staff) {
    assert.equal(html.includes(`${row.name} · ${row.role}`), allowed.has(row.id), row.name);
  }
});
