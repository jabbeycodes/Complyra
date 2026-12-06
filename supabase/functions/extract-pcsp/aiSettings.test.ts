import { test } from "node:test";
import assert from "node:assert/strict";
import { checkResultRow, chooseModel, FALLBACK_MODEL } from "./aiSettings.ts";

test("the agency's model wins, then the platform default, then the environment", () => {
  assert.equal(chooseModel("gemini-2.5-pro", "gemini-2.5-flash", "env-model"), "gemini-2.5-pro");
  assert.equal(chooseModel(null, "gemini-2.5-flash", "env-model"), "gemini-2.5-flash");
  assert.equal(chooseModel("  ", null, "env-model"), "env-model");
  assert.equal(chooseModel(undefined, undefined, undefined), FALLBACK_MODEL);
});

test("a connection check records the project, region and model, never a credential", () => {
  const at = new Date("2026-12-04T12:00:00Z");
  const ok = checkResultRow({ ok: true, model: "gemini-2.5-flash", projectId: "proj", location: "us-central1", at });
  assert.deepEqual(ok, {
    last_check_at: "2026-12-04T12:00:00.000Z",
    last_check_ok: true,
    last_check_model: "gemini-2.5-flash",
    last_check_error: null,
    vertex_project_id: "proj",
    vertex_location: "us-central1",
  });
  const failed = checkResultRow({ ok: false, model: "m", projectId: "proj", location: "eu", at, error: "x".repeat(600) });
  assert.equal(failed.last_check_ok, false);
  assert.equal(failed.last_check_error?.length, 500);
  assert.deepEqual(Object.keys(failed).sort(), Object.keys(ok).sort());
});
