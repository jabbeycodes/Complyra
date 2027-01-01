/**
 * Rights & consents workspace (page audit 2026-12-01): the view model
 * behind the one-row-per-Individual coverage table. Statuses still come
 * from the shared selectors (consentStatusFor, rightsPacketStatusFor,
 * packetStatus/packetOutstanding) — this module only folds them into
 * what one row needs and maps each onto the shared StatusBadge
 * vocabulary, so no surface re-derives a verdict.
 */
import { formatDateLong } from '../../components';
import type { ComplianceStatus } from '../../data/complianceStatus';
import { plainText } from '../../data/plainText';
import { centralTodayIso } from '../../data/menuRecords';
import { consentDisplayText, consentOnFile, consentStatusFor, inReviewWindow, isConsentInForce, type ConsentRegister, type ConsentStatusResult, type ConsentType } from '../../data/consents';
import { packetOutstanding, packetStatus, type ConsentPacket } from '../../data/consentPackets';
import { consentDeclinedText, consentProblemsText, type IndividualConsentStanding } from '../overview/consentCompliance';
import { openRightsPacket, rightsPacketNeedsAttention, rightsPacketStatusFor, type RightsPacket, type RightsPacketStatus } from '../../data/rightsPackets';

export interface BadgeView {
    status: ComplianceStatus;
    label: string;
    /** Replaces the status's own hover text where that would mislead. */
    description?: string;
}

/** One consent verdict as a badge. Null while the register is unknown. */
export function consentBadge(result: ConsentStatusResult, roleKey: string): BadgeView | null {
    const text = consentDisplayText(result, roleKey);
    if (text === null) return null;
    switch (result.kind) {
        case 'current': return { status: 'compliant', label: 'Current' };
        case 'expiring': return {
            status: 'expiring',
            label: result.daysUntilReview === null ? text : result.daysUntilReview <= 0 ? 'Expires today' : `Expires in ${result.daysUntilReview} day${result.daysUntilReview === 1 ? '' : 's'}`,
        };
        // Answered "No": on file, but never permission, so never "Current".
        case 'declined': return { status: 'pending', label: 'Declined', description: 'Answered No. Permission was not given.' };
        case 'expired': return { status: 'expired', label: 'Expired' };
        case 'missing': return { status: 'missing', label: roleKey === 'dsp' ? 'None active' : 'Missing' };
        case 'revoked': return { status: 'attention', label: 'Revoked' };
        case 'draft': return { status: 'pending', label: 'Draft' };
        case 'scheduled': return { status: 'pending', label: 'Scheduled' };
        case 'superseded': return { status: 'pending', label: 'Superseded' };
        default: return null;
    }
}

/** The Rights packet verdict as a badge. Null while packets are loading. */
export function rightsBadge(status: RightsPacketStatus): BadgeView | null {
    switch (status.kind) {
        case 'unknown': return null;
        case 'signed_current': return { status: 'compliant', label: status.text };
        case 'signed_renewal_due': return { status: 'expiring', label: status.text };
        case 'signed_overdue': return { status: 'expired', label: status.text };
        case 'never_signed': return status.packet
            ? { status: 'pending', label: 'Awaiting signature' }
            : { status: 'missing', label: 'Not yet signed' };
    }
}

export interface OpenRightsView {
    packet: RightsPacket;
    title: string;
    detail: string;
    recordLabel: string;
    fileLabel: string;
}

/**
 * T834: an unsigned packet beside a signed one, in words. The signed packet is
 * the person's status; the open one is a separate record, nearly always the
 * next year's started early. Null when only one of the two exists, because
 * then the badge already says everything.
 */
export function openRightsView(packets: readonly RightsPacket[] | null, status: RightsPacketStatus): OpenRightsView | null {
    const packet = openRightsPacket(packets ?? []);
    if (!packet || !status.renewal) return null;
    const signed = status.packet;
    const renewal = Date.parse(packet.createdAt) >= Date.parse(signed.signedAt ?? signed.createdAt);
    const renewalOn = formatDateLong(status.renewal.renewalOn);
    return {
        packet,
        title: renewal ? 'Renewal started, not signed yet' : 'Another packet, not signed yet',
        detail: `Started ${formatDateLong(packet.createdAt)}${renewal ? '' : ', before the packet above was signed'}. `
            + `Waiting for ${plainText(packet.signerName)} to sign. `
            + (status.kind === 'signed_overdue'
                ? `The signed packet above was due for renewal ${renewalOn}.`
                : `The signed packet above still counts until ${renewalOn}.`),
        recordLabel: renewal ? 'Record renewal signature' : 'Record signature',
        fileLabel: renewal ? 'File signed renewal' : 'File signed paper copy',
    };
}

