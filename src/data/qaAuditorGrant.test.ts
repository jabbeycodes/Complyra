import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE, DEMO_HM_USERNAME } from "./seed";
import { DEMO_PASSWORD } from "./types";
import { can } from "./status";
import { qaAuditorGrantProblem, withQaAuditorGrant } from "./qaAuditorGrant";
import { defaultPermissions } from "./permissions";
import {
  qaEvidenceCountText,
  qaEvidenceDataUrlProblem,
  qaEvidenceFileProblem,
  scoreQaAudit,
} from "./qaAudit";

function store() {
  const db = structuredClone(createEvergreenSeed());
  db.qaAudits = [];
  db.qaAuditItems = [];
  db.qaSchedules = [];
  return new MemoryStore(db);
}
const login = (username: string) => ({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });

/** The demo program manager, found by role (never by name). */
function programManager(s: MemoryStore) {
  const membership = s.db.memberships.find((m) => m.roleKey === "program_manager")!;
  const profile = s.db.profiles.find((p) => p.id === membership.userId)!;
  return { userId: membership.userId, username: profile.username };
}

test("QA auditor grant: rules are data — PMs eligible, admin/auditor already audit, others not", () => {
  assert.equal(qaAuditorGrantProblem("program_manager"), null);
  assert.match(qaAuditorGrantProblem("administrator")!, /already/);
  assert.match(qaAuditorGrantProblem("auditor")!, /already/);
  assert.ok(qaAuditorGrantProblem("house_manager"));
  assert.ok(qaAuditorGrantProblem("dsp"));
  const pm = defaultPermissions("program_manager");
  assert.equal(pm["qa.audit"], false);
  assert.equal(withQaAuditorGrant(pm, "program_manager", true)["qa.audit"], true);
  assert.equal(withQaAuditorGrant(pm, "program_manager", false)["qa.audit"], false);
  // A grant never lifts an ineligible role, and adds nothing but qa.audit.
  const hm = defaultPermissions("house_manager");
  assert.equal(withQaAuditorGrant(hm, "house_manager", true)["qa.audit"], false);
  const granted = withQaAuditorGrant(pm, "program_manager", true);
  for (const key of Object.keys(pm) as (keyof typeof pm)[]) {
    if (key !== "qa.audit") assert.equal(granted[key], pm[key], key);
  }
});

test("QA auditor grant: an administrator grants and revokes per person, logged with actor + time", async () => {
  const s = store();
  const api = new LocalApi(s);
  const pm = programManager(s);

  // Without a grant the program manager cannot mark QA items.
  let session = await api.signIn(login(pm.username));
  assert.equal(can(session, "qa.audit"), false);
  // …and cannot grant it to themselves.
  await assert.rejects(() => api.grantQaAuditor(pm.userId), /administrator/i);

  // A house manager cannot grant it either.
  await api.signIn(login(DEMO_HM_USERNAME));
  await assert.rejects(() => api.grantQaAuditor(pm.userId), /administrator/i);

  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  const grant = await api.grantQaAuditor(pm.userId);
  assert.equal(grant.staffId, pm.userId);
  assert.equal(grant.grantedBy, admin.userId);
  assert.ok(grant.grantedAt);
  assert.equal(grant.revokedAt, null);
  // Idempotent: granting again returns the same active grant.
  assert.equal((await api.grantQaAuditor(pm.userId)).id, grant.id);
  // A house manager is not eligible.
  const hmId = s.db.memberships.find((m) => m.roleKey === "house_manager")!.userId;
  await assert.rejects(() => api.grantQaAuditor(hmId), /program managers/);

  // The program manager now marks QA items: score + finalize path opens.
  session = await api.signIn(login(pm.username));
  assert.equal(can(session, "qa.audit"), true);
  assert.equal(session.roleKey, "program_manager", "the person keeps their job role");
  const siteId = s.db.sites[0].id;
  await api.signIn(login(DEMO_ADMIN_USERNAME));
  const audit = await api.createQaAudit(siteId, 2026, 4);
  await api.signIn(login(pm.username));
  const item = (await api.getQaAuditItems(audit.id)).find((i) => !i.locked)!;
  const scored = await api.scoreQaItem(audit.id, item.key, "yes", "");
  assert.equal(scored.result, "yes");

  // Revoke: access ends, history kept with who + when.
  const admin2 = await api.signIn(login(DEMO_ADMIN_USERNAME));
  await api.revokeQaAuditor(pm.userId);
  const rows = await api.listQaAuditorGrants();
  const revoked = rows.find((g) => g.id === grant.id)!;
  assert.equal(revoked.revokedBy, admin2.userId);
  assert.ok(revoked.revokedAt);
  session = await api.signIn(login(pm.username));
  assert.equal(can(session, "qa.audit"), false);
  await assert.rejects(() => api.scoreQaItem(audit.id, item.key, "no", ""), /permission/i);
  // Both changes are in the activity log.
  const actions = s.db.audit.filter((a) => a.actorId === admin2.userId).map((a) => a.action);
  assert.ok(actions.includes("member.qa_auditor_granted"));
  assert.ok(actions.includes("member.qa_auditor_revoked"));
});

