/** Issue #96 — the monthly report on screen: the summary's draft, sign and re-open, and what main does around it. */
import { test, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { installDom } from "../dashboards/dashboardTestHarness";
import type { ComplyraApi } from "../../data/localApi";
import { centralTodayIso } from "../../data/menuRecords";
import { MONTHLY_SUMMARY_CHANGED, type IspProgramView, type IspScoringMethod, type ShiftNoteMonthlyReport, type ShiftNoteView } from "../../data/shiftNotes";

let rtl: typeof import("@testing-library/react");
let Report: typeof import("./MonthlyShiftReport").default;
let Host: typeof import("../../components/ConfirmDialog").ConfirmDialogHost;

const month = centralTodayIso().slice(0, 7);
const year = month.slice(0, 4);
const scale: IspScoringMethod = {
  id: "m1", agencyId: "a1", name: "Yes/No", createdBy: "", createdByName: "", createdAt: "",
  levels: [
    { id: "yes", caption: "Yes", shortLabel: "Y", reportable: true, sortOrder: 0 },
    { id: "no", caption: "No", shortLabel: "N", reportable: true, sortOrder: 1 },
  ],
};
const plan = {
  id: "p1", agencyId: "a1", individualId: "i1", planYear: year, name: `${year} ISP`,
  effectiveOn: `${year}-01-01`, expiresOn: `${year}-12-31`, schedule: "per_shift", maxEntriesPerDay: 3,
  scoringMethodId: "m1", status: "approved", approvedBy: "u1", approvedByName: "", approvedAt: `${year}-01-01T12:00:00Z`,
  createdBy: "u1", createdByName: "", createdAt: "", updatedAt: "",
  tasks: [{ id: "t1", programId: "p1", title: "Morning routine", instructions: "", sortOrder: 0 }],
  scoringMethod: scale,
} as unknown as IspProgramView;
const note = {
  id: "n1", agencyId: "a1", individualId: "i1", programId: "p1", noteDate: `${month}-01`, shift: "Day", summary: "Calm.",
  timeSpentMinutes: 60, staffUserId: "u2", staffName: "Staff One", createdAt: "", updatedAt: "", deletedAt: null,
  programName: plan.name, scoringMethodName: "Yes/No",
  scores: [{ id: "s1", noteId: "n1", taskId: "t1", taskTitle: "Morning routine", levelId: "yes", comment: "" }],
} as unknown as ShiftNoteView;

let saved: ShiftNoteMonthlyReport | null;
let calls: string[];
let clock: number;
const stamp = () => new Date(Date.UTC(2026, 0, 1) + ++clock).toISOString();
const row = (over: Partial<ShiftNoteMonthlyReport> = {}): ShiftNoteMonthlyReport => ({
  id: "r1", agencyId: "a1", individualId: "i1", programId: "p1", month, narrative: "A calm month.",
  signedBy: "", signedByName: "", signedByTitle: "", signedAt: "", createdBy: "u1", createdByName: "",
  createdAt: "", updatedAt: stamp(), signedVersions: [], ...over,
});
const api = {
  getIspData: async (_id: string, range?: { from: string; to: string }) => {
    calls.push(`read ${range?.from}`);
    return { programs: [plan], scoringMethods: [scale], notes: [note] };
  },
  getShiftNoteMonthlyReport: async () => saved,
  saveShiftNoteMonthlyReport: async (input: { narrative: string; basedOn: string | null }) => {
    if ((saved?.updatedAt ?? null) !== input.basedOn) throw new Error(MONTHLY_SUMMARY_CHANGED);
    calls.push(`save ${input.narrative}`);
    return (saved = row({ narrative: input.narrative }));
  },
  signShiftNoteMonthlyReport: async () => {
    calls.push(`sign ${saved!.narrative}`);
    return (saved = { ...saved!, signedByName: "Pat Manager", signedByTitle: "Program Manager", signedAt: "2026-11-01T03:30:00Z", updatedAt: stamp() });
  },
  reopenShiftNoteMonthlyReport: async () => {
    calls.push("reopen");
    return (saved = { ...saved!, signedAt: "", signedByName: "", updatedAt: stamp(), signedVersions: [{
      narrative: saved!.narrative, signedByName: "Pat Manager", signedByTitle: "", signedAt: saved!.signedAt, reopenedByName: "Pat Manager", reopenedAt: saved!.signedAt,
    }] });
  },
} as unknown as ComplyraApi;

before(async () => {
  installDom();
  rtl = await import("@testing-library/react");
  Report = (await import("./MonthlyShiftReport")).default;
  Host = (await import("../../components/ConfirmDialog")).ConfirmDialogHost;
});
beforeEach(() => { clock = 0; calls = []; saved = row(); });
afterEach(() => rtl.cleanup());

const button = (name: string | RegExp) => rtl.screen.findByRole("button", { name }) as Promise<HTMLButtonElement>;
const press = async (name: string | RegExp) => rtl.fireEvent.click(await button(name));
/** The question's own button, not the one under it with the same name. */
const answer = async (name: string) =>
  rtl.fireEvent.click(rtl.within(await rtl.screen.findByRole("alertdialog")).getByRole("button", { name }));
const box = () => rtl.screen.findByRole("textbox") as Promise<HTMLTextAreaElement>;
const type = async (text: string) => rtl.fireEvent.change(await box(), { target: { value: text } });

function open({ write = true, onClose = () => {} } = {}) {
  const view = (refreshKey: number) => (
    <>
      <Report
        individualId="i1" individualName="Individual One" individualIdLabel="ID-1" siteName="Cedar House"
        loadBrand={async () => ({ agencyName: "Evergreen Care" })} api={api} sessionName="Pat Manager"
        runIsp={(action) => action().then(() => true, () => false)}
        roleKey={write ? "program_manager" : "dsp"} canWriteSummary={write} staffTitles={{ u2: "DSP" }}
        refreshKey={refreshKey} onClose={onClose}
      />
      <Host />
    </>
  );
  const shown = rtl.render(view(0));
  return { readAgain: () => shown.rerender(view(1)) };
}

test("it reads the whole month, and shows scores, staff and the day grid", async () => {
  open();
  await rtl.screen.findByRole("heading", { name: "Monthly score summary" });
  assert.deepEqual(calls, [`read ${month}-01`]);
  const text = document.body.textContent!;
  for (const words of ["Morning routine", "100%", "Y · SO", "Staff One", "STAFF PROVIDING SERVICE/ACTION"]) assert.ok(text.includes(words), words);
});

test("signing asks first, then locks the words on screen", async () => {
  open();
  await type("A better month.");
  await press("Sign summary");
  assert.ok(!calls.some((call) => call.startsWith("sign")));
  await answer("Sign summary");
  await button("Re-open summary");
  assert.deepEqual(calls.filter((call) => !call.startsWith("read")), ["save A better month.", "sign A better month."]);
  // The signature is in Central time: still October 31 there.
  assert.match(document.body.textContent!, /Signed by Pat Manager, Program Manager on Oct 31, 2026, 10:30 PM Central/);
});

test("re-opening asks first and keeps the signed version", async () => {
  saved = row({ signedAt: "2026-11-01T03:30:00Z", signedByName: "Pat Manager" });
  open();
  await press("Re-open summary");
  await answer("Re-open summary");
  assert.equal((await box()).value, "A calm month.");
  assert.match(document.body.textContent!, /Earlier signed versions \(1\)/);
});

test("staff who cannot write it still read it, marked as a draft", async () => {
  open({ write: false });
  await rtl.screen.findByText("A calm month.");
  assert.match(document.body.textContent!, /Draft, not signed/);
  assert.equal(rtl.screen.queryByRole("button", { name: /Sign|Save/ }), null);
});

test("closing with words not saved asks first", async () => {
  let closed = 0;
  open({ onClose: () => { closed += 1; } });
  await type("Unsaved words.");
  await press("Close report");
  await answer("Keep editing");
  assert.equal(closed, 0);
  assert.equal((await box()).value, "Unsaved words.");
});

test("someone else's newer version is shown beside the words being typed, and neither is lost", async () => {
  const { readAgain } = open();
  await type("My words.");
  saved = row({ narrative: "Their words." });
  readAgain();
  await rtl.screen.findByText("Their words.");
  assert.equal((await box()).value, "My words.");
  assert.equal((await button("Save draft")).disabled, true);
  await press("Keep my words instead");
  await press("Save draft");
  await rtl.waitFor(() => assert.ok(calls.includes("save My words.")));
});

test("a save that loses the race keeps the words and shows the other version", async () => {
  open();
  await type("My words.");
  saved = row({ narrative: "Their words." });
  await press("Save draft");
  await rtl.screen.findByText("Their words.");
  assert.equal((await box()).value, "My words.");
});
