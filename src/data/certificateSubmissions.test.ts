/**
 * Staff-sent certificates: the shared rules, and the whole path on the real
 * LocalApi over one shared store. The database half is pinned by
 * supabase/tests/staff_certificate_submissions.sql. All names are made up.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { linesPdf } from "../testSupport/pdfFixtures";
import { readCertificateFile } from "../features/certificates/readCertificateFile";
import {
  ALREADY_ON_RECORD,
  ALREADY_SENT,
  OWN_CERTIFICATE,
  addDaysToDay,
  certificateNameDiffers,
  certificateRecordName,
  certificateToRenew,
  certificateTypeOptions,
  optionForReadinessItem,
  readCertificateDate,
  readCertificateText,
  renewalRuleText,
  ruleExpiry,
  suggestOption,
  validateDecision,
  validateSubmission,
  type DecideCertificateInput,
  type SubmitCertificateInput,
} from "./certificateSubmissions";
import type { HrReadinessRequirement } from "./hr";
import { HostedApi } from "./hostedApi";
import { LocalApi, MemoryStore } from "./localApi";
import { centralTodayIso } from "./menuRecords";
import { createEvergreenSeed, DEMO_AGENCY_CODE, DEMO_DSP_USERNAME } from "./seed";
import { loadStaffReadiness, readinessSharedReads, type ReadinessStore } from "./staffReadiness";
import { DEMO_PASSWORD, type SessionUser, type StaffCertificate } from "./types";

const TODAY = centralTodayIso();
const ago = (days: number) => addDaysToDay(TODAY, -days);
const ahead = (days: number) => addDaysToDay(TODAY, days);
const COURSE = "MO Abuse and Neglect--Identification, Reporting, Prevention";

function requirement(over: Partial<HrReadinessRequirement>): HrReadinessRequirement {
  return {
    id: "req-abuse", agencyId: "", key: "abuse", label: "Abuse, neglect & exploitation training", kind: "training",
    dueEveryDays: 365, requiredRoleKeys: [], active: true, ...over,
  };
}
const ABUSE = requirement({});
const CPR = requirement({ id: "req-cpr", key: "cpr", label: "CPR & First Aid certification", kind: "certificate", dueEveryDays: 730 });

/* ------------------------------ reading a file ---------------------------- */

test("a course certificate PDF suggests its name, course and date, and never its hours", async () => {
  const reading = await readCertificateFile(linesPdf([
    "Certificate of Completion", "This is to certify that", "Morgan Q. Sample", "has successfully completed the course",
    COURSE, "on 12/23/2026", "for a total of 1.00 training hours",
  ]), "application/pdf");
  assert.deepEqual(reading, {
    personName: "Morgan Q. Sample", title: COURSE, issuedOn: "2026-12-23", expiresOn: null, issuer: null,
  });
  assert.doesNotMatch(JSON.stringify(reading), /1\.00|hour/i);
});

test("a card with an expiry and issuer suggests both", () => {
  const reading = readCertificateText(
    "Course: Heartsaver CPR AED Date completed: March 4, 2026 Expiration date: 03/31/2028 Issued by: Sample Training Center");
  assert.equal(reading.title, "Heartsaver CPR AED");
  assert.equal(reading.issuedOn, "2026-03-04");
  assert.equal(reading.expiresOn, "2028-03-31");
  assert.equal(reading.issuer, "Sample Training Center");
});

test("a photo, a damaged PDF and unclear dates suggest nothing", async () => {
  assert.equal(await readCertificateFile(new Uint8Array([1, 2, 3]), "image/jpeg"), null);
  assert.equal(await readCertificateFile(new Uint8Array([1, 2, 3]), "application/pdf"), null);
  assert.equal(readCertificateDate("31/12/2026"), null);
  assert.equal(readCertificateDate("2/30/2026"), null);
  assert.equal(readCertificateDate("Sept. 9th, 2026"), "2026-09-09");
});

test("a name differs only when the first or last name is missing", () => {
  assert.equal(certificateNameDiffers("SAMPLE, Morgan Q.", "Morgan Sample"), false);
  assert.equal(certificateNameDiffers("José O'Neil", "Jose ONeil"), false);
  assert.equal(certificateNameDiffers("Riley Sample", "Morgan Sample"), true);
  assert.equal(certificateNameDiffers(null, "Morgan Sample"), false);
});

