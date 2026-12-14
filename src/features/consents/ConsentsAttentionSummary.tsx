import { ArrowRight } from 'lucide-react';
import { useData } from '../../data/DataProvider';
import { canManageConsents } from '../../data/consents';
import { useConsentCoverage } from './useConsentCoverage';
import './consents.css';

/**
 * The Overview's consent line (page audit 2026-12-01). It replaces three
 * stacked lists (rights packets, consent packets and every missing
 * consent, one line each; 12+ rows in the demo) that repeated the
 * Consents page. One sentence says how many Individuals need action and
 * why, and the button opens the page already filtered to them.
 */
export default function ConsentsAttentionSummary({ siteId, onOpen }: { siteId?: string | null; onOpen: () => void }) {
    const { session } = useData();
    const { rows, register, error } = useConsentCoverage();
    if (!session || !canManageConsents(session.roleKey)) return null;
    if (error) return <p role="alert" className="cx-alert">{error}</p>;
    if (!register) return null;
    const scoped = rows.filter(r => !siteId || r.siteId === siteId);
    const needing = scoped.filter(r => r.needsAction);
    if (needing.length === 0) return null;
    const count = (pred: (status: string) => boolean) => needing.reduce((n, r) => n + r.problems.filter(p => pred(p.badge.status)).length, 0);
    const missing = count(s => s === 'missing' || s === 'expired' || s === 'attention');
    const expiring = count(s => s === 'expiring');
    const rights = needing.filter(r => r.rights.kind !== 'signed_current' && r.rights.kind !== 'unknown').length;
    const overdueRequests = needing.reduce((n, r) => n + r.outstandingRequests, 0);
    const receipts = needing.reduce((n, r) => n + r.receiptPendingRequests, 0);
    const parts = [
        missing ? `${missing} consent${missing === 1 ? '' : 's'} missing or lapsed` : '',
        expiring ? `${expiring} expiring soon` : '',
        rights ? `${rights} rights packet${rights === 1 ? '' : 's'} due` : '',
        overdueRequests ? `${overdueRequests} signature request${overdueRequests === 1 ? '' : 's'} overdue` : '',
        receipts ? `${receipts} booklet receipt${receipts === 1 ? '' : 's'} to record` : '',
    ].filter(Boolean);
    return <section className="panel consents-attention-summary" aria-label="Rights and consents needing attention">
      <div>
        <h2>Rights &amp; consents</h2>
        <p><strong>{needing.length} of {scoped.length} Individuals need action</strong>{parts.length ? ` · ${parts.join(' · ')}` : ''}</p>
      </div>
      <button type="button" className="button" onClick={onOpen}>Open Rights &amp; consents <ArrowRight size={16} aria-hidden="true" /></button>
    </section>;
}
