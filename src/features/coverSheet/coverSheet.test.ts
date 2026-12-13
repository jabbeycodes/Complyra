import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  COVER_SHEET_STATES, COVER_SHEET_STATE_LABELS, coverSheetPrintHtml, coverSheetToken, coverSheetUrl, editableSection,
  fcsrClock, isPlausibleSsn, section1Missing, section2Missing,
} from "./coverSheet";
import { completedDoc } from "./coverSheet.fixtures";

const migration = readFileSync(
  new URL("../../../supabase/migrations/20261213160000_applicant_cover_sheet.sql", import.meta.url), "utf8");

describe("cover sheet state machine (client half)", () => {
  it("runs Created → HR prefilled → Manager completed → Candidate signed → Complete", () => {
    assert.deepEqual(COVER_SHEET_STATES.map((s) => COVER_SHEET_STATE_LABELS[s]),
      ["Created", "HR prefilled", "Manager completed", "Candidate signed", "Complete"]);
  });

  it("hands the pen to exactly one section per state, in order", () => {
    assert.deepEqual(COVER_SHEET_STATES.map(editableSection), [1, 2, 3, null, null]);
  });

  it("matches the database's state list and its one-step rule", () => {
    assert.match(migration, /check \(state in \('created', 'hr_prefilled', 'manager_completed', 'candidate_signed', 'complete'\)\)/);
    assert.match(migration, /private\.cover_sheet_state_rank\(new\.state\) > private\.cover_sheet_state_rank\(old\.state\) \+ 1/);
  });
});

describe("candidate link", () => {
  it("reads only a 64-hex token from its own route", () => {
    const token = "a".repeat(64);
    assert.equal(coverSheetToken(`#/cover-sheet/${token}`), token);
    assert.equal(coverSheetToken(`#/candidate-intake/${token}`), undefined);
    assert.equal(coverSheetToken("#/cover-sheet/abc"), undefined);
    assert.equal(coverSheetUrl(token, "https://secure.complyrer.com"), `https://secure.complyrer.com/#/cover-sheet/${token}`);
  });
});

describe("FCSR screening clock", () => {
  it("starts on the signature date and counts days since", () => {
    assert.equal(fcsrClock(null, "2026-12-20"), null);
    assert.equal(fcsrClock("2026-12-13", "2026-12-13")?.days, 0);
    assert.equal(fcsrClock("2026-12-13", "2026-12-20")?.days, 7);
    assert.match(fcsrClock("2026-12-13", "2026-12-20")!.label, /day 7 since authorization signed Dec 13, 2026/);
  });
});

describe("entry checks", () => {
  it("accepts a plausible SSN and rejects unissued ranges", () => {
    assert.ok(isPlausibleSsn("123-45-6789"));
    assert.ok(!isPlausibleSsn("000-12-3456"));
    assert.ok(!isPlausibleSsn("666123456"));
    assert.ok(!isPlausibleSsn("912345678"));
    assert.ok(!isPlausibleSsn("123-00-6789"));
    assert.ok(!isPlausibleSsn("12345678"));
  });

  it("names what each party still owes before submitting", () => {
    assert.deepEqual(section1Missing({ rateOfPay: "16", workLocation: "Maple" }),
      ["schedule details", "employment type", "start date", "hiring manager"]);
    assert.deepEqual(section2Missing({ hiringManagerName: "Morgan" }),
      ["interview date", "where the applicant met the individuals supported", "when they met"]);
  });
});

describe("printable", () => {
  const html = coverSheetPrintHtml(completedDoc(), { agencyName: "Evergreen Supports" });

  it("prints on pure white", () => {
    assert.match(html, /html,body\{background:#fff\}/);
    assert.doesNotMatch(html, /#e8dcc8|--color-paper/i);
  });

  it("carries the paper's cover sheet and the full disclosure above the signature", () => {
    for (const text of ["Applicant Cover Sheet", "Hiring DPM/ House Manager Name:", "Rate of Pay: $", "16.50",
      "Location Specific Personnel (LSP)", "Class E Driver", "Background Check Disclosure and Authorization Form",
      "Last Updated: 05/03/22", "Date of Signature:", "12/13/2026"]) {
      assert.ok(html.includes(text), `missing ${text}`);
    }
    assert.ok(html.indexOf("The facts set forth") < html.indexOf("Applicant signature"));
    assert.match(html, /cs-choice cs-choice-on">&#9679; Part Time/);
  });

  it("prints protected values masked, never in full", () => {
    assert.ok(html.includes("•••-••-6789"));
    assert.doesNotMatch(html, /123-?45-?6789|1990-04-02|S2110123456/);
  });

  it("escapes stored text", () => {
    const hostile = coverSheetPrintHtml(completedDoc({ candidateName: "<script>x</script>",
      section3: { ...completedDoc().section3, firstName: "<b>", middleName: null, lastName: null } }), { agencyName: "A" });
    assert.doesNotMatch(hostile, /<script>x<\/script>|<b>/);
  });
});

describe("data-layer contract (pgTAP covers behavior in CI)", () => {
  it("keeps the tables unreachable except through the role-scoped RPCs", () => {
    assert.match(migration, /revoke all on private\.applicant_cover_sheets, private\.applicant_cover_sheet_events\s+from public, anon, authenticated;/);
    assert.match(migration, /grant execute on function public\.cover_sheet_manage\(uuid, text, uuid, jsonb\) to authenticated;/);
    assert.match(migration, /grant execute on function public\.cover_sheet_manager\(text, uuid, jsonb\) to authenticated;/);
    assert.match(migration, /grant execute on function public\.cover_sheet_public\(text, text, jsonb\) to anon, authenticated;/);
    assert.match(migration, /revoke all on function private\.staff_ssn_last4\(uuid, uuid\) from public, anon, authenticated;/);
  });

  it("refuses another party's section in each RPC", () => {
    assert.ok(migration.includes("'Only Section 1 can be changed here.'"));
    assert.ok(migration.includes("'Only Section 2 can be changed here.'"));
    assert.ok(migration.includes("'Only Section 3 can be completed from this link.'"));
  });

  it("encrypts protected values and notifies HR on completion", () => {
    assert.match(migration, /s\.ssn_ciphertext := extensions\.pgp_sym_encrypt\(ssn, secret, 'cipher-algo=aes256'\)/);
    assert.match(migration, /'hr', 'cover_sheet\.completed'/);
    assert.match(migration, /s\.fcsr_clock_started_on := s\.signed_on;/);
  });
});
