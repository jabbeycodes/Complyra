import { todayStamp } from './status';
import type { ConsentType } from './consents';
export { PACKET_ITEMS, PACKET_SECTIONS, PACKET_COPY_VERSION, AUTHORITY_OPTIONS, HEALTH_SCOPE, validatePacketSubmission, validatePacketReceipt, emptyDecisionSignature, emptyReceiptSignature, isReceipt, paperSigner, packetSignedOn, itemSignature, lateReceiptNote } from '../../supabase/functions/_shared/consentPacketContent';
export type { PacketSignature, PacketChoices, PacketSnapshot, PacketSection, SectionSignatures, DecisionSignature, ReceiptSignature, LateReceipt, DisplaySigner } from '../../supabase/functions/_shared/consentPacketContent';
import { isReceipt } from '../../supabase/functions/_shared/consentPacketContent';
import type { PacketSnapshot, PacketSignature, PacketChoices, ReceiptSignature, DisplaySigner } from '../../supabase/functions/_shared/consentPacketContent';
export interface ConsentPacket {
    audit?: {
        event: string;
        at: string;
        signerName?: string;
        authority?: string;
    }[];
    id: string;
    agencyId: string;
    individualId: string;
    createdBy: string;
    createdAt: string;
    snapshot: PacketSnapshot;
    status: 'draft' | 'generated' | 'sent' | 'signed' | 'filed';
    generatedAt: string | null;
    sentAt: string | null;
    openedAt: string | null;
    signedAt: string | null;
    filedAt: string | null;
    linkExpiresAt: string | null;
    outstandingAfterDays: number;
    choices: PacketChoices | null;
    signer: PacketSignature | null;
    evidenceName: string | null;
    /** Booklet receipt recorded after filing (the secure link cannot collect it). */
    rightsReceipt?: ReceiptSignature | null;
    rightsReceiptRecordedAt?: string | null;
    rightsReceiptRecordedBy?: string | null;
    /** The signed receipt page, kept apart from the link filing's own evidence. */
    rightsReceiptEvidenceName?: string | null;
}
export interface PacketCreateInput {
    individualId: string;
    signerName: string;
    effectiveOn: string;
    reviewOn: string;
    outstandingAfterDays: number;
}
export interface PacketPublicView {
    id: string;
    snapshot: PacketSnapshot;
}
export interface PacketEvidence {
    name: string;
    mime: string;
    base64: string;
}
export function packetStatus(packet: ConsentPacket, now = new Date()) {
    if (packet.status === 'sent' && packet.linkExpiresAt && new Date(packet.linkExpiresAt) <= now)
        return 'expired';
    return packet.status;
}
export type PacketRightsReceiptStatus = 'recorded' | 'pending' | 'not_required';
/**
 * Where the packet's Rights booklet receipt stands — the same answer the
 * database's private.packet_rights_receipt_status gives. A sectioned
 * packet filed through the secure link is 'pending': the link cannot
 * collect the receipt, so the packet is not complete until a manager
 * records the receipt from the paper copy.
 */
export function packetRightsReceiptStatus(packet: ConsentPacket): PacketRightsReceiptStatus {
    const section = packet.snapshot?.sections?.find(s => s.kind === 'receipt');
    if (!section)
        return 'not_required';
    const own = packet.signer?.sections?.[section.key];
    if (isReceipt(own) && (own.outcome === 'signed' || own.outcome === 'unable'))
        return 'recorded';
    if (packet.rightsReceipt)
        return 'recorded';
    return 'pending';
}
/** A filed packet still missing its booklet receipt: corrective action required. */
export function packetReceiptPending(packet: ConsentPacket): boolean {
    return packet.status === 'filed' && packetRightsReceiptStatus(packet) === 'pending';
}
/** The signer as displays and the packet PDF should present it: a receipt recorded after filing fills its section, marked as added later. */
export function packetDisplaySigner(packet: ConsentPacket): DisplaySigner | null {
    if (!packet.signer || !packet.rightsReceipt)
        return packet.signer;
    const key = packet.snapshot?.sections?.find(s => s.kind === 'receipt')?.key;
    if (!key || isReceipt(packet.signer.sections?.[key]))
        return packet.signer;
    return { ...packet.signer, sections: { ...(packet.signer.sections ?? {}), [key]: packet.rightsReceipt },
        lateReceipt: { recordedAt: packet.rightsReceiptRecordedAt ?? '', recordedBy: packet.rightsReceiptRecordedBy ?? '', evidenceName: packet.rightsReceiptEvidenceName ?? '' } };
}
/** Who an audit entry names. The packet's signer signed the packet; a manager recorded the late receipt. */
export function packetAuditActor(packet: ConsentPacket, entry: NonNullable<ConsentPacket['audit']>[number]): string {
    if (entry.event === 'rights_receipt_recorded')
        return packet.rightsReceiptRecordedBy ? `recorded by ${packet.rightsReceiptRecordedBy}` : '';
    return entry.signerName ? `${entry.signerName}; ${entry.authority ?? ''}` : '';
}
export function packetOutstanding(packet: ConsentPacket, now = new Date()) {
    return packet.status === 'sent' && !!packet.sentAt && now.getTime() >= Date.parse(packet.sentAt) + packet.outstandingAfterDays * 86400000;
}
export async function tokenHash(token: string) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
    return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
}
export function newPacketToken() { return [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join(''); }
export function assertPacketDates(input: PacketCreateInput) {
    for (const value of [input.effectiveOn, input.reviewOn])
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) !== value)
            throw new Error('Use valid packet dates.');
    if (input.reviewOn < input.effectiveOn || !input.signerName.trim() || !Number.isInteger(input.outstandingAfterDays) || input.outstandingAfterDays < 1 || input.outstandingAfterDays > 90)
        throw new Error('Specify signer, review date, and an outstanding window from 1 to 90 days.');
}
export function packetSignerDate(signedOn: string) { if (signedOn > todayStamp())
    throw new Error('Signing date cannot be in the future.'); }
export function assertPacketTypes(types: ConsentType[], itemTypes: readonly {
    typeId: string;
}[]) { if (itemTypes.some(i => !types.some(t => t.id === i.typeId)))
    throw new Error('Restore the packet consent types in agency settings.'); }
/** Founder instruction (2026-11-02): signed packet evidence uploads cap at 4 MB. */
export const PACKET_EVIDENCE_MAX_BYTES = 4 * 1024 * 1024;
export async function packetFile(file: File): Promise<PacketEvidence> {
    if (!['application/pdf', 'image/png', 'image/jpeg'].includes(file.type) || file.size > PACKET_EVIDENCE_MAX_BYTES || file.size === 0)
        throw new Error('Use a PDF, PNG, or JPEG up to 4 MB.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const valid = file.type === 'application/pdf' ? new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-' : file.type === 'image/png' ? bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71 : bytes[0] === 255 && bytes[1] === 216;
    if (!valid)
        throw new Error('The file content must match its file type.');
    let binary = '';
    for (const byte of bytes)
        binary += String.fromCharCode(byte);
    return { name: file.name, mime: file.type, base64: btoa(binary) };
}
export function evidenceBlob(evidence: PacketEvidence) { return new Blob([Uint8Array.from(atob(evidence.base64), c => c.charCodeAt(0))], { type: evidence.mime }); }
