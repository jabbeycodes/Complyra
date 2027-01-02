/** Real HostedApi → PostgREST → PostgreSQL checks, restricted to a seeded local backend. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { HostedApi } from '../src/data/hostedApi';
import { readEvergreenScores, standingProblems } from './evergreen-scores';
import { waitForFunctions } from '../src/testSupport/functionReadiness';
import { verifyDemoReadOnly } from './verify-demo-read-only';
const config = JSON.parse(execFileSync('supabase', ['status', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
assert.match(config.API_URL, /^http:\/\/(127\.0\.0\.1|localhost):/, 'Only the disposable local backend may be tested');
await waitForFunctions(config.API_URL, ['sign-in', 'invite-member', 'reset-member-password', 'password-recovery']);
const usernames = ['sarah.mitchell', 'james.wilson', 'alex.morgan', 'cameron.price'];
for (const username of usernames) {
  const client = createClient(config.API_URL, config.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const api = new HostedApi(client);
  const session = await api.signIn({ agencyCode: 'EVERGREEN-MO', username, password: 'Evergreen!demo1' });
  assert.ok(session);
  const workspace = await api.loadWorkspace(session);
  assert.ok(workspace.individuals.length > 0, `${username}: visible assigned people`);
  if (session.siteId) assert.ok(workspace.individuals.every((p) => p.siteId === session.siteId), `${username}: site isolation`);
  await api.listNotifications();
  if (session.permissions['audit.read']) {
    await api.listQaAudits();
    await api.listCorrectiveActions();
    for (const site of workspace.sites) await api.listQaAuditHistory(site.id);
  }
  console.log(`PASS ${username}: workspace, scope, notifications${session.permissions['audit.read'] ? ', audits and actions' : ''}`);
  await client.auth.signOut();
}

const client = createClient(config.API_URL, config.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const api = new HostedApi(client);
const session = await api.signIn({ agencyCode: 'EVERGREEN-MO', username: 'sarah.mitchell', password: 'Evergreen!demo1' });
// Before this check adds records of its own: the seeded demo reads healthy but not perfect, from the records alone.
const standing = await readEvergreenScores(api, session);
assert.deepEqual(standingProblems(standing), []);
console.log(`PASS demo standing: Audit Me ${standing.audit.score}, Agency ${standing.combined.agency.score}, DMH ${standing.combined.dmh.score}, QA ${standing.combined.qa.score}, phone today ${standing.houses.map((house) => `${house.name} ${house.today.percent}% (${house.today.parts.join(", ")})`).join("; ")}`);
const suffix = Date.now();
const site = await api.createSite({ name: `Audit test ${suffix}`, address: '100 Fictional Lane', programName: 'Audit verification' });
const person = await api.createIndividual({ fullName: `Fictional audit ${suffix}`, dateOfBirth: '1990-03-01', siteId: site.id });
await api.saveSiteFacts(site.id, { sitePhone: '555-0101', city: 'Test City', wellWater: true });
await api.createRequirementDraft({ individualId: person.id, title: `Verify safety ${suffix}`, category: 'Required forms', ownerUserId: session.userId, source: 'Audit verification', sourcePage: 1, dueOn: '2026-10-01', frequency: 'One time' });
let workspace = await api.loadWorkspace(session);
assert.equal(workspace.sites.find(s => s.id === site.id)?.sitePhone, '555-0101', 'site facts persist through workspace reload');
const req = workspace.requirements.find(r => r.title === `Verify safety ${suffix}`)!;
assert.ok(req, 'saved requirement appears');
await api.approveRequirement(req.id);
await api.completeRequirement(req.id, 'Fictional evidence recorded during local verification');
workspace = await api.loadWorkspace(session);
assert.equal(workspace.requirements.find(r => r.id === req.id)?.status, 'Compliant');
await api.recordChartView(person.id);
await api.recordChartView(person.id);
const views = await api.listChartViews(session, `Fictional audit ${suffix}`);
assert.equal(views.length, 1, 'opening a chart twice in a row is one entry');
assert.equal(views[0].viewerName, session.fullName, 'the chart view names the signed-in viewer');
const qa = await api.createQaAudit(site.id, 2026, 3);
const items = await api.getQaAuditItems(qa.id);
assert.ok(items.length > 0, 'audit expands site and person items');
const manual = items.find(i => !i.locked)!;
await api.scoreQaItem(qa.id, manual.key, 'yes', 'Fictional verification');
assert.equal((await api.getQaAuditItems(qa.id)).find(i => i.key === manual.key)?.result, 'yes');
const photo = { id: crypto.randomUUID(), name: 'fixture.png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=', capturedAt: new Date().toISOString(), capturedBy: session.userId };
await api.raiseQaDispute(qa.id, manual.key, 'Fictional follow-up evidence', [photo]);
assert.equal((await api.resolveQaDispute(qa.id, manual.key, true, 'Evidence reviewed')).status, 'resolved');
assert.ok((await api.listQaAuditHistory(site.id)).some(a => a.id === qa.id), 'site history connected');
const action = await api.addCorrectiveAction({ title: `Audit action ${suffix}`, assignedToUserId: session.userId, dueOn: '2026-10-01' });
await api.resolveCorrectiveAction(action.id);
assert.equal((await api.listCorrectiveActions()).find(a => a.id === action.id)?.storedStatus, 'resolved');
const template = await api.createDelegationTemplate({ name: `Verification ${suffix}`, category: 'Health monitoring', sections: { purpose: 'Fictional test', steps: ['Observe'], safetyWarnings: [], documentation: ['Record'] }, individualizationNote: 'Test only' });
const activation = await api.activateDelegationTemplate(template.id, site.id);
const assignment = await api.assignDelegationToIndividual(activation.id, person.id);
const material = await api.getDelegationTrainingMaterial(assignment.id);
assert.ok(material);
await api.updateDelegationTrainingDraft(assignment.id, { ...material.draftContent, individualNotes: 'Fictional individualized instructions' });
await api.submitDelegationForReview(assignment.id);
await api.approveDelegationTrainingMaterial(assignment.id, { ...material.draftContent, individualNotes: 'Fictional individualized instructions' });
await api.openDelegationMaterial(assignment.id);
await api.signDelegationAcknowledgment(assignment.id, session.fullName, 'Test signature');
assert.ok((await api.getMyDelegationAck(assignment.id))?.signedAt);
assert.equal((await api.getDelegationTrainingMaterial(assignment.id))?.publishedContent?.individualNotes, 'Fictional individualized instructions');
console.log('PASS hosted delegation template → activation → individual assignment → draft → review → publish → open → acknowledgment');
console.log('PASS hosted setup → site facts → individual → requirement draft → approval → evidence → QA scoring/history → corrective action resolution');
await client.auth.signOut();

const service = createClient(config.API_URL, config.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
// Always revoke temporary memberships; a local database reset clears all fixtures.
for (const roleKey of ['program_manager','hr','auditor']) {
  const username = `audit.${roleKey.replaceAll('_','')}.${suffix}`;
  const email = `${username}@example.invalid`;
  const { data: auth, error } = await service.auth.admin.createUser({ email, password: 'AuditVerify!123', email_confirm: true, user_metadata: { username, full_name: 'Fictional verification', home_agency_id: session.agencyId, must_change_password: false } });
  assert.ifError(error);
  const id = auth.user!.id;
  try {
    const { error: profileError } = await service.from('profiles').update({ username, home_agency_id: session.agencyId, must_change_password: false }).eq('id', id);
    assert.ifError(profileError);
    const { ROLE_TEMPLATE_BY_KEY } = await import('../src/data/permissions');
    const template = ROLE_TEMPLATE_BY_KEY[roleKey as keyof typeof ROLE_TEMPLATE_BY_KEY];
    const { error: memberError } = await service.from('memberships').insert({ user_id: id, agency_id: session.agencyId, role: template.capability, role_key: roleKey });
    assert.ifError(memberError);
    const roleSession = await api.signIn({ agencyCode: 'EVERGREEN-MO', username, password: 'AuditVerify!123' });
    const view = await api.loadWorkspace(roleSession);
    assert.equal(view.individuals.length === 0, roleKey === 'hr', `${roleKey}: care data access`);
    await api.listNotifications();
    console.log(`PASS hosted ${roleKey}: sign-in, workspace, care-data permission`);
    await client.auth.signOut();
  } finally {
    const { error: cleanupError } = await service.from('memberships').delete().eq('user_id', id);
    assert.ifError(cleanupError);
    await service.auth.admin.deleteUser(id);
  }
}
await api.signIn({ agencyCode: 'EVERGREEN-MO', username: 'sarah.mitchell', password: 'Evergreen!demo1' });
const med = { id: crypto.randomUUID() };
const { error: medError } = await service.from('medications').insert({ id: med.id, agency_id: session.agencyId, individual_id: person.id, name: 'Fictional PRN verification', strength: 'Test only', kind: 'prn', pills_per_day: 0, remaining_pills: 0 });
assert.ifError(medError);
await api.recordMedDelivery({ medicationId: med.id, remainingPills: 10, pillsPerDay: 0 });
await Promise.all([api.logPrnDose(med.id, { pills: 1, reason: 'Verification dose' }), api.logPrnDose(med.id, { pills: 1, reason: 'Verification dose' })]);
const { data: count } = await client.from('medications').select('remaining_pills').eq('id', med.id).single();
assert.equal(Number(count!.remaining_pills), 8, 'simultaneous PRN doses do not overwrite one another');
await assert.rejects(() => api.logPrnDose(med.id, { pills: 99, reason: 'Verification overdraw' }), /exceeds/);
const { data: logs } = await client.from('prn_dose_logs').select('id').eq('medication_id', med.id);
assert.ok(logs && logs.length >= 2, 'each successful dose has an audit log');
console.log('PASS hosted medication count, concurrent PRN doses, overdraw rejection, evidence logs');
await client.auth.signOut();

// Candidate intake and activation exercise the public RPCs and real Auth
// service on the disposable local project. No invite is sent externally.
const anonymous = createClient(config.API_URL, config.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const hiringManager = await api.signIn({ agencyCode: 'EVERGREEN-MO', username: usernames[0], password: 'Evergreen!demo1' });
const intake = await client.rpc('candidate_intake_manage', {
  p_agency: hiringManager.agencyId, p_action: 'create',
  p_payload: { days: 3, retention_days: 30, fields: { name: 'required', email: 'required', resume: 'required' } },
});
assert.ifError(intake.error);
const candidate = await anonymous.rpc('candidate_intake_public', { p_token: intake.data.token, p_answers: {
  name: 'Fictional applicant', email: 'employee@example.test', resume: Buffer.from('%PDF-1.4\n').toString('base64'),
} });
assert.ifError(candidate.error);
assert.equal(candidate.data.submitted, true);
assert.equal((await anonymous.rpc('candidate_intake_public', { p_token: intake.data.token })).data, null);
assert.ok((await anonymous.rpc('candidate_intake_manage', { p_agency: hiringManager.agencyId, p_action: 'list' })).error);

const review = await client.rpc('candidate_intake_manage', {
  p_agency: hiringManager.agencyId, p_action: 'review', p_id: intake.data.id,
});
assert.ifError(review.error);
const reviewed = await client.rpc('candidate_intake_manage', {
  p_agency: hiringManager.agencyId, p_action: 'detail', p_id: intake.data.id,
});
assert.ifError(reviewed.error);
assert.equal(reviewed.data.status, 'review');

const employeeUsername = `onboarding.${suffix}`;
const employeePassword = `Local-only!${crypto.randomUUID()}`;
const invite = await client.functions.invoke('invite-member', { body: {
  agencyId: hiringManager.agencyId, candidateId: intake.data.id,
  username: employeeUsername, roleKey: 'dsp', siteId: site.id, supervisorId: hiringManager.userId,
  employmentType: 'full_time', startDate: '2026-12-01',
  shift: 'Day', startMinute: 480, endMinute: 960, days: [1, 2, 3, 4, 5],
} });
if (invite.error) {
  const detail = invite.error.context instanceof Response ? await invite.error.context.json().catch(() => null) : null;
  assert.fail(detail?.error ?? invite.error.message);
}
assert.ok(invite.data?.token);
const pending = await service.from('profiles').select('active').eq('id', invite.data.employeeId).single();
assert.ifError(pending.error);
assert.equal(pending.data.active, false);
const activate = await anonymous.functions.invoke('invite-member', { body: {
  action: 'activate', token: invite.data.token, password: employeePassword,
} });
assert.ifError(activate.error);
assert.equal(activate.data?.activated, true);
const replay = await anonymous.functions.invoke('invite-member', { body: {
  action: 'activate', token: invite.data.token, password: employeePassword,
} });
assert.ok(replay.error);
const employeeApi = new HostedApi(anonymous);
const employee = await employeeApi.signIn({ agencyCode: hiringManager.agencyCode, username: employeeUsername, password: employeePassword });
assert.equal(employee.siteId, site.id);
assert.equal(employee.mustChangePassword, false);
const onboarding = await anonymous.rpc('my_employee_onboarding', { p_agency: employee.agencyId });
assert.ifError(onboarding.error);
assert.equal(onboarding.data.status, 'partial');
assert.ok(onboarding.data.pending.length > 0);
const employeeRecovery = await service.rpc('issue_self_password_recovery', {
  p_code: employee.agencyCode, p_username: employeeUsername, p_ip: '192.0.2.13',
});
assert.ifError(employeeRecovery.error);
assert.equal(employeeRecovery.data?.[0]?.email, 'employee@example.test',
  'Activated staff recover through their onboarding contact, not the synthetic Auth address');
await anonymous.auth.signOut();
await client.auth.signOut();
console.log('PASS hosted candidate submission, hire, recurring assignment, one-use activation and employee onboarding status');
// Disposable accounts exercise the actual Edge Function, GoTrue and database
// together. Keep fixture names generic and keep credentials out of output.
const recoveryFixtures = await Promise.all(
  (['program_manager', 'hr', 'dsp'] as const).map(async (roleKey) => {
    const username = `reset.${roleKey.replaceAll('_', '')}.${suffix}`;
    const email = `${username}@example.invalid`;
    const label = { program_manager: 'PM user', hr: 'HR user', dsp: 'DSP user' }[roleKey];
    const { data: account, error } = await service.auth.admin.createUser({
      email, password: 'RecoveryPrevious!12', email_confirm: true,
      user_metadata: { username, full_name: label, home_agency_id: session.agencyId },
    });
    assert.ifError(error);
    const id = account.user!.id;
    const membership = await service.from('memberships').insert({
      user_id: id, agency_id: session.agencyId, role: roleKey === 'program_manager' ? 'manager' : roleKey,
      role_key: roleKey, site_id: roleKey === 'dsp' ? site.id : null,
    });
    assert.ifError(membership.error);
    const authClient = createClient(config.API_URL, config.ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const initialLogin = { agencyCode: 'EVERGREEN-MO', username, password: 'RecoveryPrevious!12' };
    const fixtureApi = new HostedApi(authClient);
    await fixtureApi.signIn(initialLogin);
    return { id, authClient, fixtureApi, initialLogin };
  }),
);
const [pm, hr, dsp] = recoveryFixtures;
for (const id of [dsp.id, session.userId]) {
  const denied = await pm.authClient.functions.invoke('reset-member-password', {
    body: { userId: id, reason: 'Authorization verification', confirmed: true },
  });
  assert.equal(denied.error?.context?.status, 403, 'PM direct API calls are forbidden');
  assert.match((await denied.error.context.json()).error, /permission/i);
}
await assert.rejects(
  () => hr.fixtureApi.resetMemberPassword(session.userId, 'Protected account', true),
  /cannot reset/i,
);
await assert.rejects(() => hr.fixtureApi.resetMemberPassword(dsp.id, '\t \n', true), /reason/i);
const priorSession = (await dsp.authClient.auth.getSession()).data.session!;
const revokedBrowser = createClient(config.API_URL, config.ANON_KEY, {
  accessToken: async () => priorSession.access_token,
});
let stopWatching: (() => void) | undefined;
const sessionLost = new Promise<void>((resolve) => {
  stopWatching = dsp.fixtureApi.watchSessionLoss(resolve);
});
let firstReset: { link: string };
try {
  firstReset = await hr.fixtureApi.resetMemberPassword(dsp.id, 'Staff requested assistance', true);
  assert.deepEqual(Object.keys(firstReset), ['link']);
  const hrHistory = await hr.fixtureApi.listStaffPasswordResets(dsp.id);
  assert.match(hrHistory[0].detail, /HR user.*Staff requested assistance/);
  const invalidated = await revokedBrowser.from('profiles').select('id').eq('id', dsp.id);
  assert.equal(invalidated.status, 401, 'A revoked bearer cannot read record data');
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([sessionLost, new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(new Error('The active browser did not detect session loss.')), 12000);
    })]);
  } finally {
    clearTimeout(timeout);
  }
  const refreshClient = createClient(config.API_URL, config.ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  assert.ok((await refreshClient.auth.refreshSession({ refresh_token: priorSession.refresh_token })).error);
} finally {
  stopWatching?.();
}
await assert.rejects(() => dsp.fixtureApi.signIn(dsp.initialLogin));
await api.signIn({ agencyCode: 'EVERGREEN-MO', username: usernames[0], password: 'Evergreen!demo1' });
const secondReset = await api.resetMemberPassword(dsp.id, 'Replace the previous link', true);
assert.deepEqual(Object.keys(secondReset), ['link']);
const tokenFrom = (link: string) => new URL(link).hash.split('/').at(-1)!;
await assert.rejects(
  () => dsp.fixtureApi.redeemPasswordRecovery(tokenFrom(firstReset.link), 'RecoveryChosen!12'),
  /invalid|expired/,
);
const results = await Promise.allSettled([
  dsp.fixtureApi.redeemPasswordRecovery(tokenFrom(secondReset.link), 'RecoveryChosen!12'),
  dsp.fixtureApi.redeemPasswordRecovery(tokenFrom(secondReset.link), 'RecoveryChosen!12'),
]);
assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
await assert.rejects(() => dsp.fixtureApi.signIn(dsp.initialLogin));
const recovered = await dsp.fixtureApi.signIn({ ...dsp.initialLogin, password: 'RecoveryChosen!12' });
assert.equal(recovered.userId, dsp.id);
assert.equal(recovered.mustChangePassword, false);
assert.equal((await revokedBrowser.from('profiles').select('id').eq('id', dsp.id)).status, 401);
const { data: auditRow, error: auditError } = await service.from('audit_events')
  .select('actor_id, target_id, created_at, metadata')
  .eq('action', 'member.password_reset').eq('target_id', dsp.id).eq('actor_id', hr.id).single();
assert.ifError(auditError);
assert.ok(auditRow?.created_at);
assert.equal(auditRow.metadata.reason, 'Staff requested assistance');
assert.equal(auditRow.metadata.actor_name, 'HR user');
const { data: notice } = await dsp.authClient.from('notifications').select('body')
  .eq('type', 'password_reset').eq('user_id', dsp.id);
assert.ok(notice?.some((entry) => entry.body.includes('HR user')));
const requestRecovery = (username: string) => fetch(`${config.API_URL}/functions/v1/password-recovery`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', apikey: config.ANON_KEY },
  body: JSON.stringify({ agencyCode: 'EVERGREEN-MO', username }),
});
const [known, unknown] = await Promise.all([requestRecovery(dsp.initialLogin.username), requestRecovery('unknown.user')]);
assert.equal(known.status, 202);
assert.equal(known.status, unknown.status);
assert.equal(await known.text(), await unknown.text());
console.log('PASS hosted password reset authorization, link redemption, audit, notice, and session invalidation');

// Exercise self-service issuance using a verified fixture contact. Calling the
// service-only issuer tests the token without sending mail off the local stack.
const recoveryUsername = `reset.self.${suffix}`;
const recoveryEmail = `${recoveryUsername}@example.test`;
const { data: selfAccount, error: selfError } = await service.auth.admin.createUser({
  email: recoveryEmail, email_confirm: true, password: 'SelfPrevious!12',
  user_metadata: { username: recoveryUsername, full_name: 'Recovery user', home_agency_id: session.agencyId },
});
assert.ifError(selfError);
const selfId = selfAccount.user!.id;
assert.ifError((await service.from('memberships').insert({
  user_id: selfId, agency_id: session.agencyId, role: 'dsp', role_key: 'dsp', site_id: site.id,
})).error);
const selfLogin = { agencyCode: 'EVERGREEN-MO', username: recoveryUsername, password: 'SelfPrevious!12' };
const self = new HostedApi(createClient(config.API_URL, config.ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
}));
const recoveryInput = { p_code: 'EVERGREEN-MO', p_username: recoveryUsername, p_ip: '192.0.2.12' };
const selfLink = await service.rpc('issue_self_password_recovery', recoveryInput);
assert.ifError(selfLink.error);
assert.equal(selfLink.data?.[0]?.email, recoveryEmail);
assert.equal((await service.rpc('issue_self_password_recovery', recoveryInput)).data?.length, 0);
await self.signIn(selfLogin);
assert.equal(await self.redeemPasswordRecovery(selfLink.data[0].token, 'SelfChosen!12'), 'You');
await assert.rejects(() => self.signIn(selfLogin));
assert.equal((await self.signIn({ ...selfLogin, password: 'SelfChosen!12' })).userId, selfId);
console.log('PASS hosted recovery uses the verified account contact and preserves access until link redemption');

await verifyDemoReadOnly(config);
