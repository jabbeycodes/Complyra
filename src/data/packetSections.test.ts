import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { LocalApi, MemoryStore } from './localApi';
import { HostedApi } from './hostedApi';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SessionUser } from './types';
import { createEvergreenSeed } from './seed';
import { centralTodayIso } from './menuRecords';
import { todayStamp } from './status';
import * as P from './consentPackets';
import { buildConsentPacketPdf } from '../pdf/consentPacketPdf';

/**
 * A packet is one document whose sections are signed separately. The
 * sections are frozen into the packet's snapshot; a packet prepared before
 * sections existed has none and keeps its single signature.
 */
const choices: P.PacketChoices = Object.fromEntries(P.PACKET_ITEMS.map(i => [i.key, i.key === 'media' ? 'group' : 'yes']));
const sign = (patch = {}) => ({ printedName: 'Jordan Lee', authority: 'Guardian', authorityOther: '', signature: 'Jordan Lee', witness: 'Taylor Witness', signedOn: todayStamp(), checked: true, ...patch });
const receipt = (patch = {}) => ({ outcome: 'signed', printedName: 'Ellis Hart', signature: 'Ellis Hart', reviewedBy: 'James Wilson', reason: '', witness: '', signedOn: todayStamp(), checked: true, ...patch });
const sections = (patch: Record<string, unknown> = {}) => ({ booklet: receipt(), rights: sign(), information: sign(), services: sign(), media: sign(), ...patch }) as unknown as P.SectionSignatures;
const single = (): P.PacketSignature => ({ printedName: 'Jordan Lee', authority: 'Guardian', authorityOther: '', signature: 'Jordan Lee', witness: 'Taylor Witness', signedOn: todayStamp(), accepted: true });
const paper = (s = sections()) => P.paperSigner(s);
const page = (name = 'Booklet receipt.png') => new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], name, { type: 'image/png' });
async function setup() {
    const db = createEvergreenSeed();
    const store = new MemoryStore(db);
    const api = new LocalApi(store);
    const hm = db.memberships.find(m => m.roleKey === 'house_manager')!;
    store.sessionUserId = hm.userId;
    const person = db.individuals.find(p => p.siteId === hm.siteId)!;
    const id = await api.createConsentPacket({ individualId: person.id, signerName: 'Jordan Lee', effectiveOn: centralTodayIso(), reviewOn: '2099-12-31', outstandingAfterDays: 7 });
    await api.generateConsentPacket(id);
    const packet = db.consentPackets!.find(p => p.id === id)!;
    const file = new File([buildConsentPacketPdf(packet.snapshot).output('arraybuffer')], 'scan.pdf', { type: 'application/pdf' });
    return { db, store, api, id, packet, file };
}
const recordFor = (f: Awaited<ReturnType<typeof setup>>, typeId: string) => f.db.consents!.find(r => r.packetId === f.id && r.typeId === typeId)!;

