/**
 * T425 / D58 — HR full-value reveal for the cover sheet's protected values.
 * The data layer (public.cover_sheet_reveal, pgTAP: cover_sheet_reveal.sql)
 * is the enforcement; these tests pin the client half: the eye control
 * renders only for a permission holder, a revealed value never prints, and
 * the reveal call is one permission-checked RPC whose value goes nowhere but
 * back to the caller.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import CoverSheetDocumentView, { ProtectedValueView } from "./CoverSheetDocument";
import { coverSheetPrintHtml, formatRevealedValue } from "./coverSheet";
import { hrCoverSheets } from "./coverSheetApi";
import { completedDoc } from "./coverSheet.fixtures";
import {
  PERMISSION_KEYS, PERMISSION_LABELS, ROLE_TEMPLATES, canRevealCoverSheetValues, defaultPermissions,
} from "../../data/permissions";
import { PERMISSION_GROUPS } from "../roles/permissionGroups";
import {
  PCSP_PIPELINE_KEYS, PIPELINE_GRANTABLE_KEYS, PIPELINE_GRANT_LABELS, PROTECTED_VALUE_GRANT_KEYS, grantOverlay,
} from "../../data/ispConfiguration";

const KEY = "hr.reveal_cover_sheet_values" as const;
// The repo's existing synthetic cover-sheet fixture values (applicant_cover_sheet.sql).
const FULL_SSN = "123456789";
const FULL_DOB = "1990-04-02";
const FULL_DL = "S2110123456";

const css = readFileSync(new URL("./coverSheet.css", import.meta.url), "utf8");
const migration = readFileSync(
  new URL("../../../supabase/migrations/20261216120000_cover_sheet_reveal.sql", import.meta.url), "utf8");
const seed = readFileSync(
  new URL("../../../supabase/migrations/20261216120100_cover_sheet_reveal_permission_seed.sql", import.meta.url), "utf8");

const reveal = async () => FULL_SSN;
const eye = /class="cover-reveal-toggle"/g;

describe("the reveal permission", () => {
  it("is a named, labelled permission in the People and access group", () => {
    assert.ok(PERMISSION_KEYS.includes(KEY));
    assert.match(PERMISSION_LABELS[KEY], /Reveal/);
    assert.ok(PERMISSION_GROUPS.some((g) => g.keys.includes(KEY)), "editable on the Roles page");
  });

  it("is held by the HR seat by default and by no other role template", () => {
    const holders = ROLE_TEMPLATES.filter((t) => t.permissions[KEY]).map((t) => t.key);
    assert.deepEqual(holders, ["hr"]);
    assert.equal(defaultPermissions("hr")[KEY], true);
    assert.equal(defaultPermissions("administrator")[KEY], false);
  });

  it("is grantable to and revocable from any one person through the logged grant path", () => {
    assert.ok((PIPELINE_GRANTABLE_KEYS as readonly string[]).includes(KEY));
    assert.deepEqual([...PROTECTED_VALUE_GRANT_KEYS], [KEY]);
    assert.ok(!(PCSP_PIPELINE_KEYS as readonly string[]).includes(KEY), "shown in its own Manage access section");
    assert.ok(PIPELINE_GRANT_LABELS[KEY].title);
    const grant = { id: "g", agencyId: "a", staffId: "dsp-1", permissionKey: KEY, grantedBy: "admin", grantedAt: "2026-12-16T00:00:00Z", revokedAt: null, revokedBy: null };
    assert.deepEqual(grantOverlay([grant], "a", "dsp-1"), { [KEY]: true }, "an active grant joins the session");
    assert.deepEqual(grantOverlay([{ ...grant, revokedAt: "2026-12-16T01:00:00Z" }], "a", "dsp-1"), {}, "a revoked grant does not");
  });

  it("reads from the session (role default or per-person grant), not the role name", () => {
    assert.equal(canRevealCoverSheetValues({ role: "hr", permissions: { ...defaultPermissions("hr") } }), true);
    assert.equal(canRevealCoverSheetValues({ role: "hr", permissions: { ...defaultPermissions("hr"), [KEY]: false } }), false,
      "an agency that switched it off for HR is obeyed");
    assert.equal(canRevealCoverSheetValues({ role: "dsp", permissions: { ...defaultPermissions("dsp"), [KEY]: true } }), true,
      "a granted DSP holds it");
  });

  it("seeds through the generated permission seed refresh (HR true, everyone else false)", () => {
    for (const role of ["administrator", "house_manager", "program_manager", "dsp", "nurse", "auditor"]) {
      assert.match(seed, new RegExp(`\\('${role}', [^\\n]*"${KEY.replaceAll(".", "\\.")}":false`));
    }
    assert.match(seed, new RegExp(`\\('hr', [^\\n]*"${KEY.replaceAll(".", "\\.")}":true`));
  });
});

describe("eye control", () => {
  it("renders on each protected value for a permission holder", () => {
    const html = renderToStaticMarkup(<CoverSheetDocumentView doc={completedDoc()} audience="hr" onReveal={reveal} />);
    assert.equal(html.match(eye)?.length, 3, "SSN, date of birth, license");
    assert.ok(html.includes('aria-label="Show the full Social Security number (logged)"'));
    assert.ok(html.includes("•••-••-6789") && html.includes("••••3456"), "still masked until asked");
    assert.doesNotMatch(html, /123-?45-?6789|04\/02\/1990|S2110123456/);
  });

  it("does not render for HR without the permission", () => {
    const html = renderToStaticMarkup(<CoverSheetDocumentView doc={completedDoc()} audience="hr" />);
    assert.equal(html.match(eye), null);
    assert.ok(html.includes("•••-••-6789"));
  });

  it("never renders for the hiring manager or the candidate, even if a callback is passed", () => {
    for (const audience of ["manager", "candidate"] as const) {
      const html = renderToStaticMarkup(<CoverSheetDocumentView doc={completedDoc()} audience={audience} onReveal={reveal} />);
      assert.equal(html.match(eye), null, audience);
    }
  });

  it("shows the full value on screen and keeps the masked value for print", () => {
    const html = renderToStaticMarkup(
      <ProtectedValueView field="ssn" masked="•••-••-6789" revealed={FULL_SSN} canReveal />);
    assert.match(html, /<span class="cover-reveal-screen"[^>]*>123-45-6789<\/span>/);
    assert.match(html, /<span class="cover-reveal-print" aria-hidden="true">•••-••-6789<\/span>/);
    assert.match(html, /aria-pressed="true"/);
    assert.ok(html.includes("Hide the full Social Security number"));
  });

  it("formats each revealed field", () => {
    assert.equal(formatRevealedValue("ssn", FULL_SSN), "123-45-6789");
    assert.equal(formatRevealedValue("dob", FULL_DOB), "04/02/1990");
    assert.equal(formatRevealedValue("dl_number", FULL_DL), FULL_DL);
    const dl = renderToStaticMarkup(
      <ProtectedValueView field="dl_number" masked="••••3456" prefix="MO" revealed={FULL_DL} canReveal />);
    assert.ok(dl.includes(`>MO ${FULL_DL}<`) && dl.includes(">MO ••••3456<"));
  });
});

describe("print path stays masked, even for a permission holder", () => {
  it("swaps a revealed value back to masked in the print stylesheet", () => {
    const print = css.slice(css.indexOf("@media print"));
    assert.match(print, /\.cover-reveal-screen,[\s\S]*display: none !important/);
    assert.match(print, /\.cover-reveal-print \{ display: inline !important; \}/);
    assert.match(css, /\.cover-reveal-print \{ display: none; \}/, "masked twin is hidden on screen");
  });

  it("builds the printout from the masked document only", () => {
    assert.equal(coverSheetPrintHtml.length, 2, "the printable takes the document and the brand — no revealed values");
    const html = coverSheetPrintHtml(completedDoc(), { agencyName: "Evergreen Supports" });
    assert.ok(html.includes("•••-••-6789") && html.includes("••••3456") && html.includes("••/••/••••"));
    assert.doesNotMatch(html, /123-?45-?6789|1990-04-02|04\/02\/1990|S2110123456|cover-reveal/);
    const source = readFileSync(new URL("./coverSheet.ts", import.meta.url), "utf8");
    assert.doesNotMatch(source, /\.rpc\(|coverSheetApi/, "the print module makes no data calls (it cannot reach the reveal RPC)");
  });
});

describe("reveal call", () => {
  it("is one permission-checked RPC per field, returning only that value to the caller", async () => {
    const calls: { fn: string; args: unknown }[] = [];
    const client = {
      rpc: async (fn: string, args: unknown) => {
        calls.push({ fn, args });
        return { data: { field: "ssn", value: FULL_SSN }, error: null };
      },
    } as unknown as SupabaseClient;
    assert.equal(await hrCoverSheets(client, "agency-1").reveal("sheet-1", "ssn"), FULL_SSN);
    assert.deepEqual(calls, [{ fn: "cover_sheet_reveal", args: { p_agency: "agency-1", p_id: "sheet-1", p_field: "ssn" } }]);
  });

  it("surfaces the data layer's refusal and carries no value", async () => {
    const client = {
      rpc: async () => ({ data: null, error: { message: "You do not have permission to reveal protected values." } }),
    } as unknown as SupabaseClient;
    await assert.rejects(hrCoverSheets(client, "agency-1").reveal("sheet-1", "ssn"),
      /You do not have permission to reveal protected values\./);
  });
});

describe("data-layer contract (pgTAP covers behavior in CI)", () => {
  it("decrypts only inside the permission-checked RPC", () => {
    assert.match(migration, /if p_agency is null or not private\.can_reveal_cover_sheet_values\(p_agency\) then\s+raise exception 'You do not have permission to reveal protected values\.' using errcode = '42501';/);
    assert.equal(migration.match(/pgp_sym_decrypt/g)?.length, 1);
    assert.match(migration, /revoke all on function public\.cover_sheet_reveal\(uuid, uuid, text\) from public, anon;/);
    assert.match(migration, /grant execute on function public\.cover_sheet_reveal\(uuid, uuid, text\) to authenticated;/);
    assert.match(migration, /revoke all on function private\.can_reveal_cover_sheet_values\(uuid\) from public, anon, authenticated;/);
  });

  it("logs every reveal with the field, never the value", () => {
    assert.match(migration, /'cover_sheet\.value_revealed'/);
    assert.match(migration, /'value_revealed', 3, auth\.uid\(\)/);
    const logged = migration.slice(migration.indexOf("-- The record of the reveal"), migration.indexOf("return jsonb_build_object('field', p_field, 'value', plain)"));
    assert.doesNotMatch(logged, /\bplain\b|\bsecret\b|\bcipher\b/, "the log statements never touch the value");
    assert.doesNotMatch(migration, /raise (exception|notice|log|warning)[^;]*\bplain\b/i);
  });

  it("honours a per-person grant and keeps grant rows writable only through the logged RPC", () => {
    assert.match(migration, /g\.permission_key = 'hr\.reveal_cover_sheet_values'\s+and g\.revoked_at is null/);
    assert.match(migration, /'documents\.upload', 'documents\.review', 'isp\.configure',\s+'hr\.reveal_cover_sheet_values'\]\) then\s+raise exception 'That permission cannot be granted here\.'/);
    assert.match(migration, /as restrictive for insert to authenticated\s+with check \(permission_key <> 'hr\.reveal_cover_sheet_values'\)/);
  });
});
