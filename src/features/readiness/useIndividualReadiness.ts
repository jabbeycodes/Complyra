/**
 * useIndividualReadiness — feeds THE Individual readiness computation
 * (data/individualReadiness.ts, D63) from records the viewer can already
 * read. The chart, the Individuals roster and the dashboard's By Individual
 * rows all call this hook, so one Individual reads the same "x of y" on
 * every surface.
 *
 * Honest load: a source the viewer's role cannot read, or one still
 * loading / failed, is passed as `null`, and the result is `unknown` (no
 * figure). An empty LOADED source is a real answer — everything missing.
 */
import { useCallback, useEffect, useState } from "react";
import { useData } from "../../data/DataProvider";
import { canSeeConsents } from "../../data/consents";
import { individualReadinessFrom, type IndividualReadiness } from "../../data/individualReadiness";
import { canSeeRenewals } from "../../data/planStack";
import { trainingAtCurrentHouse } from "../../data/individualTransfer";
import type { RightsPacket } from "../../data/rightsPackets";
import { useConsentRegister } from "../consents/useConsentRegister";

/** Roles whose rights-packet read is the real list (a DSP's read is always empty). */
export function canReadRightsPackets(roleKey: string): boolean {
  return canSeeConsents(roleKey) && roleKey !== "dsp";
}

/**
 * Whether this role can read every source the readiness score counts
 * (consents, rights packets, renewals). Surfaces show the score only to
 * these roles; for anyone else it would never be more than "unknown".
 */
export function canViewIndividualReadiness(roleKey: string): boolean {
  return canReadRightsPackets(roleKey) && canSeeRenewals(roleKey);
}

export type IndividualReadinessOf = (individualId: string) => IndividualReadiness;

export function useIndividualReadiness(version = 0): IndividualReadinessOf {
  const { api, session, workspace } = useData();
  const register = useConsentRegister();
  const role = session?.roleKey ?? "";
  const rightsAllowed = canReadRightsPackets(role);
  const [packets, setPackets] = useState<RightsPacket[] | null>(null);

  // A different viewer starts from "not loaded". A workspace reload (T527)
  // re-reads in place: the packets already on screen stay until the new
  // read lands, so readiness never flashes "unavailable" mid-refresh.
  useEffect(() => {
    setPackets(null);
  }, [api, session, rightsAllowed]);

  useEffect(() => {
    let live = true;
    if (!session || !rightsAllowed) return () => { live = false; };
    api.listRightsPackets().then(
      (rows) => { if (live) setPackets(Array.isArray(rows) ? rows : null); },
      () => { if (live) setPackets(null); },
    );
    return () => { live = false; };
    // Re-read when the workspace refreshes (a packet signed elsewhere).
  }, [api, session, rightsAllowed, workspace, version]);

  const registerValue = register.kind === "ready" ? register.register : null;
  const renewalsVisible = canSeeRenewals(role);

  return useCallback(
    (individualId: string) => {
      const stack = workspace?.planStacks?.find((row) => row.individualId === individualId) ?? null;
      return individualReadinessFrom({
        individualId,
        register: registerValue,
        rightsPackets: rightsAllowed ? packets : null,
        // Renewals outside the viewer's access arrive as [] — never read that as "missing".
        planStack: stack && renewalsVisible ? { carePlan: stack.carePlan, carePlanWaiting: stack.carePlanWaiting, renewals: stack.renewals } : null,
        exclusions: stack?.profile?.readinessExclusions ?? [],
        // Admission setup essentials read the same profile + plan stack.
        setup: stack?.profile && renewalsVisible
          ? {
              profile: stack.profile,
              // T455: only staff at the person's current house count, so the
              // item recomputes for the new house after a move.
              staffTraining: trainingAtCurrentHouse(stack.staffTraining ?? [], stack.currentHouseStaffIds),
              // T774: the people the home's own page lists (a deactivated
              // account is on neither).
              staffAtHouse: stack.currentHouseStaffIds && workspace?.staff
                ? workspace.staff.filter((row) => stack.currentHouseStaffIds!.includes(row.id)).length
                : undefined,
            }
          : null,
      });
    },
    [workspace, registerValue, rightsAllowed, packets, renewalsVisible],
  );
}