test("dispute evidence: a picture OR a file; active content and oversize files refused", () => {
  assert.equal(qaEvidenceFileProblem({ name: "kit.jpg", type: "image/jpeg", size: 1000 }), null);
  assert.equal(qaEvidenceFileProblem({ name: "receipt.pdf", type: "application/pdf", size: 1000 }), null);
  assert.equal(
    qaEvidenceFileProblem({
      name: "log.docx",
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      size: 1000,
    }),
    null,
  );
  assert.match(qaEvidenceFileProblem({ name: "x.html", type: "text/html", size: 10 })!, /picture, PDF/);
  assert.match(qaEvidenceFileProblem({ name: "big.pdf", type: "application/pdf", size: 3 * 1024 * 1024 })!, /2 MB/);
  assert.match(qaEvidenceDataUrlProblem({ name: "x", dataUrl: "data:text/html;base64,PGI+" })!, /picture, PDF/);
  assert.equal(qaEvidenceDataUrlProblem({ name: "r.pdf", dataUrl: "data:application/pdf;base64,JVBERi0=" }), null);
  assert.equal(
    qaEvidenceCountText([{ dataUrl: "data:image/png;base64,x" }, { dataUrl: "data:application/pdf;base64,x" }]),
    "1 picture and 1 file",
  );
});

test("dispute with a FILE (not a photo) resolves and updates the audit score", async () => {
  const s = store();
  const api = new LocalApi(s);
  await api.signIn(login(DEMO_ADMIN_USERNAME));
  const siteId = s.db.sites.find((x) => x.name === "Willow House")?.id ?? s.db.sites[0].id;
  const audit = await api.createQaAudit(siteId, 2026, 4);
  const target = (await api.getQaAuditItems(audit.id)).find((i) => !i.locked)!;
  await api.scoreQaItem(audit.id, target.key, "no", "Binder missing");
  const before = scoreQaAudit(await api.getQaAuditItems(audit.id));

  await api.signIn(login(DEMO_HM_USERNAME));
  await assert.rejects(() => api.raiseQaDispute(audit.id, target.key, "Here it is", []), /picture or file/);
  await assert.rejects(
    () =>
      api.raiseQaDispute(audit.id, target.key, "Here it is", [
        { id: "h", name: "page.html", dataUrl: "data:text/html;base64,PGI+", capturedAt: "", capturedBy: "" },
      ]),
    /picture, PDF/,
  );
  const disputed = await api.raiseQaDispute(audit.id, target.key, "Binder was in the office", [
    { id: "f1", name: "binder-scan.pdf", dataUrl: "data:application/pdf;base64,JVBERi0xLjQK", capturedAt: "", capturedBy: "" },
  ]);
  assert.equal(disputed.status, "disputed");
  assert.match(disputed.history.at(-1)!.detail, /1 file/);

  await api.signIn(login(DEMO_ADMIN_USERNAME));
  const resolved = await api.resolveQaDispute(audit.id, target.key, true, "Scan shows the binder");
  assert.equal(resolved.result, "yes");
  const after = scoreQaAudit(await api.getQaAuditItems(audit.id));
  assert.equal(after.pass, before.pass + 1);
  assert.equal(after.fail, before.fail - 1);
});
