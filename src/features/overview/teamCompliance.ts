/**
 * teamCompliance.ts — per-house team readiness for the Overview's house
 * donut cards (founder design, 2026-10-29: the manager lever — a manager
 * should see their team's personal compliance inside the house view).
 *
 * HR P0 (H-17/H-18, 2026-12-05): each visible house staff member is read
 * through the ONE readiness engine (readStaffReadiness →
 * data/staffReadiness.ts), the same verdict the Staff list, Team
 * Compliance and My Compliance show. The house line reports READY / NOT
 * READY counts plus the existing roll-up counts (teamComplianceSummary:
 * fully current means no missing/expired requirement). Re-derives when
 * readiness evidence changes in the session (HR verification).
 */
import { useContext, useEffect, useMemo, useState } from "react";
import { DataContext } from "../../data/DataProvider";
import type { ReadinessResult } from "../../data/hr";
import { createHrStore } from "../../data/hrStore";
import type { ReadinessApi } from "../../data/staffReadiness";
import type { SessionUser } from "../../data/types";
import { staffVisibleTo } from "../../data/dashboard";
import {
  teamComplianceSummary,
  teamReadinessCounts,
  type TeamComplianceSummary,
  type TeamReadinessCounts,
} from "../personalCompliance/personalCompliance";
import type { StaffReadiness } from "../../data/staffReadiness";
import { settleWithin } from "../../data/settleWithin";
import {
  READINESS_LIMIT_MS,
  ReadinessDepsContext,
  readStaffReadiness,
  useReadinessRevision,
} from "../readiness/useStaffReadiness";

export interface TeamStaffEntry {
  userId: string;
  roleKey: string;
  siteId: string | null;
}

/**
 * T170 (partner QA, 2026-12-10): THE staff population for team readiness.
 *
 * Employee Hub → Team Compliance and the Overview's house readiness cards
 * used to read different staff lists — the hub the viewer's visible staff
 * directory (staffVisibleTo), the house cards the raw workspace roster —
 * and only the hub's list was ever shown whole. Both surfaces now take
 * their population from here: the one staff-directory rule
 * (staffVisibleTo), with each member's house being their membership home
 * site (the same home basis the Staff page and Binder Board label).
 */
export function teamReadinessPopulation<T extends { id: string; siteId: string | null }>(
  session: SessionUser | null,
  workspace: { staff?: T[]; assignmentSiteIds?: string[] } | null | undefined,
): T[] {
  if (!session) return [];
  return staffVisibleTo(session, workspace?.staff ?? [], workspace?.assignmentSiteIds ?? []);
}

/** How the population splits across the houses on screen. */
export function housePopulationSplit(
  population: ReadonlyArray<{ siteId: string | null }>,
  sites: ReadonlyArray<{ id: string }>,
): { total: number; housed: number; unhoused: number } {
  const ids = new Set(sites.map((s) => s.id));
  const housed = population.filter((s) => s.siteId != null && ids.has(s.siteId)).length;
  return { total: population.length, housed, unhoused: population.length - housed };
}

export type TeamHouseReadiness = TeamComplianceSummary & TeamReadinessCounts;

export function useTeamComplianceBySite(
  session: SessionUser | null,
  staff: TeamStaffEntry[],
  sites: { id: string; name: string }[],
): Map<string, TeamHouseReadiness> {
  return useTeamComplianceBySiteState(session, staff, sites).bySite;
}

/**
 * The same per-house readiness, plus whether it has settled for the
 * current inputs — role homes show a loading state instead of a partial
 * count while verdicts load (T43 consistency rule). `failed` is true
 * when the read threw: callers must not present the empty map as
 * "no staff need attention".
 */
export function useTeamComplianceBySiteState(
  session: SessionUser | null,
  staff: TeamStaffEntry[],
  sites: { id: string; name: string }[],
  /**
   * T170: also read verdicts for staff with no home among `sites`, so a
   * caller can report the whole population (byStaff) beside the houses.
   */
  options: { includeUnhoused?: boolean } = {},
): {
  bySite: Map<string, TeamHouseReadiness>;
  /** Each in-scope staff member's verdict (named dashboard lists). */
  byStaff: Map<string, StaffReadiness>;
  loaded: boolean;
  failed: boolean;
} {
  const data = useContext(DataContext);
  const provided = useContext(ReadinessDepsContext);
  const api =
    provided?.api !== undefined
      ? provided.api
      : ((data?.api ?? null) as ReadinessApi | null);
  const providedStore = provided?.store;
  const store = useMemo(
    () =>
      providedStore ??
      (session
        ? createHrStore({
            agencyId: session.agencyId,
            userId: session.userId,
            roleKey: session.roleKey,
          })
        : null),
    [providedStore, session],
  );
  const revision = useReadinessRevision();
  const [bySite, setBySite] = useState<Map<string, TeamHouseReadiness>>(new Map());
  const [byStaff, setByStaff] = useState<Map<string, StaffReadiness>>(new Map());
  const [settledKey, setSettledKey] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  // Stable dependency keys: the caller passes fresh array literals.
  const siteIdsKey = sites.map((s) => s.id).join(",");
  const staffKey = staff.map((s) => `${s.userId}:${s.siteId ?? ""}:${s.roleKey}`).join(",");

  const includeUnhoused = Boolean(options.includeUnhoused);
  const inputKey = `${siteIdsKey}|${staffKey}|${revision}|${includeUnhoused}`;

  useEffect(() => {
    if (!store || !session || sites.length === 0) {
      setBySite(new Map());
      setByStaff(new Map());
      setFailed(false);
      setSettledKey(inputKey);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const members = staff.filter((s) => sites.some((site) => site.id === s.siteId));
        const subjects = includeUnhoused ? staff : members;
        // T745: the same limit the single-person verdicts have (T580), so a
        // read that never answers says it failed.
        const verdicts = await settleWithin(
          readStaffReadiness(
            store,
            api,
            session,
            subjects.map((m) => ({ userId: m.userId, roleKey: m.roleKey })),
            revision,
          ),
          READINESS_LIMIT_MS,
        );
        const next = new Map<string, TeamHouseReadiness>();
        for (const site of sites) {
          const houseStaff = members.filter((s) => s.siteId === site.id);
          if (houseStaff.length === 0) continue;
          const results = houseStaff
            .map((m) => verdicts.get(m.userId))
            .filter((v): v is NonNullable<typeof v> => Boolean(v));
          const rollups: ReadinessResult[][] = results.map((r) => r.requirements);
          next.set(site.id, {
            ...teamComplianceSummary(rollups),
            ...teamReadinessCounts(results),
          });
        }
        if (!cancelled) {
          setBySite(next);
          setByStaff(verdicts);
          setFailed(false);
          setSettledKey(inputKey);
        }
      } catch {
        // The line is an enhancement on the house card; a failed load
        // leaves it off rather than failing the Overview.
        if (!cancelled) {
          setBySite(new Map());
          setByStaff(new Map());
          setFailed(true);
          setSettledKey(inputKey);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, api, siteIdsKey, staffKey, revision, includeUnhoused]);

  return { bySite, byStaff, loaded: settledKey === inputKey, failed };
}
