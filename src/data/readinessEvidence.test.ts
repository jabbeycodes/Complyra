/** Staff evidence behind the DMH readiness checks: a gap in records is never a pass. */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_READINESS_SETTINGS,
  evaluateStaffCheck,
  failedReadinessSources,
  type ReadinessSettings,
  type ReadinessSources,
} from "./readinessEvidence";

const TODAY = "2026-09-14";
const CPR = "first-aid-cpr-biennial";
const ABUSE = "abuse-neglect-training-annual";
const AIDE = "med-aide-16-hour-course";

function sources(overrides: Partial<ReadinessSources> = {}): ReadinessSources {
  return {
    staff: [
      { userId: "u1", name: "Ava", roleKey: "dsp" },
      { userId: "u2", name: "Ben", roleKey: "dsp" },
    ],
    requirements: [
      { id: "r1", label: "CPR", kind: "certificate", key: "cpr", recordKeys: ["CPR", "CPR & First Aid"], dmhRequirementId: CPR, dueEveryDays: 730, requiredRoleKeys: [] },
    ],
    certificates: { state: "ok", records: [] },
    trainings: { state: "ok", records: [] },
    eventReports: { state: "ok", count: 0 },
    ...overrides,
  };
}
const cert = (userId: string, recordedOn: string, expiresOn: string | null, recordKey = "CPR") => ({ userId, recordKey, recordedOn, expiresOn });
const withCerts = (...records: ReturnType<typeof cert>[]) => sources({ certificates: { state: "ok", records } });
const run = (s: ReadinessSources, id = CPR, settings: Partial<ReadinessSettings> = {}) =>
  evaluateStaffCheck(id, s, { ...DEFAULT_READINESS_SETTINGS, ...settings }, TODAY);

test("everyone current is met", () => {
  const r = run(withCerts(cert("u1", "2026-01-01", "2027-12-01"), cert("u2", "2026-02-01", "2027-12-01")));
  assert.equal(r.status, "met");
  assert.match(r.detail, /2 of 2/);
});

test("a missing record is not evaluated and says how many are on file", () => {
  const r = run(withCerts(cert("u1", "2026-01-01", "2027-12-01")));
  assert.equal(r.status, "unknown");
  assert.match(r.detail, /1 of 2 on file/);
});

test("no records at all is not evaluated", () => assert.equal(run(sources()).status, "unknown"));

test("an agency can choose to treat missing staff records as unmet", () => {
  const r = run(withCerts(cert("u1", "2026-01-01", "2027-12-01")), CPR, { missingStaffRecords: "unmet" });
  assert.equal(r.status, "unmet");
  assert.match(r.detail, /Ben/);
});

test("a proven lapse is unmet even when another record is missing", () => {
  const r = run(withCerts(cert("u1", "2022-01-01", "2024-01-01")));
  assert.equal(r.status, "unmet");
  assert.match(r.detail, /Ava/);
});

test("a newer record supersedes a lapsed one", () => {
  const r = run(withCerts(cert("u1", "2022-01-01", "2024-01-01"), cert("u1", "2026-01-01", "2027-12-01"), cert("u2", "2026-01-01", "2027-12-01")));
  assert.equal(r.status, "met");
});

test("a renewal inside the agency window is at risk, and the window is configurable", () => {
  const s = withCerts(cert("u1", "2025-01-01", "2026-10-20"), cert("u2", "2026-01-01", "2027-12-01"));
  assert.equal(run(s).status, "met");
  assert.equal(run(s, CPR, { atRiskDays: 60 }).status, "at-risk");
});

test("a renewal due shows before a missing record", () =>
  assert.equal(run(withCerts(cert("u1", "2025-01-01", "2026-10-01"))).status, "at-risk"));

test("expiring today is still current, yesterday is lapsed", () => {
  const ben = cert("u2", "2026-01-01", "2027-12-01");
  assert.equal(run(withCerts(cert("u1", "2025-01-01", TODAY), ben)).status, "at-risk");
  assert.equal(run(withCerts(cert("u1", "2025-01-01", "2026-09-13"), ben)).status, "unmet");
});

test("the agency interval wins when it is earlier than the printed expiry", () =>
  assert.equal(run(withCerts(cert("u1", "2023-01-01", "2030-01-01"), cert("u2", "2026-01-01", "2027-12-01"))).status, "unmet"));

