import { plainText } from "../../data/plainText";
import { everyStaff } from "../../data/staffDeactivation";
import Packets from "./Packets";
import { refreshAfterSave } from './refreshAfterSave';
import RightsPackets from "./RightsPackets";
import { useEffect, useRef, useState } from 'react';
import { useNewestRead } from '../../data/newestRead';
import { useOnSavedElsewhere } from '../../data/savedElsewhere';
import { useData } from '../../data/DataProvider';
import { canConfigureConsentTypes, canManageConsents, canSeeConsents, consentDisplayText, consentOutcomeLabel, consentGaps, consentRegisterPerson, consentStatus, consentStatusFor, scopeConsentRegister, type ConsentDraft, type ConsentRegister, type ConsentType } from '../../data/consents';
import { individualConsentStanding } from '../overview/consentCompliance';
import { todayStamp } from '../../data/status';
import { formatDateLong } from '../../components';
import { startBrandedDoc, stampRecordMark, type ReportBrand } from '../../pdf/brandHeader';
import PrintDownloadButtons from '../../components/PrintDownloadButtons';
import StatusBadge from '../../components/StatusBadge';
import { consentBadge, consentStandingText, unsignedItems } from './consentsView';
import type { ConsentPacket } from '../../data/consentPackets';
import type { RightsPacket } from '../../data/rightsPackets';
import { ConsentTypesForm } from './ConsentTypesForm';
import { formatConsentTimestamp } from './consentFormat';
import './consents.css';
/**
 * Presentation helpers (wave 6, item 7; simulation batch 33: the
 * consents list showed raw record UUIDs as "versions", the recorder's
 * raw user id, and ISO timestamps). Versions are numbered per
 * Individual + consent type, oldest first; dates use the same
 * human format as the other lists.
 */
