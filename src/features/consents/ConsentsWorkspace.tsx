import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronRight, Search, Settings2 } from 'lucide-react';
import { useData } from '../../data/DataProvider';
import { canManageConsents, canSeeConsents, scopeConsentRegister, type ConsentRegister, type ConsentType } from '../../data/consents';
import type { ConsentPacket } from '../../data/consentPackets';
import type { RightsPacket } from '../../data/rightsPackets';
import { formatDateLong, Modal, PageHeading } from '../../components';
import StatusBadge from '../../components/StatusBadge';
import Consents from './Consents';
import { ConsentTypesForm } from './ConsentTypesForm';
import { coverageRows, type CoverageRow } from './consentsView';
import './consents.css';

type Filter = 'action' | 'all';

/**
 * The Consents page (page audit 2026-12-01). It used to stack three
 * unrelated sections — every Individual's Rights packet, every consent
 * packet, then every Individual's full consent table — so a manager
 * scrolled past six tables to find the one expired consent, and every
 * form opened at the bottom of the page. Now: one row per Individual
 * answering "is their paperwork current, and what's next", filtered to
 * the rows that need action, and the full record for one Individual in
 * a side panel where each action sits beside the item it changes.
 */
export default function ConsentsWorkspace() {
    const { api, session, workspace } = useData();
    const role = session?.roleKey ?? '';
    const seesPackets = canSeeConsents(role) && role !== 'dsp';
    const [register, setRegister] = useState<ConsentRegister | null>(null);
    const [rights, setRights] = useState<RightsPacket[] | null>(null);
    const [requests, setRequests] = useState<ConsentPacket[] | null>(null);
    const [error, setError] = useState('');
    const [filter, setFilter] = useState<Filter>('action');
    const [site, setSite] = useState('');
    const [query, setQuery] = useState('');
    const [openId, setOpenId] = useState<string | null>(null);
    const [config, setConfig] = useState<ConsentType[] | null>(null);
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        if (!canSeeConsents(role)) return;
        try {
            const reg = await api.getConsents();
            setRegister(role === 'dsp'
                ? scopeConsentRegister(reg, new Set((workspace?.individuals ?? []).map(p => p.id)))
                : reg);
            if (seesPackets) {
                const [r, c] = await Promise.all([api.listRightsPackets(), api.listConsentPackets()]);
                setRights(r);
                setRequests(c);
            }
            setError('');
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Could not load consents.');
        }
    }, [api, role, seesPackets, workspace?.individuals]);

    useEffect(() => { void load(); }, [load, session?.userId]);

    const rows = useMemo(() => register
        ? coverageRows({ register, rightsPackets: seesPackets ? rights : [], consentPackets: requests, roleKey: role })
        : [], [register, rights, requests, role, seesPackets]);

    if (!canSeeConsents(role)) return null;

    const siteName = (id: string) => workspace?.sites.find(s => s.id === id)?.name ?? '';
    const siteIds = [...new Set(rows.map(r => r.siteId))];
    const q = query.trim().toLowerCase();
    const inScope = rows.filter(r => (!site || r.siteId === site) && (!q || r.name.toLowerCase().includes(q)));
    const needing = inScope.filter(r => r.needsAction);
    const shown = filter === 'action' ? needing : inScope;
    const fullyCurrent = inScope.filter(r => r.currentCount === r.requiredCount && r.rightsBadge?.status === 'compliant').length;
    const openRow = rows.find(r => r.id === openId) ?? null;
    const canConfigure = role === 'program_manager' && !session?.siteId;

    async function saveTypes(types: ConsentType[]) {
        setBusy(true);
        try {
            await api.saveConsentTypes(types);
            setConfig(null);
            await load();
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Could not save consent types.');
        } finally {
            setBusy(false);
        }
    }

    return <div className="cw">
    <PageHeading
      eyebrow="Individuals"
      title="Rights & consents"
      description={role === 'dsp'
        ? 'Which consents are active for the people you support.'
        : 'Each Individual’s annual rights packet and required consents. Open a row to renew, request a signature, or pull signed evidence.'}>
      {canConfigure && register && <button className="button" onClick={() => setConfig(structuredClone(register.types))}><Settings2 size={16} aria-hidden="true" />Configure consent types</button>}
    </PageHeading>

    {error && <p className="cw-error" role="alert">{error}</p>}
    {!register && !error && <p className="cw-loading" role="status">Loading consents…</p>}

    {register && <>
      <p className="cw-summary" role="status">
        <strong>{inScope.length}</strong> Individual{inScope.length === 1 ? '' : 's'}
        {seesPackets && <> · <strong>{fullyCurrent}</strong> fully current</>}
        {' '}· <strong className={needing.length ? 'cw-summary-alert' : ''}>{needing.length}</strong> need{needing.length === 1 ? 's' : ''} action
      </p>

      <div className="cw-toolbar">
        <div className="cw-segment" role="group" aria-label="Show">
          <button aria-pressed={filter === 'action'} onClick={() => setFilter('action')}>Needs action <span>{needing.length}</span></button>
          <button aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All <span>{inScope.length}</span></button>
        </div>
        {siteIds.length > 1 && <label className="cw-field"><span className="sr-only">Home</span>
          <select value={site} onChange={e => setSite(e.target.value)} aria-label="Home">
            <option value="">All homes</option>
            {siteIds.map(id => <option key={id} value={id}>{siteName(id) || 'Unnamed home'}</option>)}
          </select>
        </label>}
        <label className="cw-search"><Search size={16} aria-hidden="true" /><span className="sr-only">Find an Individual</span>
          <input type="search" placeholder="Find an Individual" value={query} onChange={e => setQuery(e.target.value)} />
        </label>
      </div>

      {shown.length === 0
        ? <div className="cw-empty">
            <h2>{filter === 'action' && inScope.length > 0 ? 'Nothing needs action' : 'No Individuals match'}</h2>
            <p>{filter === 'action' && inScope.length > 0
              ? 'Every required consent and rights packet in this view is current, and no signature request is overdue.'
              : 'Try another home or clear the search.'}</p>
            {filter === 'action' && inScope.length > 0 && <button className="button" onClick={() => setFilter('all')}>Show everyone</button>}
          </div>
        : <div className="cw-table-wrap"><table className="cw-table">
            <caption className="sr-only">Rights and consent coverage by Individual</caption>
            <thead><tr>
              <th scope="col">Individual</th>
              {seesPackets && <th scope="col">Rights packet</th>}
              <th scope="col">Required consents</th>
              <th scope="col" className="cw-col-renewal">Next renewal</th>
              {seesPackets && <th scope="col">Signature requests</th>}
              <th scope="col"><span className="sr-only">Open</span></th>
            </tr></thead>
            <tbody>{shown.map(row => <CoverageTableRow key={row.id} row={row} site={siteName(row.siteId)} seesPackets={seesPackets} onOpen={() => setOpenId(row.id)} />)}</tbody>
          </table></div>}
    </>}

    {openRow && <Modal side title={openRow.name} onClose={() => { setOpenId(null); void load(); }}>
      <p className="cw-panel-sub">{siteName(openRow.siteId)}</p>
      <NextStep row={openRow} manage={canManageConsents(role)} />
      <Consents individualId={openRow.id} embedded />
    </Modal>}

    {config && <Modal title="Agency consent types" onClose={() => setConfig(null)}>
      <ConsentTypesForm value={config} onChange={setConfig} busy={busy} onSave={() => void saveTypes(config)} onCancel={() => setConfig(null)} />
    </Modal>}
  </div>;
}

