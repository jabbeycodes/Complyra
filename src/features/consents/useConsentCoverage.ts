import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNewestRead } from '../../data/newestRead';
import { useOnSavedElsewhere } from '../../data/savedElsewhere';
import { useData } from '../../data/DataProvider';
import { canSeeConsents, scopeConsentRegister, type ConsentRegister } from '../../data/consents';
import type { ConsentPacket } from '../../data/consentPackets';
import type { RightsPacket } from '../../data/rightsPackets';
import { coverageRows } from './consentsView';

/**
 * The register, rights packets and consent packets the Rights & consents
 * page and the Overview summary both read, folded into coverage rows.
 * DSPs read only the Individuals at their homes and never see packets
 * (DSP-ASSIGNED-SCOPE, 2026-10-31).
 */
export function useConsentCoverage() {
    const { api, session, workspace } = useData();
    const role = session?.roleKey ?? '';
    const seesPackets = canSeeConsents(role) && role !== 'dsp';
    const [register, setRegister] = useState<ConsentRegister | null>(null);
    const [rights, setRights] = useState<RightsPacket[] | null>(null);
    const [requests, setRequests] = useState<ConsentPacket[] | null>(null);
    const [error, setError] = useState('');

    // T611: the list re-reads after every change made in the side panel, so
    // reloads can overlap; only the newest one may write (an older, slower
    // answer would put "None open" back after a link was issued).
    const reads = useNewestRead();
    const load = useCallback(async (quiet = false) => {
        if (!canSeeConsents(role)) return;
        const newest = reads.start();
        try {
            const reg = await api.getConsents();
            const [r, c] = seesPackets
                ? await Promise.all([api.listRightsPackets(), api.listConsentPackets()])
                : [null, null];
            if (!newest()) return;
            setRegister(role === 'dsp'
                ? scopeConsentRegister(reg, new Set((workspace?.individuals ?? []).map(p => p.id)))
                : reg);
            if (seesPackets) {
                setRights(r);
                setRequests(c);
            }
            setError('');
        } catch (e) {
            if (quiet || !newest()) return;
            setError(e instanceof Error ? e.message : 'Could not load consents.');
        }
    }, [api, role, seesPackets, workspace?.individuals, reads]);

    useEffect(() => { void load(); return reads.drop; }, [load, reads, session?.userId]);
    useOnSavedElsewhere((kind) => { if (kind === 'consents') void load(true); });

    const rows = useMemo(() => register
        // Roles that cannot read rights packets (DSPs) pass null, never an
        // empty list: null is the "no verdict" state, while [] would read as
        // never_signed and falsely flag every Individual they can see.
        ? coverageRows({ register, rightsPackets: seesPackets ? rights : null, consentPackets: requests, roleKey: role })
        : [], [register, rights, requests, role, seesPackets]);

    return { register, rows, error, setError, load, seesPackets };
}
