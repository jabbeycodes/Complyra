import { publicAppOrigin } from "../../mobile/native";
import { consentSigningLink } from "../../data/consentSigningLink";
import { useEffect, useState } from 'react';
import { useData } from '../../data/DataProvider';
import { canManageConsents, canSeeConsents } from '../../data/consents';
import { packetStatus, packetOutstanding, packetReceiptPending, packetDisplaySigner, packetAuditActor, emptyReceiptSignature, validatePacketReceipt, evidenceBlob, type ConsentPacket, type PacketChoices, type PacketSignature, type ReceiptSignature } from '../../data/consentPackets';
import { buildConsentPacketPdf } from '../../pdf/consentPacketPdf';
import { downloadBlob } from '../../data/openFile';
import PrintDownloadButtons from '../../components/PrintDownloadButtons';
import { todayStamp } from '../../data/status';
import PacketForm from './PacketForm';
import SigningLinkBox from './SigningLinkBox';
import { PacketSigners, blankPaperSigner } from './PacketSections';
import { Download } from 'lucide-react';
import { REQUEST_STEPS, requestStep } from './consentsView';
import { formatConsentTimestamp } from './consentFormat';
export default function Packets({ individualId, attentionOnly = false, siteId, onFiled, onChanged }: {
    individualId?: string;
    attentionOnly?: boolean;
    siteId?: string | null;
    onFiled?: () => Promise<void>;
    /**
     * T611: any packet change succeeded (created, generated, link issued or
     * replaced, paper filed). The Rights & consents list behind the side
     * panel re-reads at once, so "Signature requests" never says "None open"
     * while a link is out.
     */
    onChanged?: () => void | Promise<void>;
}) {
    const { api, session, workspace } = useData();
    const [packets, setPackets] = useState<ConsentPacket[]>([]);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [signerName, setSignerName] = useState('');
    const [person, setPerson] = useState(individualId ?? '');
    const [effectiveOn, setEffective] = useState(todayStamp());
    const [reviewOn, setReview] = useState('');
    const [windowDays, setWindow] = useState(7);
    const [expiry, setExpiry] = useState(14);
    const [link, setLink] = useState('');
    const [paper, setPaper] = useState<ConsentPacket | null>(null);
    const [receiptFor, setReceiptFor] = useState<ConsentPacket | null>(null);
    const [receipt, setReceipt] = useState<ReceiptSignature>(() => emptyReceiptSignature('', todayStamp()));
    const [receiptFile, setReceiptFile] = useState<File>();
    const [file, setFile] = useState<File>();
    const [choices, setChoices] = useState<PacketChoices>({});
    const [signer, setSigner] = useState<PacketSignature>({ printedName: '', authority: 'Self', authorityOther: '', signature: '', witness: '', signedOn: todayStamp(), accepted: false });
    const role = session?.roleKey ?? '';
    const manage = canManageConsents(role);
    const visible = canSeeConsents(role) && role !== 'dsp';
    useEffect(() => { if (!visible)
        return; let live = true; api.listConsentPackets().then(p => { if (live)
        setPackets(p); }).catch(e => { if (live)
        setError(e.message); }); return () => { live = false; }; }, [api, session?.userId, visible]);
    async function run(action: () => Promise<unknown>) { setBusy(true); setError(''); try {
        await action();
        setPackets(await api.listConsentPackets());
        void onChanged?.();
    }
    catch (e) {
        setError(e instanceof Error ? e.message : 'Could not update packet.');
    }
    finally {
        setBusy(false);
    } }
    if (!visible)
        return null;
    // T533: outside one chart, only active people's packets are listed or
    // counted (workspace.individuals holds active people only); a discharged
    // person's packets stay on their archived chart.
    const activeIds = new Set((workspace?.individuals ?? []).map(i => i.id));
    const shown = packets.filter(p => (individualId ? p.individualId === individualId : activeIds.has(p.individualId)) && (!siteId || workspace?.individuals.some(i => i.id === p.individualId && i.siteId === siteId)) && (!attentionOnly || packetOutstanding(p)));
    if (attentionOnly)
        return manage && shown.length > 0 ? <section className="consents"><h2>Outstanding consent packets</h2><ul>{shown.map(p => <li key={p.id}><a href="#/consents">{p.snapshot.individualName}: {packetStatus(p)} — unsigned since {p.sentAt?.slice(0, 10)}</a></li>)}</ul></section> : null;
    const fmt = (iso: string | null) => iso ? formatConsentTimestamp(iso) : '—';
    const pdf = (p: ConsentPacket) => buildConsentPacketPdf(p.snapshot, p.choices, packetDisplaySigner(p), { logoDataUrl: workspace?.branding?.logoUrl ?? null }).output('blob');
    const editReceipt = (patch: Partial<ReceiptSignature>) => setReceipt(r => ({ ...r, checked: false, ...patch }));
    return <section aria-label="Consent packets">
 <div className="cx-section-head"><h2>Consent packet</h2><p>One packet covers every consent type. Send a private signing link to the signer, or file a signed paper copy; either way the register updates itself.</p></div>
 {error && <p className="cx-alert" role="alert">{error}</p>}
 {link && <SigningLinkBox key={link} link={link} onHide={() => setLink('')}/>}
 {shown.length === 0 && <p className="cx-muted">{individualId ? 'No packet has been prepared for this Individual.' : 'No packets in this scope.'}</p>}
 {shown.map(p => {
        const step = requestStep(p);
        return <article key={p.id} className="cx-request"><h3>{individualId ? `Signer: ${p.snapshot.signerName}` : p.snapshot.individualName} — {packetStatus(p)}{packetOutstanding(p) ? ' — Outstanding' : ''}</h3>
 <ol className="cx-steps" aria-label="Packet progress">{REQUEST_STEPS.map((label, i) => <li key={label} className={`${i <= step.reached ? 'is-done' : ''} ${step.late && i === step.reached ? 'is-late' : ''}`} aria-current={i === step.reached ? 'step' : undefined}>{label}</li>)}</ol>
 <p className={`cx-request-state ${step.late ? 'is-late' : ''}`}>{step.label}{p.sentAt && !p.signedAt ? ` · follow up after ${p.outstandingAfterDays} days` : ''}</p>
 <dl className="cx-facts">
   {!individualId && <><dt>Expected signer</dt><dd>{p.snapshot.signerName}</dd></>}
   <dt>Link sent</dt><dd>{fmt(p.sentAt)}{p.linkExpiresAt && !p.signedAt ? ` · expires ${fmt(p.linkExpiresAt)}` : ''}</dd>
   {p.openedAt && <><dt>Opened</dt><dd>{fmt(p.openedAt)}</dd></>}
   {p.filedAt && <><dt>Filed</dt><dd>{fmt(p.filedAt)}</dd></>}
 </dl>
  {p.signer && <PacketSigners snapshot={p.snapshot} signer={packetDisplaySigner(p)!}/>}
 <div className="cx-buttons">
 {manage && p.status === 'draft' && <button className="button primary" disabled={busy} onClick={() => void run(() => api.generateConsentPacket(p.id))}>Generate packet</button>}
 {manage && p.generatedAt && !p.signedAt && <><button className="button primary" disabled={busy} onClick={() => void run(async () => { const token = await api.sendConsentPacket(p.id, expiry); setLink(consentSigningLink(publicAppOrigin(), window.location.pathname, token)); })}>{p.sentAt ? 'Issue a replacement link' : 'Issue secure link for sharing'}</button><button className="button" disabled={busy} onClick={() => { setPaper(p); setChoices({}); setSigner(blankPaperSigner(p.snapshot)); setFile(undefined); }}>File signed paper copy</button></>}
 {p.generatedAt && <PrintDownloadButtons what="packet" className="button ghost" load={async () => ({ name: 'Consent packet.pdf', blob: pdf(p) })}/>}
 {p.signedAt && <button className="button ghost" disabled={busy} onClick={() => void run(async () => { const evidence = await api.getConsentPacketEvidence(p.id); downloadBlob(evidence.name, evidenceBlob(evidence)); })}>Download filed signed evidence</button>}
 {p.rightsReceiptEvidenceName && <button className="button ghost" disabled={busy} onClick={() => void run(async () => { const evidence = await api.getConsentPacketReceiptEvidence(p.id); downloadBlob(evidence.name, evidenceBlob(evidence)); })}>Download signed booklet receipt</button>}
 {manage && packetReceiptPending(p) && <button className="button primary" disabled={busy} onClick={() => { setReceiptFor(p); setReceiptFile(undefined); setReceipt(emptyReceiptSignature(p.snapshot.individualName, todayStamp())); }}>Record booklet receipt</button>}
 </div>
 {manage && p.generatedAt && !p.signedAt && <details className="cx-history"><summary>Link settings</summary><label className="cx-inline-field">Signing link expires in days<input type="number" min={1} max={30} value={expiry} onChange={e => setExpiry(Number(e.target.value))}/></label><p>Issuing a replacement link closes the previous one.</p></details>}
 {p.audit && <details className="cx-history"><summary>Packet audit trail</summary><ul>{p.audit.map((a, i) => <li key={i}>{a.event} — {fmt(a.at)}{packetAuditActor(p, a) && ` — ${packetAuditActor(p, a)}`}</li>)}</ul></details>}
 </article>;
    })}
 {paper && <form className="cx-form" onSubmit={e => { e.preventDefault(); if (file)
        void run(async () => { await api.filePaperConsentPacket(paper.id, choices, signer, file); setPaper(null); await onFiled?.(); }); }}><h4>Confirm paper packet choices and signatures</h4><PacketForm paper snapshot={paper.snapshot} choices={choices} signer={signer} onChoices={setChoices} onSigner={setSigner}/><label>Signed copy (PDF, PNG, JPEG; up to 4 MB)<input required type="file" accept="application/pdf,image/png,image/jpeg" onChange={e => setFile(e.target.files?.[0])}/></label><div className="cx-form-actions"><button type="button" className="button" onClick={() => setPaper(null)}>Cancel</button><button className="button primary" disabled={busy || !file}>File signed packet</button></div></form>}
 {receiptFor && <form className="cx-form" onSubmit={e => { e.preventDefault(); if (receiptFile) void run(async () => { validatePacketReceipt(receipt, receiptFor.snapshot); await api.recordConsentPacketRightsReceipt(receiptFor.id, receipt, receiptFile); setReceiptFor(null); await onFiled?.(); }); }}><h4>Record the Rights booklet receipt — {receiptFor.snapshot.individualName}</h4><p>The signing link cannot collect the Individual’s booklet receipt, so this packet filed without it. Attach the signed paper receipt and record it here. The packet will show it was added after filing; the signed record does not change.</p>
 <label>Signed receipt page (PDF, PNG, JPEG; up to 4 MB)<input required type="file" accept="application/pdf,image/png,image/jpeg" onChange={e => { setReceiptFile(e.target.files?.[0]); setReceipt(r => ({ ...r, checked: false })); }}/></label>
 <fieldset className="packet-section"><legend>{receiptFor.snapshot.sections?.find(s => s.kind === 'receipt')?.title ?? 'Rights booklet receipt'}</legend>
 {receiptFor.snapshot.sections?.find(s => s.kind === 'receipt')?.text && <p>{receiptFor.snapshot.sections.find(s => s.kind === 'receipt')!.text}</p>}
 <label>Individual’s printed name<input required maxLength={500} value={receipt.printedName} onChange={e => editReceipt({ printedName: e.target.value })}/></label>
 <label>Did the Individual sign?<select value={receipt.outcome} onChange={e => editReceipt(e.target.value === 'unable' ? { outcome: 'unable', signature: '' } : { outcome: 'signed', reason: '', witness: '' })}><option value="signed">Yes, signed</option><option value="unable">No, unable to sign</option></select></label>
 {receipt.outcome === 'signed'
    ? <label>Signature name shown on paper<input required maxLength={500} value={receipt.signature} onChange={e => editReceipt({ signature: e.target.value })}/></label>
    : <><label>Reason unable to sign<input required maxLength={500} value={receipt.reason} onChange={e => editReceipt({ reason: e.target.value })}/></label>
        <label>Witness name<input required maxLength={500} value={receipt.witness} onChange={e => editReceipt({ witness: e.target.value })}/></label></>}
 <label>Rights reviewed by<input required maxLength={500} value={receipt.reviewedBy} onChange={e => editReceipt({ reviewedBy: e.target.value })}/></label>
 <label>Signature date<input type="date" required max={todayStamp()} value={receipt.signedOn} onChange={e => editReceipt({ signedOn: e.target.value })}/></label>
 <label className="packet-check"><input type="checkbox" required checked={receipt.checked} onChange={e => setReceipt(r => ({ ...r, checked: e.target.checked }))}/>I checked this section’s signature, date and answers on the signed copy.</label>
 </fieldset>
 <div className="cx-form-actions"><button type="button" className="button" onClick={() => setReceiptFor(null)}>Cancel</button><button className="button primary" disabled={busy || !receiptFile}>Record receipt</button></div></form>}
 {manage && <details className="cx-create" id={individualId ? `cx-create-${individualId}` : undefined}><summary>Create a packet</summary><form className="cx-form" onSubmit={e => { e.preventDefault(); void run(async () => { await api.createConsentPacket({ individualId: person, signerName, effectiveOn, reviewOn, outstandingAfterDays: windowDays }); }); }}>
 <div className="cx-form-grid">
 {individualId ? null : <label>Individual<select required value={person} onChange={e => setPerson(e.target.value)}><option value="">Choose Individual</option>{workspace?.individuals.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}</select></label>}
 <label>Expected signer<input required value={signerName} onChange={e => setSignerName(e.target.value)}/></label>
 <label>Effective date<input type="date" required value={effectiveOn} onChange={e => setEffective(e.target.value)}/></label><label>Expiry/review date<input type="date" required value={reviewOn} onChange={e => setReview(e.target.value)}/></label><label>Alert when unsigned for this many days<input type="number" min={1} max={90} required value={windowDays} onChange={e => setWindow(Number(e.target.value))}/></label>
 </div>
 <div className="cx-form-actions"><button className="button primary" disabled={busy}>Create draft packet</button></div></form></details>}
 </section>;
}
