/** Real HostedApi → PostgREST → PostgreSQL checks, restricted to a seeded local backend. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { HostedApi } from '../src/data/hostedApi';
const config = JSON.parse(execFileSync('supabase', ['status', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
assert.match(config.API_URL, /^http:\/\/(127\.0\.0\.1|localhost):/, 'Only the disposable local backend may be tested');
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
  name: 'Fictional applicant', email: 'employee@example.invalid', resume: Buffer.from('%PDF-1.4\n').toString('base64'),
} });
assert.ifError(candidate.error);
assert.equal(candidate.data.submitted, true);
assert.equal((await anonymous.rpc('candidate_intake_public', { p_token: intake.data.token })).data, null);
assert.ok((await anonymous.rpc('candidate_intake_manage', { p_agency: hiringManager.agencyId, p_action: 'list' })).error);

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
console.log('PASS hosted candidate submission, hire, recurring assignment, one-use activation and employee onboarding status');

// Offboarding uses the activated account above and preserves records under its ID.
const authSession = await anonymous.auth.getSession();
assert.ifError(authSession.error);
const credentials = { email: authSession.data.session!.user.email!, password: employeePassword };
const oldToken = authSession.data.session!.access_token;
const oldRefresh = authSession.data.session!.refresh_token;
const staleClient = createClient(config.API_URL, config.ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { headers: { Authorization: `Bearer ${oldToken}` } },
});
const offboardingArgs = { p_agency: hiringManager.agencyId, p_employee: employee.userId };
const unauthorised = await anonymous.rpc('employee_offboarding', offboardingArgs);
assert.equal(unauthorised.error?.code, '42501');

const punch = { id: crypto.randomUUID(), agency_id: employee.agencyId, site_id: site.id,
  staff_id: employee.userId, created_by: employee.userId, kind: 'in' };
const document = { id: crypto.randomUUID(), agency_id: employee.agencyId,
  title: 'Historical acknowledgment', created_by: hiringManager.userId, requires_ack: true };
const signature = { doc_id: document.id, staff_id: employee.userId, signature_name: employee.fullName };
const program = { id: crypto.randomUUID(), agency_id: employee.agencyId, individual_id: person.id,
  name: 'Historical note program', plan_year: '2026', effective_on: '2026-01-01', expires_on: '2026-12-31' };
const note = { id: crypto.randomUUID(), agency_id: employee.agencyId, individual_id: person.id,
  program_id: program.id, note_date: '2026-12-02', shift: 'Day',
  staff_user_id: employee.userId, staff_name: employee.fullName, summary: 'Historical observation' };
assert.ifError((await service.from('hr_punches').insert(punch)).error);
assert.ifError((await service.from('hr_documents').insert(document)).error);
assert.ifError((await service.from('hr_document_acks').insert(signature)).error);
assert.ifError((await service.from('isp_programs').insert(program)).error);
assert.ifError((await service.from('shift_notes').insert(note)).error);

const separation = await client.rpc('employee_offboarding', {
  ...offboardingArgs, p_action: 'deactivate', p_date: '2026-12-02', p_reason: 'Regression test separation',
});
assert.ifError(separation.error);
assert.equal(separation.data.status, 'terminated');
assert.equal(separation.data.history[0].items.find((item: { key: string }) => item.key === 'access').satisfied, true);
assert.equal((await staleClient.from('profiles').select('id').eq('id', employee.userId)).error?.code, '42501');
const retryClient = createClient(config.API_URL, config.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
assert.ok((await retryClient.auth.refreshSession({ refresh_token: oldRefresh })).error);
assert.equal((await retryClient.auth.signInWithPassword(credentials)).error?.code, 'user_banned');
await assert.rejects(() => employeeApi.signIn({
  agencyCode: hiringManager.agencyCode, username: employeeUsername, password: employeePassword,
}));
const dormant = (await api.loadWorkspace(hiringManager)).staff.find((row) => row.id === employee.userId);
assert.equal(dormant?.active, false);
assert.equal(dormant?.name, employee.fullName);
for (const [table, column, filterColumn, id] of [
  ['hr_punches', 'staff_id', 'id', punch.id],
  ['hr_document_acks', 'staff_id', 'doc_id', signature.doc_id],
  ['shift_notes', 'staff_user_id', 'id', note.id],
]) {
  const record = await client.from(table).select(column).eq(filterColumn, id).single();
  assert.ifError(record.error);
  assert.equal((record.data as unknown as Record<string, unknown>)[column], employee.userId);
}
for (const key of ['final-timecard', 'property', 'exit-items']) {
  const done = await client.rpc('employee_offboarding', { ...offboardingArgs, p_action: 'complete', p_key: key });
  assert.ifError(done.error);
  assert.equal(done.data.history[0].items.find((item: { key: string }) => item.key === key).satisfied, true);
}
const rehire = await client.rpc('employee_offboarding', { ...offboardingArgs, p_action: 'reactivate' });
assert.ifError(rehire.error);
assert.equal(rehire.data.status, 'active');
assert.ok(rehire.data.history[0].rehiredAt);
assert.ok(rehire.data.history[0].items.every((item: { satisfied: boolean }) => item.satisfied));
assert.equal((await staleClient.from('profiles').select('id').eq('id', employee.userId)).error?.code, '42501');
const rehired = await new HostedApi(retryClient).signIn({
  agencyCode: hiringManager.agencyCode, username: employeeUsername, password: employeePassword,
});
assert.equal(rehired.userId, employee.userId);
assert.equal((await api.loadWorkspace(hiringManager)).staff.find((row) => row.id === employee.userId)?.active, true);
await retryClient.auth.signOut();
await client.auth.signOut();
console.log('PASS hosted immediate session revocation, blocked sign-in, retained records, completed offboarding, and rehire');