test('a new packet freezes five sections and every item belongs to exactly one', async () => {
    const f = await setup();
    assert.deepEqual(f.packet.snapshot.sections!.map(s => s.key), ['booklet', 'rights', 'information', 'services', 'media']);
    assert.deepEqual(f.packet.snapshot.sections!.flatMap(s => s.itemKeys).sort(), P.PACKET_ITEMS.map(i => i.key as string).sort());
});
test('paper filing keeps each section signer, authority and date on its own consents', async () => {
    const f = await setup();
    const s = sections({ media: sign({ printedName: 'Ellis Hart', signature: 'Ellis Hart', authority: 'Self', signedOn: '2026-11-01' }) });
    await f.api.filePaperConsentPacket(f.id, choices, paper(s), f.file);
    assert.equal(f.packet.status, 'filed');
    assert.deepEqual(f.packet.signer!.sections, s);
    const media = recordFor(f, 'media');
    assert.deepEqual([media.giver, media.giverName, media.relationship, media.signedOn], ['individual', 'Ellis Hart', 'Self', '2026-11-01']);
    const service = recordFor(f, 'service');
    assert.deepEqual([service.giver, service.giverName, service.signedOn], ['guardian', 'Jordan Lee', todayStamp()]);
});
test('every section must be signed and checked, and the error names the section', async () => {
    const f = await setup();
    const rejects = (s: P.SectionSignatures, re: RegExp) => assert.rejects(() => f.api.filePaperConsentPacket(f.id, choices, paper(s), f.file), re);
    await rejects(sections({ media: undefined }), /Public media/);
    await rejects(sections({ information: sign({ signature: ' ' }) }), /Health information.*signature/);
    await rejects(sections({ services: sign({ witness: '' }) }), /Services and treatment.*witness/);
    await rejects(sections({ rights: sign({ checked: false }) }), /Rights.*check/i);
    await rejects(sections({ services: sign({ signedOn: '2026-02-30' }) }), /Services and treatment.*date/);
    await rejects(sections({ services: sign({ signedOn: '2999-01-01' }) }), /future/);
    await rejects(sections({ rights: sign({ authority: 'Other' }) }), /Rights.*authority/);
    await rejects(sections({ extra: sign() }), /Unexpected/);
    assert.equal(f.packet.status, 'generated');
    assert.equal(f.db.consents!.some(r => r.packetId === f.id), false);
});
test('paper filing of a sectioned packet refuses one signature for everything', async () => {
    const f = await setup();
    await assert.rejects(() => f.api.filePaperConsentPacket(f.id, choices, single(), f.file), /each section/i);
});
test('booklet receipt: signed needs reviewer and signature; unable needs reason and witness', async () => {
    const f = await setup();
    const rejects = (r: unknown, re: RegExp) => assert.rejects(() => f.api.filePaperConsentPacket(f.id, choices, paper(sections({ booklet: r })), f.file), re);
    await rejects(receipt({ reviewedBy: '' }), /reviewed/);
    await rejects(receipt({ signature: '' }), /signature/);
    await rejects(receipt({ outcome: 'unable', signature: '', witness: 'W' }), /reason/);
    await rejects(receipt({ outcome: 'unable', signature: '', reason: 'Physical limitation' }), /witness/);
    await f.api.filePaperConsentPacket(f.id, choices, paper(sections({ booklet: receipt({ outcome: 'unable', signature: '', reason: 'Physical limitation', witness: 'Taylor Witness' }) })), f.file);
    assert.equal(f.packet.status, 'filed');
});
test('the packet date is the latest section signature', () => {
    assert.equal(P.packetSignedOn(paper(sections({ media: sign({ signedOn: '2026-11-03' }), booklet: receipt({ signedOn: '2026-11-01' }), rights: sign({ signedOn: '2026-11-02' }), information: sign({ signedOn: '2026-11-02' }), services: sign({ signedOn: '2026-11-02' }) }))), '2026-11-03');
    assert.equal(P.packetSignedOn({ ...single(), signedOn: '2026-11-04' }), '2026-11-04');
});
test('the secure link still takes one signature and never claims the Individual booklet receipt', async () => {
    const f = await setup();
    const token = await f.api.sendConsentPacket(f.id, 7);
    f.store.sessionUserId = null;
    const evidence = await f.api.signConsentPacket(token, choices, single());
    assert.equal(f.packet.signer!.sections, undefined);
    assert.equal(f.db.consents!.filter(r => r.packetId === f.id).length, 9);
    assert.ok(atob(evidence.base64).includes('Not collected through the secure link'));
});
test('a forged section list is refused on the secure link', async () => {
    const f = await setup();
    const token = await f.api.sendConsentPacket(f.id, 7);
    await assert.rejects(() => f.api.signConsentPacket(token, choices, paper()), /each section|one signature/i);
});
test('a packet prepared before sections keeps its single signature', async () => {
    const f = await setup();
    delete (f.packet.snapshot as { sections?: unknown }).sections;
    await f.api.filePaperConsentPacket(f.id, choices, single(), f.file);
    assert.equal(recordFor(f, 'media').giverName, 'Jordan Lee');
});
test('print: cover list, name and section on every page, page count, one signature block per section', async () => {
    const f = await setup();
    const pdf = buildConsentPacketPdf(f.packet.snapshot);
    const pages = (pdf as unknown as { internal: { pages: string[][] } }).internal.pages.slice(1).map(p => p.join('\n'));
    assert.ok(pages[0].includes('What to sign'));
    assert.ok(pages[0].includes('Return'));
    pages.forEach((page, i) => {
        assert.ok(page.includes(f.packet.snapshot.individualName), `name on page ${i + 1}`);
        assert.ok(page.includes(`Page ${i + 1} of ${pages.length}`));
        if (i > 0) assert.match(page, /Section \d of 5/);
    });
    const all = pages.join('\n');
    assert.equal(all.split('(Signatures)').length - 1, 4);
    assert.equal(all.split("(Individual's receipt)").length - 1, 1);
    assert.ok(all.includes('unable to sign'));
});
test('print: an answer row always sits on the page of its own paragraph, and no signature stands alone', async () => {
    const f = await setup();
    // Long wording is where page breaks land badly.
    for (const repeat of [1, 2, 3]) {
        const snapshot = { ...f.packet.snapshot, items: f.packet.snapshot.items.map(i => ({ ...i, text: Array(repeat).fill(i.text).join(' ') + ` END-${i.key}` })) } as unknown as P.PacketSnapshot;
        const pdf = buildConsentPacketPdf(snapshot);
        const pages = (pdf as unknown as { internal: { pages: string[][] } }).internal.pages.slice(1).map(p => p.join('\n'));
        for (const page of pages) {
            const ends = page.match(/END-(?!media)\w+/g)?.length ?? 0;
            assert.equal(page.match(/\(Yes\)/g)?.length ?? 0, ends, `answers match paragraphs (x${repeat})`);
            if (page.includes('(Signatures)')) assert.ok(/END-\w+/.test(page), 'signature shares a page with an item');
        }
    }
});
test('print: filed packets show each section signer', () => {
    return setup().then(f => {
        const s = sections({ media: sign({ printedName: 'Riley Media', signature: 'Riley Media' }), booklet: receipt({ outcome: 'unable', signature: '', reason: 'Declined to hold a pen', witness: 'Casey Witness' }) });
        const out = buildConsentPacketPdf(f.packet.snapshot, choices, paper(s)).output();
        for (const t of ['Jordan Lee', 'Riley Media', 'Declined to hold a pen', 'Casey Witness', 'James Wilson']) assert.ok(out.includes(t), t);
    });
});
const pagesOf = (pdf: unknown) => (pdf as { internal: { pages: string[][] } }).internal.pages.slice(1).map(p => p.join('\n'));
const size = (pdf: ReturnType<typeof buildConsentPacketPdf>) => [Math.round(pdf.internal.pageSize.getWidth() * 10) / 10, Math.round(pdf.internal.pageSize.getHeight() * 10) / 10];
test('print: pages are US Letter, in the browser and in the signing function', async () => {
    const f = await setup();
    assert.deepEqual(size(buildConsentPacketPdf(f.packet.snapshot)), [215.9, 279.4]);
    assert.match(readFileSync('supabase/functions/consent-signing/index.ts', 'utf8'), /new jsPDF\(PACKET_PAGE\)/);
    // Nothing is drawn off the sheet or over the footer.
    for (const page of pagesOf(buildConsentPacketPdf(f.packet.snapshot)))
        for (const [, x, y] of page.matchAll(/([\d.]+) ([\d.]+) Td/g))
            assert.ok(Number(x) >= 36 && Number(x) <= 612 - 36 && Number(y) >= 18 && Number(y) <= 792 - 18, `text at ${x},${y}`);
});
test('print: each standard section, with all its answers and signatures, is one page', async () => {
    const f = await setup();
    for (const pdf of [buildConsentPacketPdf(f.packet.snapshot), buildConsentPacketPdf(f.packet.snapshot, choices, paper())])
        assert.equal(pagesOf(pdf).length, 6);
});
test('print: wording too long for one page flows on without an empty page', async () => {
    const f = await setup();
    const snapshot = { ...f.packet.snapshot, items: f.packet.snapshot.items.map(i => ({ ...i, text: Array(14).fill(i.text).join(' ') })) } as unknown as P.PacketSnapshot;
    // Every page after the cover carries more than its header, heading and footer.
    for (const page of pagesOf(buildConsentPacketPdf(snapshot)).slice(1)) assert.ok((page.match(/ Tj/g)?.length ?? 0) > 7);
});
test('print: the signer dates their own signature, beside it', async () => {
    const f = await setup();
    const page = pagesOf(buildConsentPacketPdf(f.packet.snapshot))[2];
    const y = (label: string) => Number(page.match(new RegExp(`([\\d.]+) Td\\s*\\(${label}\\) Tj`))?.[1]);
    assert.equal(y('Date'), y('Signature'));
    assert.equal(page.split('(Date)').length - 1, 1);
});
test('print: completed copies read as words and dates', async () => {
    const f = await setup();
    const s = sections({ rights: sign({ signedOn: '2026-11-03' }), booklet: receipt({ signedOn: '2026-11-02' }) });
    const out = buildConsentPacketPdf(f.packet.snapshot, choices, paper(s)).output();
    for (const t of ['Recorded choice: Yes', 'Recorded choice: Group photographs only', 'Nov 3, 2026', 'Nov 2, 2026']) assert.ok(out.includes(t), t);
    for (const t of ['Recorded choice: yes', '2026-11-03', '2026-11-02']) assert.ok(!out.includes(t), t);
});
test('print: the cover says when the Individual was unable to sign', async () => {
    const f = await setup();
    const s = sections({ booklet: receipt({ outcome: 'unable', signature: '', reason: 'Physical limitation', witness: 'Casey Witness' }) });
    const cover = pagesOf(buildConsentPacketPdf(f.packet.snapshot, choices, paper(s)))[0];
    assert.ok(cover.includes('Individual unable to sign'));
    assert.ok(!cover.includes('(Signed by: The Individual)'));
});
test('print: long recorded values are never cut off', async () => {
    const f = await setup();
    const reason = 'Reason words that keep going '.repeat(15) + 'LASTWORD';
    const name = 'Alexandria Montgomery-Featherstonehaugh of the Greater Saint Louis Guardianship Office ENDNAME';
    const s = sections({ booklet: receipt({ outcome: 'unable', signature: '', reason, witness: 'W' }), rights: sign({ printedName: name, signature: name }) });
    const out = buildConsentPacketPdf(f.packet.snapshot, choices, paper(s)).output();
    assert.ok(out.includes('LASTWORD'));
    assert.ok(out.split('ENDNAME').length - 1 >= 2);
});
test('receipt state: the link files pending, paper files recorded, a pre-section packet owes none', async () => {
    const linked = await setup();
    assert.equal(P.packetRightsReceiptStatus(linked.packet), 'pending');
    assert.equal(P.packetReceiptPending(linked.packet), false);
    const token = await linked.api.sendConsentPacket(linked.id, 7);
    linked.store.sessionUserId = null;
    await linked.api.signConsentPacket(token, choices, single());
    assert.equal(linked.packet.status, 'filed');
    assert.equal(P.packetRightsReceiptStatus(linked.packet), 'pending');
    assert.equal(P.packetReceiptPending(linked.packet), true);
    const papered = await setup();
    await papered.api.filePaperConsentPacket(papered.id, choices, paper(), papered.file);
    assert.equal(P.packetRightsReceiptStatus(papered.packet), 'recorded');
    assert.equal(P.packetReceiptPending(papered.packet), false);
    const legacy = await setup();
    delete (legacy.packet.snapshot as { sections?: unknown }).sections;
    await legacy.api.filePaperConsentPacket(legacy.id, choices, single(), legacy.file);
    assert.equal(P.packetRightsReceiptStatus(legacy.packet), 'not_required');
    assert.equal(P.packetReceiptPending(legacy.packet), false);
});
test('recording the booklet receipt after link filing completes the packet, once', async () => {
    const f = await setup();
    const hm = f.db.memberships.find(m => m.roleKey === 'house_manager')!;
    await assert.rejects(() => f.api.recordConsentPacketRightsReceipt(f.id, receipt() as P.ReceiptSignature, page()), /not yet signed/);
    const token = await f.api.sendConsentPacket(f.id, 7);
    f.store.sessionUserId = null;
    await f.api.signConsentPacket(token, choices, single());
    f.store.sessionUserId = hm.userId;
    const rejects = (r: unknown, re: RegExp) => assert.rejects(() => f.api.recordConsentPacketRightsReceipt(f.id, r as P.ReceiptSignature, page()), re);
    await rejects(receipt({ reviewedBy: '' }), /reviewed/);
    await rejects(receipt({ signature: '' }), /signature/);
    await rejects(receipt({ outcome: 'unable', signature: '', witness: 'W' }), /reason/);
    await rejects(receipt({ outcome: 'unable', signature: '', reason: 'Physical limitation' }), /witness/);
    await rejects(receipt({ checked: false }), /check/);
    await rejects(receipt({ signedOn: '2999-01-01' }), /future/);
    assert.equal(P.packetRightsReceiptStatus(f.packet), 'pending');
    await f.api.recordConsentPacketRightsReceipt(f.id, receipt({ outcome: 'unable', signature: '', reason: 'Physical limitation', witness: 'Taylor Witness' }) as P.ReceiptSignature, page());
    assert.equal(P.packetRightsReceiptStatus(f.packet), 'recorded');
    assert.equal(P.packetReceiptPending(f.packet), false);
    assert.equal(f.packet.rightsReceipt?.outcome, 'unable');
    assert.ok(f.db.consentPacketAudit!.some(a => a.packetId === f.id && a.event === 'rights_receipt_recorded'));
    // The signed record itself is untouched by the correction.
    assert.equal(f.packet.signer!.sections, undefined);
    await rejects(receipt(), /already recorded/);
});
test('a paper filing already holds the receipt, and the printed packet shows a recorded one', async () => {
    const f = await setup();
    const token = await f.api.sendConsentPacket(f.id, 7);
    f.store.sessionUserId = null;
    await f.api.signConsentPacket(token, choices, single());
    const before = buildConsentPacketPdf(f.packet.snapshot, choices, P.packetDisplaySigner(f.packet)).output();
    assert.ok(before.includes('Not collected through the secure link'));
    const hm = f.db.memberships.find(m => m.roleKey === 'house_manager')!;
    f.store.sessionUserId = hm.userId;
    await f.api.recordConsentPacketRightsReceipt(f.id, receipt() as P.ReceiptSignature, page());
    const after = buildConsentPacketPdf(f.packet.snapshot, choices, P.packetDisplaySigner(f.packet)).output();
    assert.ok(!after.includes('Not collected through the secure link'));
    assert.ok(after.includes('Ellis Hart'));
    const papered = await setup();
    await papered.api.filePaperConsentPacket(papered.id, choices, paper(), papered.file);
    await assert.rejects(() => papered.api.recordConsentPacketRightsReceipt(papered.id, receipt() as P.ReceiptSignature, page()), /already recorded/);
});
test('a late receipt keeps its signed page, apart from the link filing, and names who added it', async () => {
    const f = await setup();
    const hm = f.db.memberships.find(m => m.roleKey === 'house_manager')!;
    const manager = f.db.profiles.find(p => p.id === hm.userId)!.fullName;
    const token = await f.api.sendConsentPacket(f.id, 7);
    f.store.sessionUserId = null;
    await f.api.signConsentPacket(token, choices, single());
    f.store.sessionUserId = hm.userId;
    const filed = await f.api.getConsentPacketEvidence(f.id);
    await assert.rejects(() => f.api.getConsentPacketReceiptEvidence(f.id), /No signed receipt page/);
    await assert.rejects(() => f.api.recordConsentPacketRightsReceipt(f.id, receipt() as P.ReceiptSignature, new File(['not a picture'], 'x.png', { type: 'image/png' })), /match its file type/);
    assert.equal(P.packetRightsReceiptStatus(f.packet), 'pending');
    await f.api.recordConsentPacketRightsReceipt(f.id, receipt() as P.ReceiptSignature, page());
    const kept = await f.api.getConsentPacketReceiptEvidence(f.id);
    assert.deepEqual([kept.name, kept.mime, atob(kept.base64).slice(1, 4)], ['Booklet receipt.png', 'image/png', 'PNG']);
    // A second attempt changes neither the page nor the link filing's evidence.
    await assert.rejects(() => f.api.recordConsentPacketRightsReceipt(f.id, receipt() as P.ReceiptSignature, page('Other.png')), /already recorded/);
    assert.equal((await f.api.getConsentPacketReceiptEvidence(f.id)).name, 'Booklet receipt.png');
    assert.deepEqual(await f.api.getConsentPacketEvidence(f.id), filed);
    const [packet] = (await f.api.listConsentPackets()).filter(p => p.id === f.id);
    const entry = (event: string) => P.packetAuditActor(packet, packet.audit!.find(a => a.event === event)!);
    assert.equal(entry('rights_receipt_recorded'), `recorded by ${manager}`);
    assert.equal(entry('signed'), 'Jordan Lee; Guardian');
});
test('print: a late receipt says who added it and when; one signed with the packet does not', async () => {
    const f = await setup();
    const filed = { ...f.packet, status: 'filed' as const, signer: single(), choices, rightsReceipt: receipt() as P.ReceiptSignature,
        rightsReceiptRecordedAt: '2026-12-02T15:05:00Z', rightsReceiptRecordedBy: 'Morgan Manager', rightsReceiptEvidenceName: 'Booklet receipt.png' };
    const text = (page: string) => [...page.matchAll(/\(((?:[^()\\]|\\.)*)\) Tj/g)].map(m => m[1]).join(' ');
    const [cover, booklet] = pagesOf(buildConsentPacketPdf(f.packet.snapshot, choices, P.packetDisplaySigner(filed))).map(text);
    assert.match(cover, /Added after filing, Dec 2, 2026, 9:05 AM CST/);
    assert.match(booklet, /Added after filing by Morgan Manager on Dec 2, 2026, 9:05 AM CST\. It was not part of the packet signed through the secure link\. Signed page on file: Booklet receipt\.png\./);
    assert.ok(!buildConsentPacketPdf(f.packet.snapshot, choices, paper()).output().includes('Added after filing'));
});
test('print: adding the booklet receipt later leaves the link-signed sections shown as signed', async () => {
    const f = await setup();
    const filed = { ...f.packet, status: 'filed' as const, signer: single(), choices };
    const ticks = (packet: P.ConsentPacket) => {
        const pages = pagesOf(buildConsentPacketPdf(f.packet.snapshot, choices, P.packetDisplaySigner(packet)));
        // A tick is two short strokes; a rule or a box is not drawn this way on the cover.
        const strokes = [...pages[0].matchAll(/([\d.]+) ([\d.]+) m\s+([\d.]+) ([\d.]+) l/g)].filter(m => Math.abs(Number(m[1]) - Number(m[3])) < 8 && m[2] !== m[4]);
        return { ticked: strokes.length / 2, confirmed: pages.at(-1)!.includes('The signer confirmed these choices') };
    };
    assert.deepEqual(ticks(filed), { ticked: 4, confirmed: true });
    assert.deepEqual(ticks({ ...filed, rightsReceipt: receipt() as P.ReceiptSignature, rightsReceiptRecordedAt: '2026-12-02T15:05:00Z', rightsReceiptRecordedBy: 'Morgan Manager', rightsReceiptEvidenceName: 'x.png' }), { ticked: 5, confirmed: true });
});
test('the migration freezes exactly the content the app uses', () => {
    const dir = 'supabase/migrations';
    const file = readdirSync(dir).sort().reverse().find(n => /function private\.packet_content\(/.test(readFileSync(`${dir}/${n}`, 'utf8')))!;
    const json = JSON.parse(readFileSync(`${dir}/${file}`, 'utf8').match(/\$copy\$([\s\S]*?)\$copy\$/)![1]);
    assert.deepEqual(json, JSON.parse(JSON.stringify({ items: P.PACKET_ITEMS, healthScope: P.HEALTH_SCOPE, copyVersion: P.PACKET_COPY_VERSION, sections: P.PACKET_SECTIONS })));
});

function hostedPackets(answer: (columns: string) => { data: unknown; error: { code?: string; message: string } | null }) {
  const asked: string[] = [];
  const from = () => ({ select: (columns: string) => { asked.push(columns); return { eq: async () => answer(columns) }; } });
  const api = new HostedApi({ from } as unknown as SupabaseClient);
  (api as unknown as { requireSession: () => Promise<SessionUser> }).requireSession = async () => ({ agencyId: 'a', roleKey: 'house_manager' }) as SessionUser;
  return { api, asked };
}
const linkFiled = { id: 'p1', status: 'filed', snapshot: { sections: P.PACKET_SECTIONS }, signer: { printedName: 'Signer' }, consent_packet_audit: [] };

test('hosted: a recorded receipt arrives as one embedded object and completes the packet', async () => {
  // consent_packet_receipts is keyed by packet_id: PostgREST embeds an object, or null.
  const receipt = { ...P.emptyReceiptSignature('Individual One', '2026-12-01'), signature: 'Individual One', reviewedBy: 'Staff One', checked: true };
  const { api } = hostedPackets(() => ({ data: [
    { ...linkFiled, consent_packet_receipts: { receipt, recorded_at: '2026-12-02T15:00:00Z', recorded_by_name: 'Morgan Manager', evidence_name: 'Booklet receipt.png' } },
    { ...linkFiled, id: 'p2', consent_packet_receipts: null },
  ], error: null }));
  const [recorded, pending] = await api.listConsentPackets();
  assert.equal(P.packetRightsReceiptStatus(recorded), 'recorded');
  assert.equal(recorded.rightsReceiptRecordedAt, '2026-12-02T15:00:00Z');
  assert.deepEqual(P.packetDisplaySigner(recorded)!.lateReceipt, { recordedAt: '2026-12-02T15:00:00Z', recordedBy: 'Morgan Manager', evidenceName: 'Booklet receipt.png' });
  assert.equal(P.packetRightsReceiptStatus(pending), 'pending');
});

test('hosted: packets still load before the receipt migration lands, and other failures still show', async () => {
  const early = hostedPackets((columns) => columns.includes('consent_packet_receipts')
    ? { data: null, error: { code: 'PGRST200', message: "Could not find a relationship between 'consent_packets' and 'consent_packet_receipts' in the schema cache" } }
    : { data: [linkFiled], error: null });
  assert.equal(P.packetReceiptPending((await early.api.listConsentPackets())[0]), true);
  assert.equal(early.asked.length, 2);
  const down = hostedPackets(() => ({ data: null, error: { code: '500', message: 'offline' } }));
  await assert.rejects(() => down.api.listConsentPackets());
  assert.equal(down.asked.length, 1);
});

test('hosted: recording a receipt sends its signed page with it', async () => {
  const sent: [string, Record<string, unknown>][] = [];
  const api = new HostedApi({ rpc: async (name: string, args: Record<string, unknown>) => { sent.push([name, args]); return { data: null, error: null }; } } as unknown as SupabaseClient);
  (api as unknown as { requireSession: () => Promise<SessionUser> }).requireSession = async () => ({ agencyId: 'a', roleKey: 'house_manager' }) as SessionUser;
  await api.recordConsentPacketRightsReceipt('p1', receipt() as P.ReceiptSignature, page());
  assert.deepEqual(sent, [['record_consent_packet_rights_receipt', { p_id: 'p1', p_receipt: receipt(), p_evidence: { name: 'Booklet receipt.png', mime: 'image/png', base64: 'iVBORw0KGgo=' } }]]);
});
