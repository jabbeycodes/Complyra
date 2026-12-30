// Original Complyrer copy. Only section subjects and field requirements follow the intake reference.
export const PACKET_COPY_VERSION = 'complyrer-consents-2026-12-v2';
export const PACKET_ITEMS = [
    { key: 'participation', typeId: 'service', label: 'Participation in agency services', text: 'I choose whether the Individual may take part in the services arranged with this agency.' },
    { key: 'photograph', typeId: 'photograph', label: 'Photographs for identification and recreation', text: 'I choose whether identification and recreational photographs may be kept in the case record, including sharing an identification photograph with law enforcement during an emergency.' },
    { key: 'medications', typeId: 'medication', label: 'Prescribed medication support', text: 'I choose whether the agency may support medication administration under physician or psychiatrist orders for medical or mental health needs. Before a non-emergency medication begins, the prescriber explains its purpose and possible side effects.' },
    { key: 'emergency', typeId: 'emergency', label: 'Urgent medical assistance', text: 'I choose whether emergency medical care, including surgery when needed, may be arranged when the guardian cannot be reached.' },
    { key: 'outings', typeId: 'outings', label: 'Supported community activities', text: 'I choose whether the Individual may join activities away from home with education, support, and oversight appropriate to the activity.' },
    { key: 'law_enforcement', typeId: 'law_enforcement', label: 'Safety coordination with law enforcement', text: 'I choose whether the agency may contact police and provide relevant information when the Individual is missing or there is a safety concern.' },
    { key: 'information', typeId: 'information', label: 'Health information exchange', text: 'I choose whether the agency may exchange the listed health information with healthcare providers to keep the required medical file current and support coordinated care. This permission lasts while the agency provides residential services, subject to the review date shown. I may end it by written notice; that notice cannot reverse information already shared. I receive a copy. My choice is voluntary and does not determine treatment, payment, or eligibility.' },
    { key: 'rights', typeId: 'rights', label: 'Rights information and grievance process', text: 'I received the state Individual Rights publication and this agency\'s grievance procedure. I was offered time to read them, discuss concerns, and ask questions.' },
    { key: 'media', typeId: 'media', label: 'Public media and social media', text: 'Choose how names, event information, photographs, sound recordings, and video may be used for recreation or promotion in public settings: full permission, group photographs only, or no permission.' },
] as const;
export const HEALTH_SCOPE = ['Visit notes: specialists, urgent care, emergency department, and annual physicals', 'Mental health assessments and recommendations', 'Immunization records', 'Laboratory and other test results', 'Prescriber orders', 'Behavior reports'] as const;
export const AUTHORITY_OPTIONS = ['Self', 'Parent', 'Guardian', 'Medical Power of Attorney', 'Other'] as const;
export type PacketChoices = Record<string, string>;
export interface PacketSignature {
    printedName: string;
    authority: string;
    authorityOther: string;
    signature: string;
    witness: string;
    signedOn: string;
    accepted: boolean;
    /** Paper packets with sections: who signed each section. The fields above then repeat the first decision section. */
    sections?: SectionSignatures;
}
export interface DecisionSignature {
    printedName: string;
    authority: string;
    authorityOther: string;
    signature: string;
    witness: string;
    signedOn: string;
    /** Staff checked this section's signature, date and answers against the copy. */
    checked: boolean;
}
export interface ReceiptSignature {
    outcome: 'signed' | 'unable';
    printedName: string;
    signature: string;
    reviewedBy: string;
    /** Why the Individual could not sign; required when outcome is 'unable'. */
    reason: string;
    witness: string;
    signedOn: string;
    checked: boolean;
}
/** A booklet receipt added after its packet was filed: who added it, when, and the signed page kept as proof. */
export interface LateReceipt {
    recordedAt: string;
    recordedBy: string;
    evidenceName: string;
}
/** What screens and the printed packet draw. Never submitted or stored: it adds a late receipt to the signed record for display. */
export type DisplaySigner = PacketSignature & { lateReceipt?: LateReceipt };
/** Central wall-clock time, so a printed copy reads the same wherever it is made. */
export function packetTimestamp(iso: string): string {
    // Some runtimes put a narrow no-break space before AM/PM; PDF fonts cannot draw it.
    return new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).replace(/\u202f/g, ' ');
}
/** The one sentence that keeps a late receipt from reading as part of the original signing. */
export function lateReceiptNote(late: LateReceipt): string {
    return `Added after filing by ${late.recordedBy} on ${packetTimestamp(late.recordedAt)}. It was not part of the packet signed through the secure link. Signed page on file: ${late.evidenceName}.`;
}
export type SectionSignatures = Record<string, DecisionSignature | ReceiptSignature>;
export interface PacketSection {
    key: string;
    title: string;
    kind: 'receipt' | 'decisions';
    /** Who is expected to sign, printed on the cover sheet. */
    signedBy: string;
    text: string;
    itemKeys: readonly string[];
}
/** The sections a new packet freezes. Each one is signed on its own. */
export const PACKET_SECTIONS: readonly PacketSection[] = [
    { key: 'booklet', title: 'Rights booklet receipt', kind: 'receipt', signedBy: 'The Individual', text: 'My rights were reviewed with me in a way I understand. I received the state Individual Rights publication and had time to ask questions.', itemKeys: [] },
    { key: 'rights', title: 'Rights information and grievance process', kind: 'decisions', signedBy: 'Individual or legal decision maker, with a witness', text: '', itemKeys: ['rights'] },
    { key: 'information', title: 'Health information exchange', kind: 'decisions', signedBy: 'Individual or legal decision maker, with a witness', text: '', itemKeys: ['information'] },
    { key: 'services', title: 'Services and treatment decisions', kind: 'decisions', signedBy: 'Individual or legal decision maker, with a witness', text: '', itemKeys: ['participation', 'photograph', 'medications', 'emergency', 'outings', 'law_enforcement'] },
    { key: 'media', title: 'Public media and social media', kind: 'decisions', signedBy: 'Individual or legal decision maker, with a witness', text: '', itemKeys: ['media'] },
];
export interface PacketSnapshot {
    individualName: string;
    agencyName: string;
    signerName: string;
    effectiveOn: string;
    reviewOn: string;
    copyVersion: string;
    items: typeof PACKET_ITEMS;
    healthScope: readonly string[];
    /** Absent on packets prepared before sections were signed separately. */
    sections?: readonly PacketSection[];
}
export function emptyDecisionSignature(signedOn: string): DecisionSignature {
    return { printedName: '', authority: 'Guardian', authorityOther: '', signature: '', witness: '', signedOn, checked: false };
}
export function emptyReceiptSignature(printedName: string, signedOn: string): ReceiptSignature {
    return { outcome: 'signed', printedName, signature: '', reviewedBy: '', reason: '', witness: '', signedOn, checked: false };
}
export function isReceipt(value: DecisionSignature | ReceiptSignature | undefined): value is ReceiptSignature {
    return !!value && 'outcome' in value;
}
/** The packet-level signer for a paper packet: the first decision section, plus every section's own signature. */
export function paperSigner(sections: SectionSignatures): PacketSignature {
    const first = Object.values(sections).find(s => s && !isReceipt(s)) as DecisionSignature | undefined;
    const { printedName = '', authority = '', authorityOther = '', signature = '', witness = '', signedOn = '' } = first ?? {};
    return { printedName, authority, authorityOther, signature, witness, signedOn, accepted: Object.values(sections).every(s => s?.checked), sections };
}
/** One date for the whole packet: the latest section signature. */
export function packetSignedOn(signer: PacketSignature): string {
    return Object.values(signer.sections ?? {}).reduce((latest, s) => s.signedOn > latest ? s.signedOn : latest, signer.signedOn);
}
/** The signature that governs one item: its section's, or the packet's single signature. */
export function itemSignature(snapshot: PacketSnapshot, signer: PacketSignature, itemKey: string): Omit<DecisionSignature, 'checked'> {
    const section = snapshot.sections?.find(s => s.itemKeys.includes(itemKey));
    const own = section && signer.sections?.[section.key];
    return own && !isReceipt(own) ? own : signer;
}
function validDay(value: unknown): value is string {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value + 'T00:00:00Z'))
        && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
}
function validateSections(sections: SectionSignatures, expected: readonly PacketSection[]) {
    if (Object.keys(sections).some(key => !expected.some(s => s.key === key)))
        throw new Error('Unexpected packet section.');
    for (const section of expected) {
        const own = sections[section.key];
        const fail = (what: string) => { throw new Error(`${section.title}: ${what}`); };
        if (!own || isReceipt(own) !== (section.kind === 'receipt'))
            return fail('record this section’s signature.');
        const need = (field: string, what: string) => { if (!(own as unknown as Record<string, unknown>)[field]?.toString().trim()) fail(what); };
        need('printedName', 'enter the printed name.');
        if (isReceipt(own)) {
            if (own.outcome === 'signed')
                need('signature', 'enter the signature shown on the page.');
            else if (own.outcome === 'unable') {
                need('reason', 'give the reason the Individual could not sign.');
                need('witness', 'enter the witness.');
            }
            else
                fail('record whether the Individual signed.');
            need('reviewedBy', 'enter who reviewed the rights.');
        }
        else {
            need('signature', 'enter the signature shown on the page.');
            need('witness', 'enter the witness.');
            if (!(AUTHORITY_OPTIONS as readonly string[]).includes(own.authority) || (own.authority === 'Other' && !own.authorityOther?.trim()))
                fail('state the signer’s legal authority.');
        }
        if (!validDay(own.signedOn))
            fail('use a valid signing date.');
        if (own.checked !== true)
            fail('check this section against the signed copy.');
        if (Object.values(own).some(v => typeof v === 'string' && v.length > 500))
            fail('keep signature fields within 500 characters.');
    }
}
/**
 * The booklet receipt on its own: the same rules validateSections applies
 * to the receipt section, for a receipt recorded after a packet has filed
 * (the secure link can never collect it). Date bounds (not future, not
 * after the review date) are enforced by the caller and the database,
 * exactly as for a paper filing.
 */