test("a future-dated record or one with no expiry is not evidence", () => {
  const s = withCerts(cert("u1", "2026-12-01", "2028-01-01"), cert("u2", "2026-01-01", "2027-12-01"));
  assert.equal(run(s).status, "unknown");
  const open = withCerts(cert("u1", "2026-01-01", null), cert("u2", "2026-01-01", "2027-12-01"));
  open.requirements[0].dueEveryDays = null;
  assert.equal(run(open).status, "unknown");
});

test("record names match exactly, ignoring case, never by fragment", () => {
  const ben = cert("u2", "2026-01-01", "2027-12-01");
  assert.equal(run(withCerts(cert("u1", "2026-01-01", "2027-12-01", " cpr "), ben)).status, "met");
  assert.equal(run(withCerts(cert("u1", "2026-01-01", "2027-12-01", "CPR refresher notes"), ben)).status, "unknown");
});

test("denied and failed reads are not evaluated and say why", () => {
  const good = [cert("u1", "2026-01-01", "2027-12-01"), cert("u2", "2026-01-01", "2027-12-01")];
  const denied = run(sources({ certificates: { state: "not_permitted", records: good } }));
  assert.equal(denied.status, "unknown");
  assert.match(denied.detail, /permission/i);
  const failed = run(failedReadinessSources());
  assert.equal(failed.status, "unknown");
  assert.match(failed.detail, /could not be loaded/i);
});

test("denied stays not evaluated even when missing records count as unmet", () =>
  assert.equal(run(sources({ certificates: { state: "not_permitted", records: [] } }), CPR, { missingStaffRecords: "unmet" }).status, "unknown"));

test("an unmapped check is not evaluated", () => {
  const r = run(sources({ requirements: [] }));
  assert.equal(r.status, "unknown");
  assert.match(r.detail, /mapped/);
});

test("a mapping of the wrong kind does not count: an acknowledgment is not training", () => {
  const s = sources({
    requirements: [{ id: "r2", label: "Policy", kind: "acknowledgment", key: "policy", recordKeys: [], dmhRequirementId: ABUSE, dueEveryDays: 365, requiredRoleKeys: [] }],
    trainings: { state: "ok", records: [cert("u1", "2026-08-01", null, "policy"), cert("u2", "2026-08-01", null, "policy")] },
  });
  assert.equal(run(s, ABUSE).status, "unknown");
});

test("training expires by its interval; empty accepted names fall back to the key", () => {
  const s = sources({
    requirements: [{ id: "r2", label: "Abuse", kind: "training", key: "chk-5-13", recordKeys: [], dmhRequirementId: ABUSE, dueEveryDays: 365, requiredRoleKeys: [] }],
    trainings: { state: "ok", records: [cert("u1", "2026-08-01", null, "chk-5-13"), cert("u2", "2025-08-01", null, "chk-5-13")] },
  });
  assert.equal(run(s, ABUSE).status, "unmet");
});

test("only staff in the required roles count; none in scope is not evaluated", () => {
  const s = withCerts(cert("u1", "2026-01-01", "2027-12-01"));
  s.staff[1].roleKey = "hr";
  s.requirements[0].requiredRoleKeys = ["dsp"];
  assert.equal(run(s).status, "met");
  s.requirements[0].requiredRoleKeys = ["nurse"];
  assert.equal(run(s).status, "unknown");
});

test("every mapped requirement must be satisfied", () => {
  const s = withCerts(cert("u1", "2026-01-01", "2027-12-01"), cert("u2", "2026-01-01", "2027-12-01"));
  s.requirements.push({ ...s.requirements[0], id: "r9", label: "First Aid", recordKeys: ["First Aid"] });
  assert.equal(run(s).status, "unknown");
});

test("a medication aide certificate can prove a lapse but never met", () => {
  const s = withCerts(cert("u1", "2026-01-01", "2027-12-01"), cert("u2", "2026-01-01", "2027-12-01"));
  s.requirements[0].dmhRequirementId = AIDE;
  assert.equal(run(s, AIDE).status, "unknown");
  assert.equal(run(s, AIDE, { missingStaffRecords: "unmet" }).status, "unknown");
  s.certificates.records[0].expiresOn = "2026-01-31";
  assert.equal(run(s, AIDE).status, "unmet");
});
