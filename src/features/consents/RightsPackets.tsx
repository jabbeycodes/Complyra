import { agencyDay } from "../../data/agencyDay";
import { plainText } from "../../data/plainText";
import { useCallback, useEffect, useState } from 'react';
import { useData } from '../../data/DataProvider';
import { canManageConsents, canSeeConsents } from '../../data/consents';
import { evidenceBlob } from '../../data/consentPackets';
import {
    isCompletedRightsPacket,
    rightsPacketNeedsAttention,
    rightsPacketStatusFor,
    type RightsPacket,
    type RightsPacketCompletion,
} from '../../data/rightsPackets';
import { buildRightsPacketPdf } from '../../pdf/rightsPacketPdf';
import { openPrintable, downloadBlob } from '../../data/openFile';
import RightsPacketForm from './RightsPacketForm';
import { Download, Printer } from 'lucide-react';
import StatusBadge from '../../components/StatusBadge';
import { formatDateLong } from '../../components';
import { rightsBadge } from './consentsView';

const emptyCompletion = (): RightsPacketCompletion => ({
    reviewedBy: '',
    // Deliberately empty: the manager types the packet date.
    packetOn: '',
    signer: { printedName: '', authority: 'Self', authorityOther: '', signature: '', witness: '', accepted: false },
});

/**
 * The Rights packet section of the chart's Consents area. One packet
 * per year; the tracker counts down from the latest completed packet's
 * typed date. Awaiting-signature and due/overdue states surface in the
 * attention view alongside consent gaps.
 */