/* ------------------------------ types and dates --------------------------- */

test("types come from the agency's own requirements, without identity documents", () => {
  const options = certificateTypeOptions([
    ABUSE, CPR,
    requirement({ id: "req-dl", key: "Driver's License", label: "Valid driver's license", kind: "certificate" }),
    requirement({ id: "req-doc", key: "Handbook", label: "Handbook", kind: "acknowledgment" }),
  ], null);
  assert.deepEqual(options.map((o) => o.id), ["requirement:req-abuse", "requirement:req-cpr"]);
  assert.equal(suggestOption(options, COURSE)?.id, "requirement:req-abuse");
  assert.equal(suggestOption(options, "Safe lifting"), null);
  assert.equal(optionForReadinessItem(options, { source: "requirement", requirement: { id: "req-cpr" } })?.label, CPR.label);
});

test("the agency's rule gives the expiry; without a rule there is none", () => {
  assert.equal(ruleExpiry({ dueEveryDays: 365 }, "2026-12-23"), "2027-12-23");
  assert.equal(ruleExpiry({ dueEveryDays: null }, "2026-12-23"), null);
  assert.equal(ruleExpiry({ dueEveryDays: 365 }, ""), null);
  assert.equal(renewalRuleText(365), "every year");
  assert.equal(renewalRuleText(730), "every 2 years");
  assert.equal(renewalRuleText(90), "every 90 days");
});

test("the record's name keeps the printed title and says what it is for", () => {
  const [abuse, cpr] = certificateTypeOptions([ABUSE, CPR], null);
  assert.equal(certificateRecordName(abuse, COURSE), COURSE);
  assert.match(certificateRecordName(cpr, "Heartsaver Adult"), /cpr.* — Heartsaver Adult$/i);
  assert.equal(certificateRecordName(null, "  Safe   lifting "), "Safe lifting");
});

test("a renewal is matched to the latest certificate for the same thing", () => {
  const cert = (id: string, certName: string, issuedOn: string, expiresOn: string, requirementId?: string) =>
    ({ id, certName, issuedOn, expiresOn, requirementId }) as StaffCertificate;
  const records = [cert("a", "CPR", "2022-01-01", "2024-01-01"), cert("b", "CPR & First Aid", "2024-01-01", "2026-01-01"),
    cert("c", "Safe lifting", "2024-01-01", "2030-01-01"), cert("d", "Old course", "2025-01-01", "2026-01-01", "req-abuse")];
  assert.equal(certificateToRenew(records, { certName: "Heartsaver", issuedOn: "2026-02-01" }, CPR)?.id, "b");
  assert.equal(certificateToRenew(records, { certName: COURSE, issuedOn: "2026-02-01" }, ABUSE)?.id, "d");
  assert.equal(certificateToRenew(records, { certName: "New thing", issuedOn: "2026-02-01" }, null), null);
});

test("each problem names the box it belongs to", () => {
  const good = {
    file: new File(["x"], "c.pdf", { type: "application/pdf" }), certName: "CPR", requirementId: null, typeLabel: null,
    issuedOn: "2026-06-01", expiresOn: null, issuer: null,
  };
  const field = (over: object) => {
    try { validateSubmission({ ...good, ...over }, "2026-12-24"); return null; } catch (error) { return (error as { field: string }).field; }
  };
  assert.equal(field({}), null);
  assert.equal(field({ file: null }), "file");
  assert.equal(field({ file: new File(["x"], "c.exe", { type: "application/x-msdownload" }) }), "file");
  assert.equal(field({ certName: " " }), "certName");
  assert.equal(field({ issuedOn: "2026-12-25" }), "issuedOn");
  assert.equal(field({ expiresOn: "2026-05-01" }), "expiresOn");
  assert.equal(field({ expiresOn: "2026-12-01" }), "expiresOn");
  assert.throws(() => validateDecision({ submissionId: "s", approve: false, reason: " " }, "2026-12-24"), { field: "reason" });
  assert.throws(() => validateDecision({
    submissionId: "s", approve: true, certName: "CPR", issuedOn: "2026-06-01", expiresOn: "", issuer: null,
    requirementId: null, replaceCertificateId: null,
  }, "2026-12-24"), { field: "expiresOn" });
});

/* --------------------------- the whole path (demo) ------------------------ */

