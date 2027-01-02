/**
 * T451 (+ T449) — the cover-sheet reveal's authority is the
 * hr.reveal_cover_sheet_values PERMISSION, never the HR role. A house manager
 * granted the permission sees the masked values in their own view with the
 * eye control and reveals through the same RPC as HR; ungranted and revoked
 * seats see no control and are refused by the data layer (pgTAP:
 * supabase/tests/cover_sheet_granted_reveal.sql). Print stays masked. The
 * Activity entry names actor, sheet and field, never the value.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import CoverSheetDocumentView from "./CoverSheetDocument";
import { coverSheetPrintHtml, type CoverSheetDocument } from "./coverSheet";
import { hrCoverSheets, managerCoverSheets } from "./coverSheetApi";
import { completedDoc } from "./coverSheet.fixtures";
import { canRevealCoverSheetValues, defaultPermissions } from "../../data/permissions";
import { grantOverlay } from "../../data/ispConfiguration";

const KEY = "hr.reveal_cover_sheet_values" as const;
// The repo's existing synthetic cover-sheet fixture values.
const FULL_SSN = "123456789";
const FULL_VALUES = /123-?45-?6789|1990-04-02|04\/02\/1990|S2110123456/;
const eye = /class="cover-reveal-toggle"/g;
const reveal = async () => FULL_SSN;

const migration = readFileSync(
  new URL("../../../supabase/migrations/20261217120000_cover_sheet_granted_reveal.sql", import.meta.url), "utf8");
const panel = readFileSync(new URL("./CoverSheetsPanel.tsx", import.meta.url), "utf8");
const pgtap = readFileSync(new URL("../../../supabase/tests/cover_sheet_granted_reveal.sql", import.meta.url), "utf8");

/** The hiring-manager payload as public.cover_sheet_manager now sends it. */
function managerDoc(granted: boolean): CoverSheetDocument {
  const doc = completedDoc();
  const { lastName, firstName, middleName, otherNames, signed, signedOn, locked } = doc.section3;
  const base = { lastName, firstName, middleName, otherNames, signed, signedOn, locked };
  return {
    ...doc,
    employeeId: null,
    link: null,
    events: null,
    section3: granted
      ? { ...base, protected: false, dlState: "MO", ssnMasked: "•••-••-6789", dobMasked: "••/••/••••", dlNumberMasked: "••••3456" }
      : { ...base, protected: true },
  } as CoverSheetDocument;
}

function session(role: string, extra: Record<string, boolean> = {}) {
  return { role, permissions: { ...defaultPermissions(role), ...extra } };
}

describe("who holds the reveal (session side)", () => {
  it("a house manager holds it only while granted", () => {
    const grant = { id: "g", agencyId: "a", staffId: "hm-1", permissionKey: KEY, grantedBy: "admin",
      grantedAt: "2026-12-17T00:00:00Z", revokedAt: null, revokedBy: null };
    assert.equal(canRevealCoverSheetValues(session("house_manager")), false, "not by role default");
    assert.equal(canRevealCoverSheetValues(session("house_manager", grantOverlay([grant], "a", "hm-1"))), true,
      "granted");
    assert.equal(canRevealCoverSheetValues(session("house_manager",
      grantOverlay([{ ...grant, revokedAt: "2026-12-17T01:00:00Z" }], "a", "hm-1"))), false, "revoked");
  });

  it("ungranted Admin / HM / PM / DSP seats do not hold it; HR does by default", () => {
    for (const role of ["administrator", "house_manager", "program_manager", "dsp"]) {
      assert.equal(canRevealCoverSheetValues(session(role)), false, role);
    }
    assert.equal(canRevealCoverSheetValues(session("hr")), true);
  });
});

describe("the hiring manager's view", () => {
  it("granted: masked values with the eye control on each, still masked until asked", () => {
    const html = renderToStaticMarkup(<CoverSheetDocumentView doc={managerDoc(true)} audience="manager" onReveal={reveal} />);
    assert.equal(html.match(eye)?.length, 3, "SSN, date of birth, license");
    assert.ok(html.includes("•••-••-6789") && html.includes("••••3456") && html.includes("••/••/••••"));
    assert.ok(!html.includes("Protected — HR only"));
    assert.doesNotMatch(html, FULL_VALUES);
    assert.ok(!html.includes("1 Elm St"), "the address stays out of the manager view");
  });

  it("ungranted: the data layer sends nothing to mask, so no control even if a callback is passed", () => {
    const html = renderToStaticMarkup(<CoverSheetDocumentView doc={managerDoc(false)} audience="manager" onReveal={reveal} />);
    assert.equal(html.match(eye), null);
    assert.equal(html.match(/Protected — HR only/g)?.length, 3);
  });

  it("payload says granted but the session does not (no callback): masked, no control", () => {
    const html = renderToStaticMarkup(<CoverSheetDocumentView doc={managerDoc(true)} audience="manager" />);
    assert.equal(html.match(eye), null);
    assert.ok(html.includes("•••-••-6789"));
  });

  it("the candidate never gets the control", () => {
    const html = renderToStaticMarkup(<CoverSheetDocumentView doc={managerDoc(true)} audience="candidate" onReveal={reveal} />);
    assert.equal(html.match(eye), null);
  });

  it("HR's default view is unchanged", () => {
    const html = renderToStaticMarkup(<CoverSheetDocumentView doc={completedDoc()} audience="hr" onReveal={reveal} />);
    assert.equal(html.match(eye)?.length, 3);
  });
});

