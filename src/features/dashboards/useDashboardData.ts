/**
 * useDashboardData — loads every source a role dashboard reads, for the
 * viewer's caseload only, and turns it into one named WorkItem pool.
 *
 * Each source reports loading / ready / failed. The dashboard shows no
 * figure while any source is loading (T43: a partial figure never reads as
 * final), and names any source that failed so an empty list is never
 * mistaken for an all-clear.
 */
import { useEffect, useMemo, useState } from "react";
import { useData } from "../../data/DataProvider";
import type { RoleDashboardKind } from "../../data/dashboard";
import { canSeeGerDashboardRows } from "../../data/dashboard";
import { canViewMedicationOrders } from "../../data/permissions";
import { todayIso } from "../../data/chart";
import { gerNeedsFollowUp, type GerReport } from "../../data/ger";
import { orderExpiry } from "../../data/medicationOrders";
import type { SiteDueItemsResult } from "../../data/dueItems";
import type { HmWeeklyChecklist, MedicationOrderView } from "../../data/types";
import type { Requirement } from "../../domain";
import type { ConsentScoreInput } from "../overview/consentCompliance";
import { siteOperationalDue } from "../siteDetail/siteOperationalDue";
import { canSeeSiteChecklists, canSeeSiteDrills } from "../siteDetail/siteTabs";
import { useTeamComplianceBySiteState, type TeamHouseReadiness } from "../overview/teamCompliance";
import {
  eventWorkItems,
  houseCheckItems,
  individualWorkItems,
  medicationOrderItems,
  siteDueWorkItems,
  siteWideWorkItems,
  staffWorkItems,
  type WorkItem,
  type WorkType,
} from "./workItems";

type Load<T> = { state: "loading" } | { state: "error" } | { state: "ready"; value: T } | { state: "off" };