/**
 * What to do first for this Individual. A packet covers every consent
 * type, so missing or expired consents point at the packet, not at
 * nine one-by-one drafts; an awaiting Rights packet points at
 * recording its signature.
 */
function NextStep({ row, manage }: { row: CoverageRow; manage: boolean }) {
    const gaps = row.problems.filter(p => p.badge.status === 'missing' || p.badge.status === 'expired' || p.badge.status === 'attention');
    const expiring = row.problems.filter(p => p.badge.status === 'expiring');
    const steps: string[] = [];
    if (row.rights.kind === 'never_signed') steps.push(row.rights.packet ? 'Record the Rights packet signature (or file the signed paper copy).' : 'Start this year\u2019s Rights packet.');
    if (row.rights.kind === 'signed_overdue' || row.rights.kind === 'signed_renewal_due') steps.push('Start the Rights packet renewal.');
    if (gaps.length && row.openRequests.length === 0) steps.push(`${gaps.length} required consent${gaps.length === 1 ? ' is' : 's are'} not current. One consent packet covers all of them \u2014 prepare it and send the signing link.`);
    if (gaps.length && row.openRequests.length > 0) steps.push(`A consent packet is open${row.outstandingRequests ? ' and overdue \u2014 follow up with the signer or issue a replacement link' : ' \u2014 waiting for the signer'}.`);
    if (!gaps.length && expiring.length) steps.push(`${expiring.length} consent${expiring.length === 1 ? ' expires' : 's expire'} soon. Renew in the table below, or include ${expiring.length === 1 ? 'it' : 'them'} in this year\u2019s packet.`);
    const openCreate = () => {
        const el = document.getElementById(`cx-create-${row.id}`) as HTMLDetailsElement | null;
        if (!el) return;
        el.open = true;
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        el.querySelector('input')?.focus({ preventScroll: true });
    };
    if (!steps.length) return <div className="cx-next"><h3>Everything is current</h3><p>Next renewal {row.nextRenewal ? formatDateLong(row.nextRenewal) : 'not scheduled'}.</p></div>;
    return <div className={`cx-next ${gaps.length || row.rights.kind !== 'signed_current' ? 'is-gap' : ''}`}>
      <h3>Next step</h3>
      {steps.map(s => <p key={s}>{s}</p>)}
      {manage && gaps.length > 0 && row.openRequests.length === 0 && <div><button className="button primary" onClick={openCreate}>Prepare consent packet</button></div>}
    </div>;
}

