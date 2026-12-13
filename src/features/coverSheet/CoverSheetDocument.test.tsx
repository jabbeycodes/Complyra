import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import CoverSheetDocumentView, { CoverSheetStateChip } from "./CoverSheetDocument";
import { CoverSheetTrackingList } from "./CoverSheetsPanel";
import { completedDoc } from "./coverSheet.fixtures";
import type { CoverSheetDocument, CoverSheetListRow } from "./coverSheet";

function blank(state: CoverSheetDocument["state"]): CoverSheetDocument {
  const doc = completedDoc({ state, completedAt: null, fcsrClockStartedOn: null });
  return {
    ...doc,
    section1: { ...doc.section1, locked: state !== "created" },
    section2: { ...doc.section2, locked: !["created", "hr_prefilled"].includes(state) },
    section3: { lastName: null, firstName: null, middleName: null, otherNames: null, signed: false, signedOn: null, locked: false, protected: true },
  };
}

describe("cover sheet document", () => {
  it("lets HR edit only Section 1 at Created", () => {
    const html = renderToStaticMarkup(<CoverSheetDocumentView doc={blank("created")} audience="hr" editing={1}
      draft={{ rateOfPay: "16.50" }} />);
    assert.ok(html.includes('id="cover-rateOfPay"'));
    assert.ok(html.includes('id="cover-managerId"'));
    assert.doesNotMatch(html, /id="cover-hiringManagerName"|id="cover-interviewDate"/);
  });

  it("lets the manager edit only Section 2, and withholds Section 3's protected values", () => {
    const html = renderToStaticMarkup(<CoverSheetDocumentView doc={blank("hr_prefilled")} audience="manager" editing={2} />);
    assert.ok(html.includes('id="cover-hiringManagerName"'));
    assert.doesNotMatch(html, /id="cover-rateOfPay"/);
    assert.ok(html.includes("Maple House"), "the manager sees Section 1 read-only");
    assert.ok(html.includes("Protected — HR only"));
    assert.doesNotMatch(html, /Address/);
  });

  it("shows HR the protected values masked, with the seal and signature", () => {
    const html = renderToStaticMarkup(<CoverSheetDocumentView doc={completedDoc()} audience="hr" />);
    assert.ok(html.includes("•••-••-6789"));
    assert.ok(html.includes("••••3456"));
    assert.ok(html.includes("seal verified"));
    assert.ok(html.includes('alt="Candidate signature"'));
    assert.doesNotMatch(html, /<input|<select|<textarea/, "nothing is editable on a completed sheet");
  });

  it("shows the candidate the whole document and the disclosure open before signing", () => {
    const doc = { ...blank("manager_completed"), section3: { ...blank("manager_completed").section3, protected: undefined, ssnOnFile: false } };
    const html = renderToStaticMarkup(<CoverSheetDocumentView doc={doc} audience="candidate" section3Slot={<p>form here</p>} />);
    assert.ok(html.includes("Rate of pay") && html.includes("Hiring DPM / House Manager"));
    assert.match(html, /<details class="cover-disclosure" open="">/);
    assert.ok(html.includes("The facts set forth in my application"));
    assert.ok(html.includes("form here"));
  });

  it("renders status as icon plus text", () => {
    const html = renderToStaticMarkup(<CoverSheetStateChip state="manager_completed" />);
    assert.match(html, /<svg[^>]*aria-hidden="true"[\s\S]*Manager completed/);
  });
});

describe("HR tracking view", () => {
  const row: CoverSheetListRow = {
    id: "s1", candidateId: "c1", employeeId: null, candidateName: "Dana Reyes", position: "DSP", state: "manager_completed",
    managerName: "Morgan Hale", startDate: "2027-01-11", employmentType: "part_time", linkLive: true,
    linkExpiresAt: "2026-12-20T00:00:00Z", signedOn: null, completedAt: null, fcsrClockStartedOn: null, updatedAt: "2026-12-13T00:00:00Z",
  };

  it("shows every sheet with its state and whose turn it is", () => {
    const html = renderToStaticMarkup(<CoverSheetTrackingList rows={[row, { ...row, id: "s2", state: "complete", fcsrClockStartedOn: "2026-12-13" }]}
      selectedId={null} today="2026-12-15" onSelect={() => undefined} />);
    assert.ok(html.includes("Waiting on the candidate — Section 3"));
    assert.ok(html.includes("Link live until"));
    assert.ok(html.includes("Filed to the candidate record"));
    assert.ok(html.includes("FCSR screening clock: day 2"));
  });

  it("explains an empty board", () => {
    const html = renderToStaticMarkup(<CoverSheetTrackingList rows={[]} selectedId={null} today="2026-12-15" onSelect={() => undefined} />);
    assert.ok(html.includes("No cover sheets yet"));
  });
});