async function world() {
  const shared = new MemoryStore(structuredClone(createEvergreenSeed()));
  const as = async (username: string) => {
    const api = new LocalApi(shared);
    const session = await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });
    return { api, session };
  };
  return { shared, as };
}

const pdf = (body = "certificate one") => new File([body], "my certificate.pdf", { type: "application/pdf" });
const send = (over: Partial<SubmitCertificateInput> = {}): SubmitCertificateInput => ({
  file: pdf(), certName: COURSE, requirementId: ABUSE.id, typeLabel: ABUSE.label, issuedOn: ago(1), expiresOn: ahead(364),
  issuer: null, ...over,
});
const approve = (submissionId: string, over: object = {}) => ({
  submissionId, approve: true, certName: COURSE, issuedOn: ago(1), expiresOn: ahead(364), issuer: null,
  requirementId: ABUSE.id, replaceCertificateId: null, ...over,
}) as DecideCertificateInput;

/** The one readiness engine, over the API every surface reads. */
async function readiness(api: LocalApi, session: SessionUser, requirements = [ABUSE]) {
  const store: ReadinessStore = {
    listReadinessRequirements: async () => requirements.map((r) => ({ ...r, agencyId: session.agencyId })),
    getComplianceEvidence: async () => ({ certs: [], trainings: [], delegations: [], docAcks: [] }),
    listBinderDocuments: async () => [],
    getEmergencyContact: async () => null,
    listDocuments: async () => [],
    listDocumentAcks: async () => [],
    peekBinder: async (staffId) => ({ id: "", agencyId: session.agencyId, staffId, sections: [], createdAt: "", updatedAt: "" }),
  };
  return loadStaffReadiness(store, api, { userId: session.userId, roleKey: session.roleKey }, readinessSharedReads(store),
    { nowIso: `${TODAY}T18:00:00.000Z`, today: TODAY });
}

test("sent, waiting, approved: only the approval moves the record and the compliance status", async () => {
  const { as } = await world();
  const staff = await as(DEMO_DSP_USERNAME);
  const before = await staff.api.listCertificates(staff.session.userId);
  assert.equal((await readiness(staff.api, staff.session)).verdict, "not_ready");

  await staff.api.submitCertificate(send());
  const [mine] = await staff.api.listMyCertificateSubmissions();
  assert.equal(mine.status, "pending");
  assert.equal((await readiness(staff.api, staff.session)).verdict, "not_ready", "waiting changes nothing");
  assert.equal((await staff.api.listCertificates(staff.session.userId)).length, before.length);

  const hr = await as("tanya.brooks");
  const notice = (await hr.api.listNotifications()).find((n) => n.type === "certificate.submitted");
  assert.equal(notice?.deep_link, "/certificates");
  const [waiting] = await hr.api.listCertificateSubmissions();
  assert.equal(waiting.id, mine.id);
  const file = await hr.api.certificateSubmissionFile(waiting.id);
  assert.equal(new TextDecoder().decode(file.bytes), "certificate one");
  await hr.api.decideCertificateSubmission(approve(waiting.id));

  const after = await as(DEMO_DSP_USERNAME);
  const record = (await after.api.listCertificates(after.session.userId)).find((c) => c.certName === COURSE);
  assert.equal(record?.expiresOn, ahead(364));
  assert.equal(record?.requirementId, ABUSE.id);
  assert.equal(record?.filePath, mine.filePath, "the sent file is attached to the record");
  const ready = await readiness(after.api, after.session);
  assert.equal(ready.verdict, "ready");
  assert.equal(ready.requirements[0].dueOn, ahead(364));
  assert.equal((await after.api.listMyCertificateSubmissions())[0].status, "approved");
  assert.equal((await after.api.listNotifications()).find((n) => n.type === "certificate.approved")?.deep_link, "/hub/compliance");
});

test("a course name alone never meets a training requirement; HR's approval for it does", async () => {
  const { as } = await world();
  const staff = await as(DEMO_DSP_USERNAME);
  await staff.api.submitCertificate(send());
  const hr = await as("tanya.brooks");
  const [row] = await hr.api.listCertificateSubmissions();
  await hr.api.decideCertificateSubmission(approve(row.id, { requirementId: null }));
  const after = await as(DEMO_DSP_USERNAME);
  assert.equal((await readiness(after.api, after.session)).verdict, "not_ready");
});