describe("one reveal call for every holder", () => {
  it("the granted manager reveals through the same permission-checked RPC as HR", async () => {
    const calls: { fn: string; args: unknown }[] = [];
    const client = {
      rpc: async (fn: string, args: unknown) => {
        calls.push({ fn, args });
        return { data: { field: "ssn", value: FULL_SSN }, error: null };
      },
    } as unknown as SupabaseClient;
    assert.equal(await managerCoverSheets(client, "agency-1").reveal("sheet-1", "ssn"), FULL_SSN);
    assert.equal(await hrCoverSheets(client, "agency-1").reveal("sheet-1", "ssn"), FULL_SSN);
    const expected = { fn: "cover_sheet_reveal", args: { p_agency: "agency-1", p_id: "sheet-1", p_field: "ssn" } };
    assert.deepEqual(calls, [expected, expected]);
  });

  it("a revoked manager's call surfaces the data layer's refusal and carries no value", async () => {
    const client = {
      rpc: async () => ({ data: null, error: { message: "You do not have permission to reveal protected values." } }),
    } as unknown as SupabaseClient;
    await assert.rejects(managerCoverSheets(client, "agency-1").reveal("sheet-1", "ssn"),
      /You do not have permission to reveal protected values\./);
  });

  it("the panel gates the control on the permission, not the HR seat", () => {
    assert.match(panel, /const mayReveal = canRevealCoverSheetValues\(session\);/);
    assert.match(panel, /onReveal=\{mayReveal && \(hr \?\? manager\)/);
    assert.doesNotMatch(panel, /isHr && hr && canRevealCoverSheetValues/, "the T451 role gate is gone");
  });
});

describe("print stays masked for a granted manager", () => {
  it("the printable renders the masked values only", () => {
    const html = coverSheetPrintHtml(managerDoc(true), { agencyName: "Evergreen Supports" });
    assert.ok(html.includes("•••-••-6789") && html.includes("••••3456"));
    assert.doesNotMatch(html, FULL_VALUES);
  });
});

describe("data-layer contract (pgTAP covers behavior in CI)", () => {
  it("sends masked values to the manager view only for a current permission holder", () => {
    assert.match(migration, /v jsonb := private\.cover_sheet_view\(s, 'manager'\);\s+begin\s+if private\.can_reveal_cover_sheet_values\(s\.agency_id\) then/);
    assert.equal(migration.match(/return private\.cover_sheet_manager_view\(s\);/g)?.length, 2, "detail and section-2 saves");
    assert.doesNotMatch(migration, /cover_sheet_view\(s, 'hr'\)/, "never the HR payload");
    assert.match(migration, /revoke all on function private\.cover_sheet_manager_view\(private\.applicant_cover_sheets\) from public, anon, authenticated;/);
  });

  it("keeps the reveal's permission check and single decrypt", () => {
    assert.match(migration, /if p_agency is null or not private\.can_reveal_cover_sheet_values\(p_agency\) then\s+raise exception 'You do not have permission to reveal protected values\.' using errcode = '42501';/);
    assert.equal(migration.match(/pgp_sym_decrypt/g)?.length, 1);
    assert.doesNotMatch(migration, /role_key|'hr' then|= 'hr'/, "no role check anywhere");
  });

  it("T449: the Activity entry names actor, sheet and field — never the value", () => {
    assert.match(migration, /format\('%s revealed the full %s on the applicant cover sheet for %s \(Section 3\)\.'/);
    assert.match(migration, /'sheetId', s\.id/);
    assert.match(migration, /'actorName', actor_name/);
    assert.match(migration, /'candidateName', candidate_name/);
    const logged = migration.slice(migration.indexOf("-- The record of the reveal"), migration.indexOf("return jsonb_build_object('field', p_field, 'value', plain)"));
    assert.doesNotMatch(logged, /\bplain\b|\bsecret\b|\bcipher\b/, "the log statements never touch the value");
  });

  it("pgTAP proves grant → reveal, revoke → refused, and ungranted seats refused", () => {
    assert.match(pgtap, /Granted house manager reveals the full SSN/);
    assert.match(pgtap, /Revoked house manager is refused at the data layer/);
    assert.match(pgtap, /Ungranted administrator is refused/);
    assert.match(pgtap, /Ungranted DSP is refused/);
    assert.match(pgtap, /Ungranted house manager is refused at the data layer/);
    assert.match(pgtap, /HR \(role default\) still reveals/);
  });
});