/**
 * Everything one person still has to sign, by name: required consents whose
 * newest version is a draft, then an open consent packet, then an open Rights
 * packet. The list row, the panel header, the record and the phone all read
 * this, so none can call a person fully current while another asks for a
 * signature. A signed version still counts while its renewal waits, so this
 * never lowers a count or a score.
 */
export function unsignedItems(input: {
    register: ConsentRegister;
    individualId: string;
    /** Null while loading, or for a role that cannot see packets. */
    rightsPackets: readonly RightsPacket[] | null;
    consentPackets: readonly ConsentPacket[] | null;
    today?: string;
}): string[] {
    const { register, individualId } = input;
    const drafts = register.types.filter(type => {
        if (!type.required) return false;
        const { row, status } = consentOnFile(register, individualId, type.id, input.today);
        // A draft made before the version in force was replaced by it.
        const since = row && isConsentInForce(status) ? row.createdAt : '';
        return register.records.some(r => r.individualId === individualId && r.typeId === type.id && !r.activatedAt && r.createdAt > since);
    }).map(type => type.label);
    const requests = openConsentPackets(input.consentPackets, individualId).length;
    const rights = openRightsPacket((input.rightsPackets ?? []).filter(p => p.individualId === individualId));
    return [
        ...drafts,
        ...(requests ? [requests === 1 ? 'Consent packet' : `Consent packets (${requests})`] : []),
        ...(rights ? ['Rights packet'] : []),
    ];
}

function openConsentPackets(packets: readonly ConsentPacket[] | null, individualId: string): ConsentPacket[] {
    return (packets ?? []).filter(p => p.individualId === individualId && p.status !== 'signed' && p.status !== 'filed');
}

/** The word after "9 of 9". "Current" is only for a full set with nothing left to sign. */
export function coverageCountWord(row: Pick<CoverageRow, 'currentCount' | 'requiredCount' | 'declined' | 'unsigned'>): string {
    if (row.declined.length) return 'answered';
    return row.unsigned.length && row.currentCount === row.requiredCount ? 'in force' : 'current';
}

/** One person's standing in a sentence, for the record on the chart and the phone. */
export function consentStandingText(standing: IndividualConsentStanding, unsigned: readonly string[], maskMissing: boolean): string {
    const verdict = standing.required === 0
        ? 'No required consent types are configured for this agency.'
        : standing.compliant
            ? `✓ Compliant — all ${standing.required} required consents are ${unsigned.length ? 'in force' : 'current'}.`
            : `Not compliant — required consents not current: ${consentProblemsText(standing, maskMissing)}.`;
    return verdict + (unsigned.length ? ` Not signed yet: ${unsigned.join(', ')}.` : '') + consentDeclinedText(standing);
}

export interface ConsentProblem {
    typeId: string;
    label: string;
    badge: BadgeView;
}

export interface CoverageRow {
    id: string;
    name: string;
    siteId: string;
    rights: RightsPacketStatus;
    /** The packet waiting for a signature, whether or not an earlier one is signed. */
    openRights: RightsPacket | null;
    rightsBadge: BadgeView | null;
    requiredCount: number;
    /** Required consents with an answer in force, declined ones included. */
    currentCount: number;
    /** Labels of required consents answered "No". */
    declined: string[];
    /** Required consents that are not current, worst first. */
    problems: ConsentProblem[];
    /** Earliest upcoming review date among current required consents and the rights packet renewal. */
    nextRenewal: string | null;
    openRequests: ConsentPacket[];
    outstandingRequests: number;
    /** What still has to be signed, by name (unsignedItems). */
    unsigned: string[];
    needsAction: boolean;
}

const SEVERITY: Record<ComplianceStatus, number> = { expired: 0, missing: 1, attention: 2, late: 3, expiring: 4, pending: 5, compliant: 6 };