test("a rejection changes only the status and reason, and tells the staff member", async () => {
  const { shared, as } = await world();
  const staff = await as(DEMO_DSP_USERNAME);
  await staff.api.submitCertificate(send());
  const hr = await as("tanya.brooks");
  const [row] = await hr.api.listCertificateSubmissions();
  const certificates = structuredClone(shared.db.certificates);
  await assert.rejects(hr.api.decideCertificateSubmission({ submissionId: row.id, approve: false, reason: " " }));
  await hr.api.decideCertificateSubmission({ submissionId: row.id, approve: false, reason: "The date is cut off." });
  assert.deepEqual(shared.db.certificates, certificates);
  const again = await as(DEMO_DSP_USERNAME);
  const [mine] = await again.api.listMyCertificateSubmissions();
  assert.equal(mine.status, "rejected");
  assert.equal(mine.decisionReason, "The date is cut off.");
  assert.match((await again.api.listNotifications()).find((n) => n.type === "certificate.rejected")?.body ?? "", /The date is cut off/);
  assert.equal((await readiness(again.api, again.session)).verdict, "not_ready");
  // The same file may be sent again after a rejection.
  await again.api.submitCertificate(send());
});

test("duplicates are refused: same file, same type and date, or already on record", async () => {
  const { as } = await world();
  const staff = await as(DEMO_DSP_USERNAME);
  await staff.api.submitCertificate(send());
  await assert.rejects(staff.api.submitCertificate(send({ certName: "Other", requirementId: null, issuedOn: ago(9) })), { message: ALREADY_SENT });
  await assert.rejects(staff.api.submitCertificate(send({ file: pdf("two"), certName: "Other" })), { message: ALREADY_SENT });
  const hr = await as("tanya.brooks");
  const [row] = await hr.api.listCertificateSubmissions();
  await hr.api.decideCertificateSubmission(approve(row.id));
  await assert.rejects(hr.api.decideCertificateSubmission(approve(row.id)), /already reviewed/);
  const again = await as(DEMO_DSP_USERNAME);
  await assert.rejects(again.api.submitCertificate(send({ file: pdf("three") })), { message: ALREADY_ON_RECORD });
});

test("a renewal updates the certificate on record and its expiry everywhere it is listed", async () => {
  const { as } = await world();
  const staff = await as(DEMO_DSP_USERNAME);
  const hr2 = await as("tanya.brooks");
  const old = await hr2.api.addCertificate({
    userId: staff.session.userId, certName: "CPR & First Aid", issuedOn: ago(715), expiresOn: ahead(15),
  });
  const soon = async () => (await hr2.api.certificatesExpiringSoon(60)).some((c) => c.id === old.id);
  assert.equal(await soon(), true);
  const staff2 = await as(DEMO_DSP_USERNAME);
  await staff2.api.submitCertificate(send({ certName: "CPR & First Aid", requirementId: CPR.id, typeLabel: CPR.label, expiresOn: ahead(729) }));
  const hr3 = await as("tanya.brooks");
  const [row] = await hr3.api.listCertificateSubmissions();
  const values = { certName: "CPR & First Aid", requirementId: CPR.id, replaceCertificateId: old.id };
  await assert.rejects(hr3.api.decideCertificateSubmission(approve(row.id, { ...values, expiresOn: ahead(3) })), /runs longer/);
  await hr3.api.decideCertificateSubmission(approve(row.id, { ...values, expiresOn: ahead(729) }));
  assert.equal((await hr3.api.certificatesExpiringSoon(60)).some((c) => c.id === old.id), false);
  const held = (await hr3.api.listCertificates(staff.session.userId)).filter((c) => c.certName === "CPR & First Aid" && c.id === old.id);
  assert.equal(held[0].expiresOn, ahead(729));
});