function useLoad<T>(key: string, enabled: boolean, read: () => Promise<T>): Load<T> {
  const [result, setResult] = useState<Load<T>>({ state: enabled ? "loading" : "off" });
  useEffect(() => {
    if (!enabled) {
      setResult({ state: "off" });
      return;
    }
    let cancelled = false;
    setResult({ state: "loading" });
    read()
      .then((value) => !cancelled && setResult({ state: "ready", value }))
      .catch(() => !cancelled && setResult({ state: "error" }));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);
  return result;
}

/** The item types each role's dashboard covers. */
export const ROLE_TYPES: Record<RoleDashboardKind, WorkType[]> = {
  administrator: ["requirement", "consent", "health", "appointment", "delegation", "medication", "training", "house", "mar", "event"],
  program_manager: ["requirement", "consent", "health", "appointment", "delegation", "medication", "training", "house", "mar", "event"],
  house_manager: ["requirement", "consent", "health", "appointment", "delegation", "medication", "training", "house", "mar", "event"],
  nurse: ["health", "appointment", "delegation", "medication", "mar", "consent"],
};

export interface DashboardData {
  items: WorkItem[];
  /** True while any source is still loading — show no figures. */
  loading: boolean;
  /** Plain names of sources that failed to load. */
  failed: string[];
  /** Completion dates of the in-scope register (trend chart). */
  completedOn: (string | undefined)[];
  people: { id: string; name: string; site: string; siteId: string; color?: string; photoUrl?: string | null }[];
  staff: { id: string; name: string; siteId: string | null; roleKey: string; supervisorId?: string | null }[];
  /** READY / NOT READY per staff member in scope (once loaded). */
  readinessOf: (userId: string) => string | null;
  /** Per-house team readiness (the compliance scores' house rows). */
  teamBySite: ReadonlyMap<string, TeamHouseReadiness>;
  /** Team readiness load: no team figure until "ready". */
  teamState: "loading" | "ready" | "failed";
}

export function useDashboardData(input: {
  kind: RoleDashboardKind;
  sites: { id: string; name: string }[];
  requirements: Requirement[];
  consentScore: ConsentScoreInput;
}): DashboardData {
  const { kind, sites, requirements, consentScore } = input;
  const { api, session, workspace } = useData();
  const today = todayIso();
  const siteKey = sites.map((s) => s.id).join(",");
  const siteIds = useMemo(() => new Set(sites.map((s) => s.id)), [siteKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const people = useMemo(
    () => (workspace?.individuals ?? []).filter((p) => siteIds.has(p.siteId)),
    [workspace, siteIds],
  );
  const staffInScope = useMemo(
    () => (workspace?.staff ?? []).filter((s) => s.siteId != null && siteIds.has(s.siteId)),
    [workspace, siteIds],
  );
  const types = ROLE_TYPES[kind];
  const wantsStaff = types.includes("training");
  const wantsHouse = types.includes("house") && canSeeSiteChecklists(session);
  const wantsEvents = types.includes("event") && canSeeGerDashboardRows(session);
  const wantsOrders = types.includes("medication") && Boolean(session && canViewMedicationOrders(session.roleKey));
  const ready = Boolean(session && workspace && sites.length);

  const team = useTeamComplianceBySiteState(
    ready && wantsStaff ? session : null,
    staffInScope.map((s) => ({ userId: s.id, roleKey: s.roleKey, siteId: s.siteId })),
    ready && wantsStaff ? sites : [],
  );
  const due = useLoad<Map<string, SiteDueItemsResult>>(siteKey, ready, async () =>
    new Map(await Promise.all(sites.map(async (s) => [s.id, await api.getSiteDueItems(s.id)] as const))),
  );
  const checklists = useLoad<Map<string, HmWeeklyChecklist[]>>(siteKey, ready && wantsHouse, async () =>
    new Map(
      await Promise.all(sites.map(async (s) => [s.id, await api.listWeeklyChecklists({ siteId: s.id })] as const)),
    ),
  );
  const ger = useLoad<GerReport[]>(siteKey, ready && wantsEvents, () => api.listAgencyGerReports());
  const orders = useLoad<MedicationOrderView[]>(siteKey, ready && wantsOrders, () => api.listMedicationOrderWorklist());

  const consentLoading = consentScore.kind === "unknown";
  const staffLoading = wantsStaff && !team.loaded;
  const sources: [string, Load<unknown>][] = [
    ["MAR & shift notes", due],
    ["House checks & drills", checklists],
    ["Event reports", ger],
    ["Medication orders", orders],
  ];
  const loading =
    !ready || consentLoading || staffLoading || sources.some(([, l]) => l.state === "loading");
  const failed = [
    ...sources.filter(([, l]) => l.state === "error").map(([name]) => name),
    ...(wantsStaff && team.failed ? ["Staff readiness"] : []),
  ];

  const scopedRequirements = useMemo(() => {
    const names = new Set(sites.map((s) => s.name));
    return [
      ...requirements.filter((r) => names.has(r.site)),
      ...(consentScore.kind === "ready" ? consentScore.items.filter((r) => names.has(r.site)) : []),
    ];
  }, [requirements, consentScore, siteKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const items = useMemo(() => {
    if (!workspace || !session) return [];
    const all: WorkItem[] = [
      ...individualWorkItems({ people, sites, requirements: scopedRequirements, planStacks: workspace.planStacks, today }),
      ...siteWideWorkItems({ sites, requirements: scopedRequirements }),
    ];
    if (wantsStaff && team.loaded && !team.failed) {
      all.push(...staffWorkItems({ staff: staffInScope, sites, verdicts: team.byStaff, today }));
    }
    if (due.state === "ready") {
      for (const site of sites) {
        const result = due.value.get(site.id);
        if (result) all.push(...siteDueWorkItems(site, result, people));
      }
    }
    if (wantsHouse && checklists.state === "ready") {
      const now = new Date();
      for (const site of sites) {
        all.push(
          ...houseCheckItems(
            site,
            siteOperationalDue({
              siteId: site.id,
              today,
              now,
              monthly: workspace.monthly,
              deadlines: workspace.monthlyDue,
              checklists: checklists.value.get(site.id) ?? [],
              audits: [],
              showSafety: true,
              showDrills: canSeeSiteDrills(session),
            }),
          ),
        );
      }
    }
    if (ger.state === "ready") {
      all.push(
        ...eventWorkItems({
          reports: ger.value,
          needsFollowUp: ((r: GerReport) => gerNeedsFollowUp(r, new Date())) as (r: never) => boolean,
          sites,
          people,
          today,
        }),
      );
    }
    if (orders.state === "ready") {
      all.push(
        ...medicationOrderItems({
          orders: orders.value,
          expiryOf: ((o: MedicationOrderView) => orderExpiry(o, today)) as (o: never) => string,
          people,
          sites,
        }),
      );
    }
    // Every item must sit at a house in scope (defence in depth).
    return all.filter((i) => types.includes(i.type) && i.siteId != null && siteIds.has(i.siteId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace, session, people, scopedRequirements, team.loaded, team.failed, team.byStaff, due, checklists, ger, orders, siteKey, kind, today]);

  return {
    items,
    loading,
    failed,
    completedOn: scopedRequirements.map((r) => r.completedAt),
    people,
    staff: (workspace?.staff ?? []).map((s) => ({
      id: s.id,
      name: s.name,
      siteId: s.siteId,
      roleKey: s.roleKey,
      supervisorId: s.supervisorId ?? null,
    })),
    readinessOf: (userId) => {
      const v = team.byStaff.get(userId);
      return v ? (v.verdict === "ready" ? "READY" : "NOT READY") : null;
    },
    teamBySite: team.bySite,
    teamState: !wantsStaff ? "ready" : !team.loaded ? "loading" : team.failed ? "failed" : "ready",
  };
}
