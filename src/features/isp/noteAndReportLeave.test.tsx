/** A shift note (#709) and the monthly summary (#96) on one chart: both can hold unsaved words, and neither loses the other's. */
import { test, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { useState } from "react";
import { apiWith, installDom } from "../dashboards/dashboardTestHarness";
import { centralTodayIso } from "../../data/menuRecords";
import type { SessionUser } from "../../data/types";
import type { IspProgramView, IspScoringMethod, ShiftNoteMonthlyReport, ShiftNoteView } from "../../data/shiftNotes";

let rtl: typeof import("@testing-library/react");
let Section: typeof import("./ShiftNoteSection").default;
let Host: typeof import("../../components/ConfirmDialog").ConfirmDialogHost;
let leavePage: typeof import("../../navigation/leaveGuard").leavePage;

const NOTE = "Made breakfast with one reminder";
const SUMMARY = "A calm month.";
const ASKS_NOTE = "Discard this shift note?";
const ASKS_SUMMARY = "Leave without saving the summary?";
const today = centralTodayIso();
const month = today.slice(0, 7);
const year = today.slice(0, 4);
const scale = {
  id: "m1", agencyId: "a1", name: "Yes/No", createdBy: "", createdByName: "", createdAt: "",
  levels: [{ id: "yes", caption: "Yes", shortLabel: "Y", reportable: true, sortOrder: 0 }],
} as IspScoringMethod;
const plan = {
  id: "p1", agencyId: "a1", individualId: "i1", planYear: year, name: `${year} ISP`,
  effectiveOn: `${year}-01-01`, expiresOn: `${year}-12-31`, schedule: "per_shift", maxEntriesPerDay: 3,
  scoringMethodId: "m1", status: "approved", approvedBy: "u1", approvedByName: "", approvedAt: `${year}-01-01T12:00:00Z`,
  createdBy: "u1", createdByName: "", createdAt: "", updatedAt: "", goalService: "Live more independently",
  tasks: [], scoringMethod: scale,
} as unknown as IspProgramView;
const noteOn = (id: string, shift: string, noteDate = today) => ({
  id, agencyId: "a1", individualId: "i1", programId: "p1", noteDate, shift, summary: `Saved ${id}.`,
  timeSpentMinutes: 60, staffUserId: "u1", staffName: "Staff One", createdAt: "", updatedAt: "", deletedAt: null,
  programName: plan.name, scoringMethodName: "Yes/No", scores: [],
}) as unknown as ShiftNoteView;

let saved: ShiftNoteMonthlyReport | null;
let notes: ShiftNoteView[];

before(async () => {
  installDom();
  rtl = await import("@testing-library/react");
  Section = (await import("./ShiftNoteSection")).default;
  Host = (await import("../../components/ConfirmDialog")).ConfirmDialogHost;
  ({ leavePage } = await import("../../navigation/leaveGuard"));
});
beforeEach(() => {
  saved = null;
  notes = [noteOn("day", "Day"), noteOn("evening", "Evening")];
});
afterEach(() => rtl.cleanup());

const api = apiWith({
  listFallPrompts: async () => [],
  listAloneTime: async () => [],
  getMySignature: async () => null,
  getIspData: async () => ({ programs: [plan], scoringMethods: [scale], notes }),
  getShiftNoteMonthlyReport: async () => saved,
  saveShiftNoteMonthlyReport: async (input) =>
    (saved = {
      id: "r1", agencyId: "a1", individualId: "i1", programId: "p1", month, signedBy: "", signedByName: "", signedByTitle: "",
      signedAt: "", createdBy: "u1", createdByName: "", createdAt: "", updatedAt: "2026-01-01T00:00:00Z", signedVersions: [],
      narrative: (input as { narrative: string }).narrative,
    }),
});

/** The chart reads its notes again after every save, as IndividualChart does. */
function Chart() {
  const [shown, setShown] = useState(notes);
  return (
    <>
      <Section
        individualId="i1" data={{ programs: [plan], scoringMethods: [scale], notes: shown }} api={api}
        runIsp={async (action) => {
          const ok = await action().then(() => true, () => false);
          setShown([...notes]);
          return ok;
        }}
        session={{ userId: "u1", roleKey: "program_manager", fullName: "Pat Manager", agencyId: "a1" } as SessionUser}
        canEnter canConfigure defaultLocation="Cedar House" staffTitle="Program Manager" staffName="Pat Manager"
        legalName="Individual One" dateOfBirth="1990-01-01" defaultWaiverService=""
        loadBrand={async () => ({ agencyName: "Evergreen Care" })} onOpenNotes={async () => {}}
      />
      <Host />
    </>
  );
}

const button = (name: string | RegExp) => rtl.screen.findByRole("button", { name });
const press = async (name: string | RegExp) => {
  const found = await button(name);
  await rtl.act(async () => void rtl.fireEvent.click(found));
};
const noteBox = () => rtl.screen.getByLabelText("Progress note") as HTMLTextAreaElement;
const summaryBox = () => rtl.screen.findByLabelText(/Describe the Individual/) as Promise<HTMLTextAreaElement>;
const type = (box: HTMLElement, value: string) => rtl.fireEvent.change(box, { target: { value } });
const answer = async (title: string, name: string) => {
  const ask = await rtl.screen.findByRole("alertdialog", { name: title });
  rtl.fireEvent.click(rtl.within(ask).getByRole("button", { name }));
  await rtl.waitFor(() => assert.equal(rtl.screen.queryByRole("alertdialog", { name: title }), null));
};
const noQuestion = () => assert.equal(rtl.screen.queryByRole("alertdialog"), null);

async function writeBoth() {
  rtl.render(<Chart />);
  await press("New shift note");
  type(noteBox(), NOTE);
  await press("Open monthly report");
  type(await summaryBox(), SUMMARY);
}
async function bothKept() {
  assert.equal(noteBox().value, NOTE);
  assert.equal((await summaryBox()).value, SUMMARY);
}

test("leaving the chart asks about the note and the summary, and keeping one keeps both", async () => {
  await writeBoth();
  let left = 0;
  const leave = () => rtl.act(() => leavePage(() => { left += 1; }));
  await leave();
  await answer(ASKS_NOTE, "Discard note");
  await answer(ASKS_SUMMARY, "Keep editing");
  assert.equal(left, 0);
  await bothKept();
  await leave();
  await answer(ASKS_NOTE, "Discard note");
  await answer(ASKS_SUMMARY, "Leave without saving");
  await rtl.waitFor(() => assert.equal(left, 1));
});

test("closing the report asks about the summary only, and the note stays", async () => {
  await writeBoth();
  await press("Close report");
  await answer(ASKS_SUMMARY, "Leave without saving");
  await button("Open monthly report");
  noQuestion();
  assert.equal(noteBox().value, NOTE);
});

test("cancelling the note asks about the note only, and the summary stays", async () => {
  await writeBoth();
  await press("Cancel");
  await answer(ASKS_NOTE, "Discard note");
  await button("New shift note");
  noQuestion();
  assert.equal((await summaryBox()).value, SUMMARY);
});

test("saving the summary leaves the half-written note, which still asks", async () => {
  await writeBoth();
  await press("Save draft");
  await rtl.screen.findByText("Draft saved, not signed");
  await bothKept();
  let left = 0;
  await rtl.act(() => leavePage(() => { left += 1; }));
  await answer(ASKS_NOTE, "Discard note");
  await rtl.waitFor(() => assert.equal(left, 1));
  noQuestion();
});

const editBox = () => rtl.screen.getByLabelText("Progress note") as HTMLTextAreaElement;
const list = () => document.querySelector(".isp-notes-list")!.textContent!;
const editFirst = async () => {
  rtl.fireEvent.click((await rtl.screen.findAllByRole("button", { name: "Edit" }))[0]);
  type(editBox(), NOTE);
};

test("picking another shift keeps a note being edited, with its words", async () => {
  rtl.render(<Chart />);
  await editFirst();
  const words = editBox();
  type(rtl.screen.getByLabelText("Shift", { selector: ".isp-shift-filter select" }), "Evening");
  assert.equal(rtl.screen.queryByLabelText("Progress note"), words, "the same box, still on screen");
  assert.equal(words.value, NOTE);
  assert.ok(list().includes("Saved evening."));
  // Once it is closed the list is what was picked.
  await press("Cancel");
  await answer("Discard your changes?", "Discard changes");
  await rtl.waitFor(() => assert.ok(!list().includes("Saved day.")));
  assert.ok(list().includes("Saved evening."));
});

test("showing fewer notes, or another month, keeps a note being edited", async () => {
  notes = [1, 2, 3, 4, 5, 6, 7].map((n) => noteOn(`n${n}`, "Day"));
  notes.push(noteOn("old", "Day", `${Number(year) - 1}-06-10`));
  rtl.render(<Chart />);
  await press("Show all 7 notes");
  const edits = await rtl.screen.findAllByRole("button", { name: "Edit" });
  rtl.fireEvent.click(edits[6]);
  type(editBox(), NOTE);
  await press("Show the 5 newest only");
  assert.equal(rtl.screen.queryByLabelText<HTMLTextAreaElement>("Progress note")?.value, NOTE);
  type(rtl.screen.getByLabelText("Report window"), `${Number(year) - 1}-06`);
  assert.equal(rtl.screen.queryByLabelText<HTMLTextAreaElement>("Progress note")?.value, NOTE);
  assert.ok(list().includes("Saved old."));
});
