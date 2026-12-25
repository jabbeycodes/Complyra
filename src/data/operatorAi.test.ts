import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "./seed";
import { DEMO_PASSWORD } from "./types";
import {
  AI_LIMITS,
  DEFAULT_DRAFTING_MODEL,
  DEFAULT_MONTHLY_AI_CAP_CENTS,
  capCentsFromDollars,
  mapOperatorAiSetup,
  validateAiModel,
} from "./operatorAi";
import { MAX_EXTRACT_CHARS, MAX_UPLOAD_BYTES } from "../features/documents/extractText";

async function operator() {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(store);
  await api.signIn({ agencyCode: "COMPLYRER-MO", username: "platform.owner", password: DEMO_PASSWORD });
  const agencyId = store.db.agencies.find((a) => a.agencyCode === DEMO_AGENCY_CODE)!.id;
  return { store, api, agencyId };
}

test("model names: blank means the default; odd characters and long names are refused", () => {
  assert.equal(validateAiModel("  "), null);
  assert.equal(validateAiModel(" gemini-2.5-pro "), "gemini-2.5-pro");
  assert.throws(() => validateAiModel("bad model; drop"), /model name/);
  assert.throws(() => validateAiModel("x".repeat(121)), /model name/);
});

test("the limits shown to the operator are the ones the app enforces", () => {
  assert.equal(AI_LIMITS.maxUploadBytes, MAX_UPLOAD_BYTES);
  assert.equal(AI_LIMITS.maxCharacters, MAX_EXTRACT_CHARS);
  assert.equal(MAX_EXTRACT_CHARS, 120_000, "the browser sends no more than the AI reads");
});

test("the hosted setup maps every agency, falling back to the platform model", () => {
  const setup = mapOperatorAiSetup({
    platform: { default_model: "gemini-2.5-flash", last_check_at: null, last_check_ok: null,
      last_check_model: null, last_check_error: null, vertex_project_id: null, vertex_location: null },
    agencies: [{ agency_id: "a", name: "A", agency_code: "A-MO", enabled: true, model: null,
      effective_model: "gemini-2.5-flash", authorization_confirmed_at: "2026-12-04T00:00:00Z",
      authorization_confirmed_by_name: "Op", updated_at: null, updated_by_name: null }],
  });
  assert.equal(setup.platform.defaultModel, "gemini-2.5-flash");
  assert.deepEqual(setup.agencies[0], {
    agencyId: "a", name: "A", agencyCode: "A-MO", enabled: true, model: null,
    effectiveModel: "gemini-2.5-flash", authorizationConfirmedAt: "2026-12-04T00:00:00Z",
    authorizationConfirmedByName: "Op", updatedAt: null, updatedByName: null,
    // A database without the AI Phase 2 migration reads as drafting off.
    noteDraftingEnabled: false, monthlyAiCapCents: DEFAULT_MONTHLY_AI_CAP_CENTS,
    monthSpendMicroUsd: 0, monthDrafts: 0, monthDraftsSigned: 0,
  });
  assert.equal(setup.platform.draftingModel, DEFAULT_DRAFTING_MODEL);
});

test("AI Phase 2: the hosted setup maps shift-note drafting, cap and this month's spend", () => {
  const setup = mapOperatorAiSetup({
    platform: { default_model: "gemini-2.5-flash", drafting_model: "gemini-2.5-flash-lite" },
    agencies: [{ agency_id: "a", name: "A", agency_code: "A-MO", enabled: true, model: null,
      effective_model: "gemini-2.5-flash", note_drafting_enabled: true, monthly_ai_cap_cents: 1000,
      month_spend_microusd: 1_100_000, month_drafts: 3, month_drafts_signed: 2 }],
  });
  assert.equal(setup.platform.draftingModel, "gemini-2.5-flash-lite");
  const row = setup.agencies[0];
  assert.equal(row.noteDraftingEnabled, true);
  assert.equal(row.monthlyAiCapCents, 1000);
  assert.equal(row.monthSpendMicroUsd, 1_100_000);
  assert.equal(row.monthDrafts, 3);
  assert.equal(row.monthDraftsSigned, 2);
});

test("AI Phase 2: the monthly cap is typed in dollars and kept in range", () => {
  assert.equal(capCentsFromDollars("25"), 2500);
  assert.equal(capCentsFromDollars(" $12.50 "), 1250);
  assert.equal(capCentsFromDollars("0"), 0);
  assert.throws(() => capCentsFromDollars("-1"), /between \$0 and \$10,000/);
  assert.throws(() => capCentsFromDollars("10001"), /between/);
  assert.throws(() => capCentsFromDollars("lots"), /between/);
});

test("the operator turns AI on for another agency only after confirming the agreements", async () => {
  const { api, agencyId, store } = await operator();
  const before = await api.operatorAiSetup();
  assert.equal(before.agencies.find((a) => a.agencyId === agencyId)?.enabled, false);
  await assert.rejects(
    api.operatorSetAgencyAi({ agencyId, enabled: true, model: null, authorizationConfirmed: false }),
    /Confirm the Google Cloud BAA/,
  );
  await api.operatorSetAgencyAi({ agencyId, enabled: true, model: null, authorizationConfirmed: true });
  const on = (await api.operatorAiSetup()).agencies.find((a) => a.agencyId === agencyId)!;
  assert.equal(on.enabled, true);
  assert.equal(on.effectiveModel, before.platform.defaultModel);
  assert.ok(on.authorizationConfirmedAt);

  // The agency itself now sees AI as available on its intake form.
  await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username: DEMO_ADMIN_USERNAME, password: DEMO_PASSWORD });
  assert.equal((await api.getAgencyAiSettings()).aiProcessingEnabled, true);
  assert.ok(store.db.aiSettingsChanges?.some((c) => c.agencyId === agencyId));
});

test("the default model applies to agencies without their own", async () => {
  const { api, agencyId } = await operator();
  await api.operatorSetPlatformAi("gemini-2.5-pro");
  await api.operatorSetAgencyAi({ agencyId, enabled: false, model: "  ", authorizationConfirmed: false });
  const row = (await api.operatorAiSetup()).agencies.find((a) => a.agencyId === agencyId)!;
  assert.equal(row.model, null);
  assert.equal(row.effectiveModel, "gemini-2.5-pro");
});

test("the local demo never pretends to reach Google", async () => {
  const { api } = await operator();
  const result = await api.operatorCheckAiConnection();
  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /demo/i);
  assert.equal((await api.operatorAiSetup()).platform.lastCheckOk, null);
});

test("nobody but the operator can read or change the AI setup", async () => {
  const { api, agencyId } = await operator();
  await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username: DEMO_ADMIN_USERNAME, password: DEMO_PASSWORD });
  await assert.rejects(api.operatorAiSetup(), /operator/i);
  await assert.rejects(api.operatorSetPlatformAi("gemini-2.5-pro"), /operator/i);
  await assert.rejects(
    api.operatorSetAgencyAi({ agencyId, enabled: true, model: null, authorizationConfirmed: true }),
    /operator/i,
  );
  await assert.rejects(api.operatorCheckAiConnection(), /operator/i);
});
