import { useCallback, useEffect, useMemo, useState } from 'react';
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
        // Roles that cannot read rights packets (DSPs) pass null, never an
        // empty list: null is the "no verdict" state, while [] would read as
        // never_signed and falsely flag every Individual they can see.
        ? coverageRows({ register, rightsPackets: seesPackets ? rights : null, consentPackets: requests, roleKey: role })
        : [], [register, rights, requests, role, seesPackets]);

    return { register, rows, error, setError, load, seesPackets };
}