export function coverageRows(input: {
    register: ConsentRegister;
    rightsPackets: RightsPacket[] | null;
    consentPackets: ConsentPacket[] | null;
    roleKey: string;
    today?: string;
    now?: Date;
}): CoverageRow[] {
    const { register, rightsPackets, consentPackets, roleKey } = input;
    const required = register.types.filter((t: ConsentType) => t.required);
    return register.individuals.map(person => {
        const mineRights = rightsPackets === null ? null : rightsPackets.filter(p => p.individualId === person.id);
        const rights = rightsPacketStatusFor(mineRights, input.today);
        const problems: ConsentProblem[] = [];
        const declined: string[] = [];
        let currentCount = 0;
        const reviewDates: string[] = [];
        for (const type of required) {
            const result = consentStatusFor(register, person.id, type.id, input.today);
            // A declined answer is settled until its review date nears;
            // then it is a renewal like any other.
            if (result.kind === 'declined') declined.push(type.label);
            const declinedDue = result.kind === 'declined' && result.row !== null && inReviewWindow(result.row, input.today ?? centralTodayIso());
            const badge = consentBadge(declinedDue ? { ...result, kind: 'expiring' } : result, roleKey);
            if (result.kind === 'current' || result.kind === 'expiring' || result.kind === 'declined') {
                currentCount += 1;
                if (result.row?.reviewOn) reviewDates.push(result.row.reviewOn);
            }
            if (badge && badge.status !== 'compliant' && (result.kind !== 'declined' || declinedDue)) problems.push({ typeId: type.id, label: type.label, badge });
        }
        if (rights.renewal) reviewDates.push(rights.renewal.renewalOn);
        problems.sort((a, b) => SEVERITY[a.badge.status] - SEVERITY[b.badge.status]);
        const openRequests = openConsentPackets(consentPackets, person.id);
        const outstandingRequests = openRequests.filter(p => packetOutstanding(p, input.now)).length;
        const nextRenewal = reviewDates.sort()[0] ?? null;
        // A required consent that is only a draft is not in force: the score
        // and the alerts already count it, so the list does too.
        const needsAction = problems.length > 0 || rightsPacketNeedsAttention(rights) || outstandingRequests > 0;
        return {
            id: person.id,
            name: person.fullName,
            siteId: person.siteId,
            rights,
            openRights: openRightsPacket(mineRights ?? []),
            rightsBadge: rightsBadge(rights),
            requiredCount: required.length,
            currentCount,
            declined,
            problems,
            nextRenewal,
            openRequests,
            outstandingRequests,
            unsigned: unsignedItems({ register, individualId: person.id, rightsPackets, consentPackets, today: input.today }),
            needsAction,
        };
    });
}

/**
 * The page's header counts (T798). Everyone is in exactly one of two groups,
 * needs action or does not, so the two always add up to the total. The old
 * line counted "fully current" on its own, which also held people whose next
 * renewal is due, and they were counted a second time under "need action".
 * They are now named as part of that group.
 */
export function coverageSummary(rows: Pick<CoverageRow, 'needsAction' | 'currentCount' | 'requiredCount' | 'rights'>[]) {
    const needing = rows.filter(r => r.needsAction);
    return {
        total: rows.length,
        noAction: rows.length - needing.length,
        needAction: needing.length,
        dueSoonOnly: needing.filter(r => r.currentCount === r.requiredCount
            && (r.rights.kind === 'signed_current' || r.rights.kind === 'signed_renewal_due')).length,
    };
}

/**
 * An overdue signature request beside a full set of consents reads as a
 * contradiction ("9 of 9", "1 overdue"). They are two different records: the
 * consents already on file, and a packet sent for signing and not returned.
 * Null when a consent is missing, because then the packet is what fixes it.
 */
export function overdueRequestNote(row: Pick<CoverageRow, 'outstandingRequests' | 'currentCount' | 'requiredCount'>): string | null {
    if (!row.outstandingRequests || !row.requiredCount || row.currentCount < row.requiredCount) return null;
    const packets = row.outstandingRequests === 1 ? 'The open packet was' : `${row.outstandingRequests} open packets were`;
    return `${packets} sent and not signed in time. The ${row.requiredCount} required consents on file still count.`;
}

/** Where a signature request stands, as ordered steps for the progress line. */
export const REQUEST_STEPS = ['Prepared', 'Generated', 'Link sent', 'Opened', 'Signed'] as const;

export function requestStep(packet: ConsentPacket, now = new Date()): { reached: number; label: string; late: boolean } {
    const status = packetStatus(packet, now);
    const late = packetOutstanding(packet, now);
    if (packet.status === 'filed') return { reached: 4, label: 'Signed paper copy filed', late: false };
    if (packet.status === 'signed') return { reached: 4, label: 'Signed', late: false };
    if (status === 'expired') return { reached: packet.openedAt ? 3 : 2, label: 'Signing link expired', late: true };
    if (packet.openedAt) return { reached: 3, label: late ? 'Opened, not signed — follow up' : 'Opened by signer', late };
    if (packet.sentAt) return { reached: 2, label: late ? 'Unsigned — follow up' : 'Waiting for signer', late };
    if (packet.generatedAt) return { reached: 1, label: 'Ready to send', late: false };
    return { reached: 0, label: 'Draft', late: false };
}