export default function RightsPackets({ individualId, attentionOnly = false, siteId, onChanged }: {
    individualId?: string;
    attentionOnly?: boolean;
    siteId?: string | null;
    /** T611: a packet was started, signed or filed (the page summary re-reads). */
    onChanged?: () => void | Promise<void>;
}) {
    const { api, session, workspace } = useData();
    // null until the packet list has actually loaded. An empty array is
    // a LOADED answer (no packets on file) — never a pre-load default:
    // rendering a status from the pre-load state is what made the
    // Overview attention section call signed packets "Not yet signed".
    const [packets, setPackets] = useState<RightsPacket[] | null>(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [startingFor, setStartingFor] = useState<string | null>(null);
    const [signerName, setSignerName] = useState('');
    const [completing, setCompleting] = useState<{ packet: RightsPacket; paper: boolean } | null>(null);
    const [completion, setCompletion] = useState<RightsPacketCompletion>(emptyCompletion());
    const [file, setFile] = useState<File>();
    const role = session?.roleKey ?? '';
    const manage = canManageConsents(role);
    const visible = canSeeConsents(role) && role !== 'dsp';

    const load = useCallback(async () => {
        if (!visible) return;
        try {
            setPackets(await api.listRightsPackets());
            setError('');
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Could not load rights packets.');
        }
    }, [api, visible]);

    useEffect(() => { void load(); }, [load, session?.userId]);

    if (!visible) return null;

    async function run(action: () => Promise<unknown>) {
        setBusy(true);
        setError('');
        try {
            await action();
            setCompleting(null);
            setStartingFor(null);
            setFile(undefined);
            await load();
            void onChanged?.();
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Could not update the rights packet.');
        } finally {
            setBusy(false);
        }
    }

    const people = (workspace?.individuals ?? []).filter(p => (!individualId || p.id === individualId) && (!siteId || p.siteId === siteId));
    const byPerson = new Map<string, RightsPacket[]>();
    for (const packet of packets ?? []) {
        const list = byPerson.get(packet.individualId) ?? [];
        list.push(packet);
        byPerson.set(packet.individualId, list);
    }
    // One shared selector for every packet status on every surface.
    // Until the list loads, each person's status is 'unknown' and no
    // verdict renders anywhere.
    const tracked = people.map(person => {
        const mine = packets === null ? null : (byPerson.get(person.id) ?? []);
        return { person, packets: mine ?? [], status: rightsPacketStatusFor(mine) };
    });

    if (attentionOnly) {
        const shown = tracked.filter(t => rightsPacketNeedsAttention(t.status));
        return manage && shown.length > 0 ? <section className="consents"><h2>Rights packets needing attention</h2><ul>{shown.map(({ person, status }) => <li key={person.id}><a href="#/consents">{person.name} — Rights packet: {status.text}</a></li>)}</ul></section> : null;
    }

    if (packets === null) {
        return <section className="rights-packets" aria-label="Rights packet">
    <h2>Rights packet</h2>
    {error ? <p role="alert">{error}</p> : <p role="status">Loading rights packets…</p>}
  </section>;
    }

    const beginComplete = (packet: RightsPacket, paper: boolean) => {
        setCompleting({ packet, paper });
        setFile(undefined);
        setCompletion({ ...emptyCompletion(), signer: { ...emptyCompletion().signer, printedName: packet.signerName } });
    };

    return <section className="rights-packets" aria-label="Rights packet">
    <div className="cx-section-head"><h2>Rights packet</h2>{individualId && <p>Reviewed and signed once a year. The renewal clock runs from the packet date.</p>}</div>
    {error && <p className="cx-alert" role="alert">{error}</p>}
    {people.length === 0 && <p>No Individuals in your scope.</p>}
    {tracked.map(({ person, packets: mine, status }) => {
        const latest = status.kind === 'signed_current' || status.kind === 'signed_renewal_due' || status.kind === 'signed_overdue' ? status.packet : null;
        const awaiting = mine.filter(p => p.status === 'awaiting_signature').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
        const history = mine.filter(p => p.id !== latest?.id && p.id !== awaiting?.id)
            .sort((a, b) => (b.packetOn ?? b.createdAt).localeCompare(a.packetOn ?? a.createdAt));
        const printable = latest ?? awaiting;
        const badge = rightsBadge(status);
        const pdf = () => buildRightsPacketPdf(printable!, person.name, session?.agencyName ?? '', { logoDataUrl: workspace?.branding?.logoUrl ?? null }).output('blob');
        return <article key={person.id} className="cx-request">
      <h3 className="sr-only">{plainText(person.name)} — Rights packet: {status.text}</h3>
      <div className="cx-line">
        {!individualId && <strong>{person.name}</strong>}
        {badge && <StatusBadge status={badge.status} label={badge.label} />}
        {status.kind === 'never_signed' && <p className="cx-muted">{awaiting ? 'A packet is started and awaiting signature.' : 'No completed rights packet on file.'}</p>}
      </div>
      {(latest || awaiting) && <dl className="cx-facts">
        {latest && <>
          <dt>Packet date</dt><dd>{formatDateLong(latest.packetOn!)}{status.renewal && <> · renews {formatDateLong(status.renewal.renewalOn)}</>}</dd>
          <dt>Signed by</dt><dd>{plainText(latest.signer?.printedName ?? "")} ({latest.signer?.authority}{latest.signer?.authorityOther ? `: ${latest.signer.authorityOther}` : ''})</dd>
          <dt>Reviewed by</dt><dd>{plainText(latest.reviewedBy ?? "")}{latest.signer?.witness ? ` · witness ${plainText(latest.signer.witness)}` : ''}</dd>
          <dt>Evidence</dt><dd>{latest.status === 'filed' ? 'Signed paper copy filed' : 'Signed in Complyrer'}</dd>
        </>}
        {awaiting && <><dt>Awaiting</dt><dd>{plainText(awaiting.signerName)} · started {formatDateLong(awaiting.createdAt)}</dd></>}
      </dl>}
      <div className="cx-buttons">
        {manage && awaiting && <>
          <button className="button primary" disabled={busy} onClick={() => beginComplete(awaiting, false)}>Record signature</button>
          <button className="button" disabled={busy} onClick={() => beginComplete(awaiting, true)}>File signed paper copy</button>
        </>}
        {manage && !awaiting && <button className={`button ${status.kind === 'signed_current' ? '' : 'primary'}`} disabled={busy} onClick={() => { setStartingFor(person.id); setSignerName(latest?.signer?.printedName ?? ''); }}>{latest ? 'Start renewal' : 'Start a new Rights packet'}</button>}
        {printable && <>
          <button className="button ghost" aria-label="Download packet" onClick={() => downloadBlob('Rights packet.pdf', pdf())}><Download size={16} aria-hidden="true" />Download</button>
          <button className="button ghost" aria-label="Print packet" onClick={() => void openPrintable('Rights packet.pdf', pdf(), 'print')}><Printer size={16} aria-hidden="true" />Print</button>
        </>}
        {latest?.status === 'filed' && <button className="button ghost" disabled={busy} onClick={() => void run(async () => { const evidence = await api.getRightsPacketEvidence(latest.id); downloadBlob(evidence.name, evidenceBlob(evidence)); })}>Download filed signed evidence</button>}
      </div>
      {manage && startingFor === person.id && <form className="cx-form" onSubmit={e => { e.preventDefault(); void run(() => api.createRightsPacket({ individualId: person.id, signerName })); }}>
        <h4>Start the annual Rights packet for {person.name}</h4>
        <p>Last year's signer is filled in when there is one. The packet waits here until it is signed or a paper copy is filed.</p>
        <label>Expected signer<input required value={signerName} onChange={e => setSignerName(e.target.value)} /></label>
        <div className="cx-form-actions"><button type="button" className="button" onClick={() => setStartingFor(null)}>Cancel</button><button className="button primary" disabled={busy}>Start packet</button></div>
      </form>}
      {history.length > 0 && <details className="cx-history"><summary>Packet history ({history.length})</summary>{history.map(p => <p key={p.id}>{isCompletedRightsPacket(p) ? `Packet date ${p.packetOn} · signed by ${p.signer?.printedName} (${p.signer?.authority}) · ${p.status}` : `Started ${agencyDay(p.createdAt)} · awaiting signature · expected signer ${p.signerName}`}</p>)}</details>}
    </article>;
    })}
    {completing && <form className="cx-form" onSubmit={e => { e.preventDefault(); void run(async () => {
        if (completing.paper) {
            if (!file) throw new Error('Attach the signed copy.');
            await api.filePaperRightsPacket(completing.packet.id, completion, file);
        } else {
            await api.signRightsPacket(completing.packet.id, completion);
        }
    }); }}>
      <h3>{completing.paper ? 'File the signed paper Rights packet' : 'Record the Rights packet signature'}</h3>
      <RightsPacketForm paper={completing.paper} copyVersion={completing.packet.copyVersion} value={completion} onChange={setCompletion} />
      {completing.paper && <label>Signed copy (PDF, PNG, JPEG; up to 4 MB)<input required type="file" accept="application/pdf,image/png,image/jpeg" onChange={e => setFile(e.target.files?.[0])} /></label>}
      <div className="cx-form-actions"><button type="button" className="button" onClick={() => setCompleting(null)}>Cancel</button><button className="button primary" disabled={busy || (completing.paper && !file)}>{completing.paper ? 'File signed packet' : 'Complete packet'}</button></div>
    </form>}
  </section>;
}