test("nobody reviews their own, staff cannot review, and another agency sees nothing", async () => {
  const { shared, as } = await world();
  const hr = await as("tanya.brooks");
  await hr.api.submitCertificate(send({ certName: "HR course", requirementId: null }));
  const [own] = await hr.api.listCertificateSubmissions();
  await assert.rejects(hr.api.decideCertificateSubmission(approve(own.id)), { message: OWN_CERTIFICATE });
  await assert.rejects(hr.api.decideCertificateSubmission({ submissionId: own.id, approve: false, reason: "no" }), { message: OWN_CERTIFICATE });

  const staff = await as(DEMO_DSP_USERNAME);
  await assert.rejects(staff.api.listCertificateSubmissions());
  await assert.rejects(staff.api.decideCertificateSubmission(approve(own.id)));
  await assert.rejects(staff.api.certificateSubmissionFile(own.id));
  assert.deepEqual(await staff.api.listMyCertificateSubmissions(), []);

  shared.db.certificateSubmissions![0].agencyId = "another-agency";
  const hr2 = await as("tanya.brooks");
  assert.deepEqual(await hr2.api.listCertificateSubmissions(), []);
  await assert.rejects(hr2.api.decideCertificateSubmission(approve(own.id)), /permission/);
  await assert.rejects(hr2.api.certificateSubmissionFile(own.id), /permission/);
});

test("an approval writes the certificate, its log and its notices, and nothing else (no checklist line or signature)", async () => {
  const { shared, as } = await world();
  const staff = await as(DEMO_DSP_USERNAME);
  await staff.api.submitCertificate(send());
  const hr = await as("tanya.brooks");
  const [row] = await hr.api.listCertificateSubmissions();
  const before = structuredClone(shared.db) as unknown as Record<string, unknown>;
  await hr.api.decideCertificateSubmission(approve(row.id));
  const after = shared.db as unknown as Record<string, unknown>;
  const changed = Object.keys(after).filter((key) => JSON.stringify(after[key]) !== JSON.stringify(before[key])).sort();
  assert.deepEqual(changed, ["audit", "certificateSubmissions", "certificates", "notifications"]);
  const text = JSON.stringify(after.audit);
  for (const action of ["certificate.submitted", "certificate.approved"]) assert.ok(text.includes(action), action);
});

/* --------------------------------- hosted --------------------------------- */

function hosted(rpcError: { message: string } | null) {
  const calls: { name: string; args: unknown }[] = [];
  const files = {
    upload: async (path: string) => { calls.push({ name: "upload", args: path }); return { error: null }; },
    remove: async (paths: string[]) => { calls.push({ name: "remove", args: paths }); return { error: null }; },
  };
  const client = {
    storage: { from: (bucket: string) => { assert.equal(bucket, "staff-certificates"); return files; } },
    rpc: async (name: string, args: unknown) => { calls.push({ name, args }); return { data: null, error: rpcError }; },
  } as unknown as SupabaseClient;
  const api = new HostedApi(client);
  Object.assign(api, {
    requireSession: async () => ({
      userId: "user-1", agencyId: "agency-1", fullName: "Morgan Sample", role: "hr", roleKey: "hr",
      permissions: { "hub.access": true, "certificates.manage": true },
    }),
  });
  return { api, calls };
}

test("hosted: a send uploads to the sender's own folder, then makes one database call", async () => {
  const { api, calls } = hosted(null);
  await api.submitCertificate(send());
  assert.deepEqual(calls.map((c) => c.name), ["upload", "submit_staff_certificate"]);
  assert.match(String(calls[0].args), /^agency\/agency-1\/submissions\/user-1\/[0-9a-f-]{36}\/my_certificate\.pdf$/);
  const args = calls[1].args as Record<string, unknown>;
  assert.equal(args.p_storage_path, calls[0].args);
  assert.match(String(args.p_file_sha256), /^[0-9a-f]{64}$/);
  assert.equal(Object.keys(args).some((key) => /hour/i.test(key)), false);
});

test("hosted: a refused send cleans up its file and says why", async () => {
  const { api, calls } = hosted({ message: ALREADY_SENT });
  await assert.rejects(api.submitCertificate(send()), { message: ALREADY_SENT });
  assert.deepEqual(calls.at(-1), { name: "remove", args: [calls[0].args] });
});

test("hosted: a decision is one database call that names only what was decided", async () => {
  const { api, calls } = hosted(null);
  await api.decideCertificateSubmission({ submissionId: "s1", approve: false, reason: " Too dark " });
  await api.decideCertificateSubmission(approve("s2", { replaceCertificateId: "c9" }));
  assert.deepEqual(calls[0].args, { p_id: "s1", p_approve: false, p_reason: "Too dark" });
  assert.equal((calls[1].args as Record<string, unknown>).p_replace_id, "c9");
  assert.equal((calls[1].args as Record<string, unknown>).p_requirement_id, ABUSE.id);
});