function groupProblems(problems: CoverageRow['problems']) {
    const groups: { status: CoverageRow['problems'][number]['badge']['status']; label: string; count: number; names: string[] }[] = [];
    for (const p of problems) {
        // Expiring badges carry a per-consent countdown; the group says "Expiring soon".
        const label = p.badge.status === 'expiring' ? 'Expiring soon' : p.badge.label;
        const g = groups.find(x => x.status === p.badge.status && x.label === label);
        if (g) { g.count += 1; g.names.push(p.label); }
        else groups.push({ status: p.badge.status, label, count: 1, names: [p.label] });
    }
    return groups;
}

function CoverageTableRow({ row, site, seesPackets, onOpen }: { row: CoverageRow; site: string; seesPackets: boolean; onOpen: () => void }) {
    const problems = row.problems.filter(p => p.badge.status !== 'pending');
    return <tr className="cw-row" onClick={onOpen}>
      <th scope="row" data-label="Individual">
        <button className="cw-name" onClick={e => { e.stopPropagation(); onOpen(); }}>{row.name}</button>
        {site && <span className="cw-site">{site}</span>}
      </th>
      {seesPackets && <td data-label="Rights packet">{row.rightsBadge ? <StatusBadge size="sm" status={row.rightsBadge.status} label={row.rightsBadge.label} /> : '—'}</td>}
      <td data-label="Required consents">
        <span className="cw-count"><strong>{row.currentCount}</strong> of {row.requiredCount} current</span>
        {problems.length > 0 && <ul className="cw-problems">
          {groupProblems(problems).map(g => <li key={g.status}><StatusBadge size="sm" status={g.status} label={g.count > 1 ? `${g.label} (${g.count})` : g.label} />{g.count <= 2 && <span className="cw-problem-names">{g.names.join(', ')}</span>}</li>)}
        </ul>}
      </td>
      <td data-label="Next renewal" className="cw-col-renewal">{row.nextRenewal ? formatDateLong(row.nextRenewal) : '—'}</td>
      {seesPackets && <td data-label="Signature requests">{row.openRequests.length === 0
        ? <span className="cw-muted">None open</span>
        : <span className={row.outstandingRequests ? 'cw-late' : ''}>{row.openRequests.length} open{row.outstandingRequests ? ` · ${row.outstandingRequests} overdue` : ''}</span>}</td>}
      <td className="cw-chevron" aria-hidden="true"><ChevronRight size={18} /></td>
    </tr>;
}