export function validatePacketReceipt(receipt: ReceiptSignature, snapshot?: Pick<PacketSnapshot, 'sections'>) {
    const section = snapshot?.sections?.find(s => s.kind === 'receipt');
    const title = section?.title ?? 'Rights booklet receipt';
    const fail = (what: string) => { throw new Error(`${title}: ${what}`); };
    if (!receipt || typeof receipt !== 'object' || !('outcome' in receipt))
        return fail('record whether the Individual signed.');
    const need = (field: string, what: string) => { if (!receipt[field as keyof ReceiptSignature]?.toString().trim()) fail(what); };
    need('printedName', 'enter the printed name.');
    if (receipt.outcome === 'signed')
        need('signature', 'enter the signature shown on the page.');
    else if (receipt.outcome === 'unable') {
        need('reason', 'give the reason the Individual could not sign.');
        need('witness', 'enter the witness.');
    }
    else
        fail('record whether the Individual signed.');
    need('reviewedBy', 'enter who reviewed the rights.');
    if (!validDay(receipt.signedOn))
        fail('use a valid signing date.');
    if (receipt.checked !== true)
        fail('check this section against the signed copy.');
    if (Object.values(receipt).some(v => typeof v === 'string' && v.length > 500))
        fail('keep signature fields within 500 characters.');
}

