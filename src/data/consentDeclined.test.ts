import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    DEFAULT_CONSENT_TYPES, consentAlerts, consentDisplayText, consentGaps, consentOnFile, consentStatus, consentStatusFor,
    medConsentWarningText, type ConsentRecord, type ConsentRegister,
} from './consents';
import { consentDeclinedText, consentRequirementItems, individualConsentStanding } from '../features/overview/consentCompliance';
import { consentTypeRows } from '../features/mobile/chartSections';
import { LocalApi, MemoryStore } from './localApi';
import { centralTodayIso } from './menuRecords';
import { createEvergreenSeed } from './seed';

/**
 * A recorded "No" (or "No media permission") is an answer: it is on
 * file, so it is not a gap, but it is never permission, so no surface
 * may read it as Active or Expiring soon.
 */
const TODAY = '2026-10-31';
const record = (patch: Partial<ConsentRecord> = {}): ConsentRecord => ({
    id: 'c1', typeId: 'medication', individualId: 'i1', agencyId: 'a1', covers: 'Covers text', giver: 'guardian', giverName: 'Sam Rivera',
    relationship: 'Guardian', signedOn: '2026-01-12', effectiveOn: '2026-01-12', reviewOn: '2027-01-12', supersedesId: null,
    createdBy: 'hm', createdAt: '2026-01-12T15:00:00.000Z', activatedBy: 'hm', activatedAt: '2026-01-12T15:05:00.000Z', outcome: 'no', ...patch,
});
const registerWith = (...records: ConsentRecord[]): ConsentRegister => ({
    types: DEFAULT_CONSENT_TYPES, records, revocations: [], individuals: [{ id: 'i1', agencyId: 'a1', siteId: 's1', fullName: 'Taylor' }],
});
const expiringNo = record({ reviewOn: '2026-11-10' });

test('"no" and "none" read Declined in and out of the review window; permission answers do not', () => {
    for (const outcome of ['no', 'none'])
        for (const reviewOn of ['2027-01-12', '2026-11-10']) {
            const row = record({ outcome, reviewOn });
            assert.equal(consentStatus(row, [row], [], TODAY), 'Declined');
        }
    for (const outcome of ['yes', 'full', 'group', '', undefined]) {
        const row = record({ outcome });
        assert.equal(consentStatus(row, [row], [], TODAY), 'Active', String(outcome));
    }
});
test('a declined answer that is not in force keeps its own status', () => {
    const of = (row: ConsentRecord, revoked = false) => consentStatus(row, [row], revoked ? [{ consentId: 'c1', revokedOn: '2026-02-01', revokedBy: 'n', revokedByName: 'N', reason: 'r' }] : [], TODAY);
    assert.equal(of(record({ activatedAt: null })), 'Draft');
    assert.equal(of(record({ effectiveOn: '2026-12-01' })), 'Scheduled');
    assert.equal(of(record({ reviewOn: '2026-10-30' })), 'Expired');
    assert.equal(of(record(), true), 'Revoked');
});
test('an in-force "no" is picked ahead of a later draft and an older lapsed yes', () => {
    const register = registerWith(
        record({ id: 'old', outcome: 'yes', effectiveOn: '2025-01-01', reviewOn: '2025-12-31' }),
        record(),
        record({ id: 'draft', outcome: 'yes', activatedAt: null, createdAt: '2026-10-01T15:00:00.000Z' }));
    assert.equal(consentOnFile(register, 'i1', 'medication', TODAY).row?.id, 'c1');
    const status = consentStatusFor(register, 'i1', 'medication', TODAY);
    assert.equal(status.kind, 'declined');
    assert.equal(consentDisplayText(status, 'dsp'), 'Declined');
});
test('a declined answer is not a gap, but its renewal is still flagged', () => {
    assert.equal(consentGaps(registerWith(record()), TODAY).some(g => g.type.id === 'medication'), false);
    const gap = consentGaps(registerWith(expiringNo), TODAY).find(g => g.type.id === 'medication');
    assert.equal(gap?.alert, 'expiring');
    assert.equal(gap?.status, 'Declined');
    // Same wording as the hosted sweep, which names the review window.
    assert.match(consentAlerts(registerWith(expiringNo), [], TODAY).find(a => a.entityId === 'c1')!.body, /— Expiring soon\.$/);
});
test('declined medication consent warns and states that recording is not blocked', () => {
    for (const role of ['dsp', 'house_manager'])
        assert.match(medConsentWarningText(consentStatusFor(registerWith(record()), 'i1', 'medication', TODAY), role) ?? '', /declined.*can still be recorded/i);
});
test('the score counts the answer as on file and the standing names it', () => {
    const register = registerWith(...DEFAULT_CONSENT_TYPES.map(t => record({ id: t.id, typeId: t.id, outcome: t.id === 'media' ? 'none' : 'yes' })));
    const standing = individualConsentStanding(register, 'i1', TODAY);
    assert.equal(standing.compliant, true);
    assert.deepEqual(standing.declined, ['Photo/media release']);
    assert.equal(consentDeclinedText(standing), ' Declined: Photo/media release.');
    const item = consentRequirementItems(register, new Map([['s1', 'Home']]), TODAY).find(i => i.title === 'Photo/media release');
    assert.equal(item?.status, 'Compliant');
    assert.equal(item?.evidence, 'Consent status: Declined');
});
test('phone rows never label a declined answer active', () => {
    const row = consentTypeRows(registerWith(record()), 'i1', 'dsp', TODAY).find(r => r.type.id === 'medication');
    assert.equal(row?.status, 'Declined');
    assert.equal(row?.historyLabel, 'Consent details');
});
test('a DSP still receives the declined answer', async () => {
    const db = createEvergreenSeed();
    const store = new MemoryStore(db);
    const api = new LocalApi(store);
    const hm = db.memberships.find(m => m.roleKey === 'house_manager')!;
    const person = db.individuals.find(p => p.siteId === hm.siteId)!;
    store.sessionUserId = hm.userId;
    const today = centralTodayIso();
    const id = await api.saveConsent({
        individualId: person.id, typeId: 'media', covers: 'Media choices', giver: 'guardian', giverName: 'Sam Rivera', relationship: 'Guardian',
        outcome: 'none', signedOn: today, effectiveOn: today, reviewOn: '2099-12-31', supersedesId: null,
    });
    await api.activateConsent(id);
    store.sessionUserId = db.memberships.find(m => m.roleKey === 'dsp' && m.siteId === hm.siteId)!.userId;
    assert.ok((await api.getConsents()).records.some(r => r.id === id));
});