export { formatConsentTimestamp };
export function consentVersionNumbers(register: ConsentRegister) {
    const numbers = new Map<string, number>();
    const groups = new Map<string, typeof register.records>();
    for (const record of register.records) {
        const key = `${record.individualId}:${record.typeId}`;
        const group = groups.get(key) ?? [];
        group.push(record);
        groups.set(key, group);
    }
    for (const group of groups.values()) {
        [...group]
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
            .forEach((record, index) => numbers.set(record.id, index + 1));
    }
    return numbers;
}
function summaryFile(register: ConsentRegister, individualId: string, brand: ReportBrand) {
    const person = consentRegisterPerson(register, individualId);
    const versionNumbers = consentVersionNumbers(register);
    const { doc: pdf, margin, y: titleBottom } = startBrandedDoc(`Consent summary: ${person?.fullName ?? 'Individual'}`, brand);
    let y = titleBottom;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(10);
    function line(text: string) {
        for (const part of pdf.splitTextToSize(text, 468)) {
            if (y > 736) {
                pdf.addPage();
                y = 52;
            }
            pdf.text(part, margin, y);
            y += 14;
        }
    }
    line(`Generated ${new Date().toISOString()}`);
    for (const type of register.types) {
        const { text: status } = consentStatusFor(register, individualId, type.id);
        line(`${type.label}: ${status}`);
        for (const r of register.records.filter(r => r.individualId === individualId && r.typeId === type.id)) {
            line(`Version ${versionNumbers.get(r.id) ?? 1} | ${consentStatus(r, register.records, register.revocations)}`);
            line(r.covers);
            if (r.outcome)
                line(`Recorded choice: ${r.outcome}${['no', 'none'].includes(r.outcome) ? ' - Permission not given' : ''}`);
            line(`Given by ${r.giverName} (${r.giver}; ${r.relationship})`);
            line(`Signed ${r.signedOn ? formatDateLong(r.signedOn) : 'Not signed'}; effective ${formatDateLong(r.effectiveOn)}; expiry/review ${formatDateLong(r.reviewOn)}`);
            if (r.supersedesId)
                line(`Renews version ${versionNumbers.get(r.supersedesId) ?? ''}`);
            const rev = register.revocations.find(v => v.consentId === r.id);
            if (rev)
                line(`Revoked ${formatDateLong(rev.revokedOn)} by ${rev.revokedByName}: ${rev.reason}`);
        }
    }
    stampRecordMark(pdf);
    return { name: 'Consent summary.pdf', blob: pdf.output('blob') };
}
export default function Consents({ individualId, attentionOnly = false, siteId, embedded = false, onChanged }: {
    individualId?: string;
    attentionOnly?: boolean;
    siteId?: string | null;
    /** Inside the Consents page's side panel: drop the explanatory copy the panel already gives. */
    embedded?: boolean;
    /**
     * T611: something in this register changed (a consent, a rights packet or
     * a consent packet). The Consents page passes its list reload, so the row
     * behind the side panel is current without closing the panel or reloading.
     */
    onChanged?: () => void | Promise<void>;
}) {
    const { api, session, workspace, refresh } = useData();
    const [data, setData] = useState<ConsentRegister | null>(null);
    // Read by the packet sections below, which hand over what they loaded.
    const [rightsList, setRightsList] = useState<RightsPacket[] | null>(null);
    const [packetList, setPacketList] = useState<ConsentPacket[] | null>(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [draft, setDraft] = useState<ConsentDraft | null>(null);
    const [editId, setEditId] = useState<string>();
    const [revoking, setRevoking] = useState<string | null>(null);
    const [reason, setReason] = useState('');
    const [revokedOn, setRevokedOn] = useState(todayStamp());
    const [site, setSite] = useState('');
    const [config, setConfig] = useState<ConsentType[] | null>(null);
    // Forms open beside the consent they change; bring them into view
    // (they used to render at the bottom of a page six tables long).
    const formRef = useRef<HTMLFormElement | null>(null);
    useEffect(() => {
        if (draft || revoking) formRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, [Boolean(draft), revoking]);
    const role = session?.roleKey ?? '';
    const manage = canManageConsents(role);
    // DSP-ASSIGNED-SCOPE (founder ruling, 2026-10-31): a DSP's register
    // holds only consents for Individuals they may read — the ones at
    // their assigned homes, which is the workspace's Individual list.
    // Applied here at the view so LocalApi- and HostedApi-fed registers
    // are narrowed identically.
    const applyScope = (register: ConsentRegister) => role === 'dsp'
        ? scopeConsentRegister(register, new Set((workspace?.individuals ?? []).map(p => p.id)))
        : register;
    const reads = useNewestRead();
    useEffect(() => {
        if (!canSeeConsents(role))
            return;
        let live = true;
        setData(null);
        setError('');
        const newest = reads.start();
        api.getConsents().then(r => { if (newest())
            setData(applyScope(r)); }).catch(e => { if (live)
            setError(e.message); });
        return () => { live = false; reads.drop(); };
    }, [api, role, session?.userId, individualId]);
    /**
     * X10: tell every other reader that a consent or rights packet changed.
     * onChanged re-reads the list behind the side panel at once; the app
     * refresh reaches the rest (Overview scores, the chart's readiness line,
     * the photo consent check), which used to say "Draft" until a reload. The
     * change is already saved, so a refresh that fails is not a failed save.
     */
    function changed() {
        void onChanged?.();
        refreshAfterSave(refresh);
    }
    async function reread(quiet = false) {
        const newest = reads.start();
        try {
            const register = await api.getConsents();
            if (newest()) setData(applyScope(register));
        }
        catch {
            if (!quiet) setError('Your change is saved, but this list could not be updated. Reload the page to see it.');
        }
    }
    useOnSavedElsewhere((kind) => { if (kind === 'consents' && canSeeConsents(role)) void reread(true); });
    async function run(action: () => Promise<unknown>) {
        setBusy(true);
        setError('');
        try {
            await action();
            // Saved from here on: the form closes and the app hears about it
            // before the re-read, so a dropped connection never leaves a saved
            // form open to be sent twice.
            changed();
            setDraft(null);
            setRevoking(null);
            setConfig(null);
            await reread();
        }
        catch (e) {
            setError(e instanceof Error ? e.message : 'Could not save consent.');
        }
        finally {
            setBusy(false);
        }
    }
    if (!canSeeConsents(role))
        return null;
    if (attentionOnly && (!manage || !data))
        return error ? <p role="alert">{error}</p> : null;
    if (attentionOnly && data) {
        const gaps = consentGaps(data).filter(g => !siteId || g.person.siteId === siteId);
        return <section className="consents"><RightsPackets attentionOnly siteId={siteId}/><Packets attentionOnly siteId={siteId}/><h2>Consents needing attention</h2>{gaps.length ? <ul>{gaps.map(g => <li key={`${g.person.id}:${g.type.id}`}><a href="#/consents">{g.person.fullName} — {g.type.label}: {g.status}{g.status === 'Declined' ? ', review due soon' : ''}</a></li>)}</ul> : <p>No missing or expiring consents in this scope.</p>}</section>;
    }
    function start(personId: string, typeId: string, prior?: ConsentDraft & {
        id: string;
    }) {
        setEditId(undefined);
        setDraft({ individualId: personId, typeId, covers: prior?.covers ?? '', giver: prior?.giver ?? 'individual', giverName: prior?.giverName ?? '', relationship: prior?.relationship ?? 'Self', signedOn: '', effectiveOn: todayStamp(), reviewOn: '', supersedesId: prior?.id ?? null, outcome: prior?.outcome });
    }
    // T533: the register page lists active people only; a discharged
    // person's archived chart (individualId) still reads their history.
    const people = (individualId
        ? [data && consentRegisterPerson(data, individualId)].filter((p): p is NonNullable<typeof p> => Boolean(p))
        : data?.individuals.filter(p => !site || p.siteId === site)) ?? [];
    const versionNumbers = data ? consentVersionNumbers(data) : new Map<string, number>();
    const staffName = (userId: string) => everyStaff(workspace).find(s => s.id === userId)?.name ?? (userId === session?.userId ? plainText(session?.fullName ?? "") : undefined) ?? 'A team member';
    const standingFor = (personId: string) => {
        // The chart's per-Individual verdict (founder decision,
        // 2026-11-02): consent currency counts, so an Individual
        // with any expired or missing required consent is NOT
        // Compliant here — the same standing the compliance
        // scores are built from (consentCompliance.ts).
        const standing = individualConsentStanding(data!, personId);
        const unsigned = unsignedItems({ register: data!, individualId: personId, rightsPackets: rightsList, consentPackets: packetList });
        return { ok: standing.compliant, text: consentStandingText(standing, unsigned, role === 'dsp') };
    };
    const draftFor = (personId: string) => draft && draft.individualId === personId;
    const revokingFor = (personId: string) => revoking && data?.records.some(r => r.id === revoking && r.individualId === personId);
    const draftForm = draft && <form ref={formRef} className="cx-form" onSubmit={e => { e.preventDefault(); void run(() => api.saveConsent(draft, editId)); }}>
      <h4>{editId ? 'Edit draft' : 'New consent draft'} · {data?.types.find(t => t.id === draft.typeId)?.label}</h4>
      <label>What the consent covers<textarea required value={draft.covers} onChange={e => setDraft({ ...draft, covers: e.target.value })}/></label>
      <div className="cx-form-grid">
        <label>Recorded decision<select value={draft.outcome ?? ''} onChange={e => setDraft({ ...draft, outcome: e.target.value || undefined })}><option value="">Use the consent description</option><option value="yes">Yes - permission given</option><option value="no">No - permission not given</option>{draft.typeId === 'media' && <><option value="full">Full media permission</option><option value="group">Group photographs only</option><option value="none">No media permission</option></>}</select></label>
        <label>Who gave consent<select value={draft.giver} onChange={e => setDraft({ ...draft, giver: e.target.value as ConsentDraft['giver'] })}><option value="individual">Individual</option><option value="guardian">Guardian</option><option value="representative">Authorized representative</option></select></label>
        <label>Giver’s name<input required value={draft.giverName} onChange={e => setDraft({ ...draft, giverName: e.target.value })}/></label>
        <label>Relationship<input required value={draft.relationship} onChange={e => setDraft({ ...draft, relationship: e.target.value })}/></label>
        {(['signedOn', 'effectiveOn', 'reviewOn'] as const).map((field, i) => <label key={field}>{['Signed date (required to activate)', 'Effective date', 'Expiry or review date'][i]}<input type="date" required={field !== 'signedOn'} value={draft[field]} onChange={e => setDraft({ ...draft, [field]: e.target.value })}/></label>)}
      </div>
      <div className="cx-form-actions"><button type="button" className="button" disabled={busy} onClick={() => setDraft(null)}>Cancel</button><button className="button primary" disabled={busy}>Save draft</button></div>
    </form>;
    const revokeForm = revoking && <form ref={formRef} className="cx-form" onSubmit={e => { e.preventDefault(); void run(() => api.revokeConsent(revoking, revokedOn, reason)); }}><h4>Record revocation</h4><p>Recorded by {plainText(session?.fullName ?? "")}. The signed consent stays in history.</p><div className="cx-form-grid"><label>Revocation date<input type="date" required value={revokedOn} onChange={e => setRevokedOn(e.target.value)}/></label></div><label>Reason<textarea required value={reason} onChange={e => setReason(e.target.value)}/></label><div className="cx-form-actions"><button type="button" className="button" onClick={() => setRevoking(null)}>Cancel</button><button className="button danger" disabled={busy}>Record revocation</button></div></form>;
    return <section className="consents cx" id="chart-consents" aria-label="Consents register">
    {error && <p className="cx-alert" role="alert">{error}</p>}
    <RightsPackets individualId={individualId} onChanged={changed} onList={setRightsList}/>
    <Packets individualId={individualId} onFiled={async () => { refreshAfterSave(refresh); await reread(); }} onChanged={onChanged} onList={setPacketList}/>
    <section className="cx-block" aria-labelledby={`cx-consents-${individualId ?? 'all'}`}>
    <div className="cx-block-head">
      <h2 id={`cx-consents-${individualId ?? 'all'}`}>{individualId ? 'Consents and version history' : 'Consents register'}</h2>
      {!embedded && <p className="cx-hint">Renewing adds a version; revoking records who, when, and why. Signed versions stay on the chart.</p>}
    </div>
    {!data && !error && <p role="status">Loading consents…</p>}
    {data && <>
      {!individualId && <label className="cx-inline-field">Site<select value={site} onChange={e => setSite(e.target.value)}><option value="">All sites in your scope</option>{[...new Set(data.individuals.map(p => p.siteId))].map(id => <option key={id} value={id}>{workspace?.sites.find(s => s.id === id)?.name ?? id}</option>)}</select></label>}
      {!individualId && session && canConfigureConsentTypes(session) && <button className="button" disabled={busy} onClick={() => setConfig(structuredClone(data.types))}>Configure consent types</button>}
      {config && <ConsentTypesForm value={config} onChange={setConfig} busy={busy} onSave={() => void run(() => api.saveConsentTypes(config))} onCancel={() => setConfig(null)} />}
      {people.length === 0 && <p>No Individuals in your scope.</p>}
      {people.map(person => {
            const standing = standingFor(person.id);
            return <article className="cx-person" key={person.id}>
        <div className="cx-person-head">
          {!individualId && <h3>{person.fullName}</h3>}
          <p role="status" className={`cx-standing ${standing.ok ? 'is-ok' : 'is-gap'}`}>{standing.text}</p>
          <PrintDownloadButtons what="consent summary" printOnly printLabel="Print consent summary" className="button ghost cx-print" load={async () => summaryFile(data, person.id, { agencyName: session?.agencyName ?? 'Agency', agencyIdentity: session?.agencyIdentity, logoDataUrl: workspace?.branding.logoUrl ?? null })}/>
        </div>
        {draftFor(person.id) && draftForm}
        {revokingFor(person.id) && revokeForm}
        <div className="consent-table table-scroll"><table data-stack=""><caption className="sr-only">Consent status for {plainText(person.fullName)}</caption><thead><tr><th scope="col">Consent type</th><th scope="col">Status</th><th scope="col">Decision</th><th scope="col">Expiry/<wbr/>review</th><th scope="col">Actions and history</th></tr></thead><tbody>
        {data.types.map(type => {
                    const status = consentStatusFor(data, person.id, type.id);
                    const badge = consentBadge(status, role);
                    const row = status.row;
                    const history = data.records.filter(r => r.individualId === person.id && r.typeId === type.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
                    return <tr key={type.id}><th scope="row"><span className="cx-type">{type.label}</span>{type.required ? <span className="cx-req"> (required)</span> : ''}</th><td data-label="Status">{badge ? <StatusBadge size="sm" status={badge.status} label={badge.label} description={badge.description}/> : null}<span className="sr-only">{consentDisplayText(status, role)}</span></td><td data-label="Decision">{row ? consentOutcomeLabel(row.outcome) : <span className="cx-muted">No active permission on file</span>}</td><td data-label="Expiry/review">{row?.reviewOn ? formatDateLong(row.reviewOn) : '—'}</td><td data-label="Actions and history" className="cx-actions">
            {manage && <button className={`button ${status.kind === 'current' || status.kind === 'declined' ? 'ghost' : ''}`} disabled={busy} onClick={() => start(person.id, type.id, row && row.activatedAt ? row : undefined)}>{row?.activatedAt ? 'Renew' : 'New draft'}</button>}
            <details><summary>{role === 'dsp' ? (status.kind === 'declined' ? 'Consent details' : 'Active consent details') : `Version history (${history.length})`}</summary>{history.map(r => <div className="consent-version" key={r.id}>
              <p><strong>{consentStatus(r, data.records, data.revocations)}</strong> · Version {versionNumbers.get(r.id) ?? 1}</p><p>{r.covers}</p>{r.outcome && <p><strong>Recorded choice: {r.outcome}</strong>{["no", "none"].includes(r.outcome) ? " — Permission not given" : ""}</p>}<p>Given by {r.giverName} — {r.giver}; {r.relationship}</p>
              <p>Signed {r.signedOn ? formatDateLong(r.signedOn) : 'Not signed'}; effective {formatDateLong(r.effectiveOn)}; expiry/review {formatDateLong(r.reviewOn)}</p><p>Recorded by {staffName(r.createdBy)}; {r.activatedAt ? `activated ${formatConsentTimestamp(r.activatedAt)} by ${r.activatedBy ? staffName(r.activatedBy) : plainText(r.giverName ?? "")}` : 'Draft'}</p>
              {r.supersedesId && <p>Renews version {versionNumbers.get(r.supersedesId) ?? ''}</p>}
              {data.revocations.filter(v => v.consentId === r.id).map(v => <p key={v.consentId}>Revoked {formatDateLong(v.revokedOn)} by {v.revokedByName}: {v.reason}</p>)}
              {manage && !r.activatedAt && r.createdBy === session?.userId && <div className="cx-version-actions"><button className="button" disabled={busy} onClick={() => { setEditId(r.id); setDraft({ ...r }); }}>Edit draft</button><button className="button primary" disabled={busy} onClick={() => void run(() => api.activateConsent(r.id))}>Activate signed consent</button></div>}
              {manage && r.activatedAt && !data.revocations.some(v => v.consentId === r.id) && <div className="cx-version-actions"><button className="button danger" disabled={busy} onClick={() => { setRevoking(r.id); setReason(''); }}>Record revocation</button></div>}
            </div>)}</details>
          </td></tr>;
                })}</tbody></table></div>
      </article>;
        })}
    </>}
    </section>
  </section>;
}