/**
 * Paper copies of a sectioned packet need every section's own signature.
 * The secure link takes one signature for the decision sections and can
 * never stand in for a section signed on paper. Packets without sections
 * keep their single signature on both routes.
 */
export function validatePacketSubmission(choices: PacketChoices, signer: PacketSignature, snapshot?: Pick<PacketSnapshot, 'items' | 'sections'>, route: 'paper' | 'link' = 'link') {
    const items = snapshot?.items ?? PACKET_ITEMS;
    for (const item of items) {
        const allowed = item.key === 'media' ? ['full', 'group', 'none'] : ['yes', 'no'];
        if (!allowed.includes(choices[item.key]))
            throw new Error(`Choose an answer for ${item.label}.`);
    }
    if (Object.keys(choices).length !== items.length)
        throw new Error('Unexpected packet choices.');
    if (snapshot?.sections && route === 'paper') {
        if (!signer.sections)
            throw new Error('Record who signed each section.');
        validateSections(signer.sections, snapshot.sections);
    }
    else if (signer.sections)
        throw new Error('This packet takes one signature here.');
    if (!signer.printedName?.trim() || !signer.signature?.trim() || !signer.witness?.trim() || !signer.accepted)
        throw new Error('Complete the signer, signature, witness, and signing agreement.');
    if (!(AUTHORITY_OPTIONS as readonly string[]).includes(signer.authority) || (signer.authority === 'Other' && !signer.authorityOther?.trim()))
        throw new Error('State the signer’s legal authority.');
    if (!validDay(signer.signedOn))
        throw new Error('Use a valid signing date.');
    for (const text of [signer.printedName, signer.authorityOther, signer.signature, signer.witness])
        if (text.length > 500)
            throw new Error('Keep signature fields within 500 characters.');
}
