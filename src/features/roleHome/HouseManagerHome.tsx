/**
 * HouseManagerHome — the House Manager's role home (founder order,
 * 2026-12-07). It renders directly under the Overview's House compliance
 * donuts (HouseComplianceDonuts — the per-house score, unchanged, so the
 * house number here is the same number every other surface shows) and adds
 * the manager's working picture for THEIR houses only:
 *
 *  - Team: staff readiness at their houses (the one readiness engine).
 *  - Due this week: house work (weekly checklist incl. service log, drills,
 *    home safety — siteOperationalDue, the Site detail due list) and
 *    medication counts (the home's supply status).
 *  - Needs you: unmarked doses past their window + missing shift notes
 *    (getSiteDueItems), event reports awaiting review / open follow-up,
 *    and appointments this week.
 *
 * Scope: `sites` is the viewer's sitesVisibleTo list (membership home plus
 * active assignment sites — the existing access model). Every tally drops
 * rows outside it. Tiles show a loading state while their inputs load and
 * never a partial figure.
 */
import { useEffect, useMemo, useState } from "react";
import { House } from "lucide-react";
import { useData } from "../../data/DataProvider";
import { pageVisible } from "../../data/status";
import { todayIso } from "../../data/chart";
import type { SiteDueItemsResult } from "../../data/dueItems";
import type { GerReport } from "../../data/ger";
import type { HmWeeklyChecklist, MedSupplyStatus } from "../../data/types";
import { siteOperationalDue } from "../siteDetail/siteOperationalDue";
import { canSeeSiteChecklists, canSeeSiteDrills } from "../siteDetail/siteTabs";
import { useTeamComplianceBySiteState } from "../overview/teamCompliance";
import { METER_COLORS } from "../../components/meterTones";
import RoleTile, { donutLines, type StatusLine, type TileState } from "./RoleTile";
import {
  appointmentTally,
  formatIsoDate,
  gerTally,
  houseWorkTally,
  roleHomeKind,
  tallySegments,
  type StatusTally,
} from "./roleHome";
import "./roleHome.css";

type Load<T> = { state: "loading" } | { state: "error" } | { state: "ready"; value: T };

function useSiteLoad<T>(
  siteIds: string[],
  enabled: boolean,
  read: (siteId: string) => Promise<T>,
): Load<Map<string, T>> {
  const [result, setResult] = useState<Load<Map<string, T>>>({ state: "loading" });
  const key = siteIds.join(",");
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setResult({ state: "loading" });
    Promise.all(siteIds.map(async (id) => [id, await read(id)] as const))
      .then((rows) => {
        if (!cancelled) setResult({ state: "ready", value: new Map(rows) });
      })
      .catch(() => {
        if (!cancelled) setResult({ state: "error" });
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);
  return result;
}

function stateOf(...loads: { state: TileState }[]): TileState {
  if (loads.some((l) => l.state === "error")) return "error";
  if (loads.some((l) => l.state === "loading")) return "loading";
  return "ready";
}

export default function HouseManagerHome({
  sites,
  onNavigate,
  onOpenHouses,
  onOpenEventReports,
}: {
  /** The viewer's visible sites (sitesVisibleTo), narrowed to the current focus. */
  sites: { id: string; name: string }[];
  /** Open a page (desktop navigate, or the phone shell's openPage). */
  onNavigate: (page: string) => void;
  /** Open the house page for these houses (one house → that house). */
  onOpenHouses: (sites: { id: string; name: string }[]) => void;
  /**
   * Where the Event reports tile drills. Defaults to scrolling to the
   * Overview's event-report sections below (desktop).
   */
  onOpenEventReports?: () => void;
}) {
  const { api, session, workspace } = useData();
  const isHm = roleHomeKind(session?.roleKey) === "house_manager";
  const enabled = Boolean(isHm && workspace && sites.length);
  const siteIds = useMemo(() => sites.map((s) => s.id), [sites]);
  const siteIdSet = useMemo(() => new Set(siteIds), [siteIds]);
  const showChecklists = canSeeSiteChecklists(session);

  const team = useTeamComplianceBySiteState(
    enabled ? session : null,
    (workspace?.staff ?? []).map((s) => ({ userId: s.id, roleKey: s.roleKey, siteId: s.siteId })),
    enabled ? sites : [],
  );
  const due = useSiteLoad<SiteDueItemsResult>(siteIds, enabled, (id) => api.getSiteDueItems(id));
  const supply = useSiteLoad<MedSupplyStatus>(siteIds, enabled, (id) => api.getMedicationSupplyStatus(id));
  const checklists = useSiteLoad<HmWeeklyChecklist[]>(siteIds, enabled && showChecklists, (id) =>
    api.listWeeklyChecklists({ siteId: id }),
  );
  const [ger, setGer] = useState<Load<GerReport[]>>({ state: "loading" });
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setGer({ state: "loading" });
    api
      .listAgencyGerReports()
      .then((rows) => !cancelled && setGer({ state: "ready", value: rows }))
      .catch(() => !cancelled && setGer({ state: "error" }));
    return () => {
      cancelled = true;
    };
  }, [api, enabled, siteIds.join(",")]);

  if (!isHm || !workspace || !session || !sites.length) return null;

  const today = todayIso();
  const now = new Date();
  const individualIds = new Set(
    workspace.individuals.filter((p) => siteIdSet.has(p.siteId)).map((p) => p.id),
  );
  const houseNoun = sites.length === 1 ? "your house" : `your ${sites.length} houses`;

  // Team readiness — READY / NOT READY across the manager's houses.
  let ready = 0;
  let notReady = 0;
  for (const id of siteIds) {
    const row = team.bySite.get(id);
    if (row) {
      ready += row.ready;
      notReady += row.notReady;
    }
  }
  const teamTally: StatusTally = {
    current: ready,
    dueSoon: 0,
    overdue: notReady,
    total: ready + notReady,
    next: null,
  };
  const teamSegments = tallySegments(teamTally, { current: "Ready", missingOrExpired: "Not ready" }).filter(
    (s) => s.key !== "dueSoon",
  );
  const teamState: TileState = team.failed ? "error" : team.loaded ? "ready" : "loading";

  // House work due (weekly checklist + service log, drills, home safety).
  const workRows =
    checklists.state === "ready"
      ? siteIds.flatMap((siteId) =>
          siteOperationalDue({
            siteId,
            today,
            now,
            monthly: workspace.monthly,
            deadlines: workspace.monthlyDue,
            checklists: checklists.value.get(siteId) ?? [],
            audits: [],
            showSafety: showChecklists,
            showDrills: canSeeSiteDrills(session),
          }),
        )
      : [];
  const work = houseWorkTally(workRows);
  const workOverdue = work.reduce((n, w) => n + w.overdue, 0);
  const workLines: StatusLine[] = work.length
    ? work.map((w) => ({
        tone: w.overdue ? "overdue" : "due",
        text: `${w.title}: ${w.open} open${w.overdue ? ` · ${w.overdue} overdue` : ""}`,
      }))
    : [{ tone: "good", text: "Nothing open this week" }];

  // Medication counts — the home's supply status, worst first.
  let ok = 0;
  let low = 0;
  let critical = 0;
  let out = 0;
  let needsCount = 0;
  if (supply.state === "ready") {
    for (const s of supply.value.values()) {
      ok += s.okCount;
      low += s.lowCount;
      critical += s.criticalCount;
      out += s.outCount;
      needsCount += s.needsCount.length;
    }
  }
  const supplyTally: StatusTally = {
    current: ok,
    dueSoon: low,
    overdue: critical + out,
    total: ok + low + critical + out + needsCount,
    next: null,
  };
  const supplySegments = tallySegments(supplyTally, {
    current: "Enough on hand",
    dueSoon: "Low",
    missingOrExpired: "Critical or out",
  });
  // Never counted, marked unknown or out of date: part of the whole, so the
  // "enough on hand" share is not read off the counted ones alone.
  if (needsCount > 0) {
    supplySegments.push({
      key: "needsCount",
      label: "Needs a count",
      count: needsCount,
      color: METER_COLORS.later,
    });
  }

  // Needs you: unmarked doses past window + missing shift notes today.
  let unmarked = 0;
  let notes = 0;
  // T558: every home in view had nobody scheduled today.
  let noShiftsAnywhere = false;
  if (due.state === "ready") {
    const values = [...due.value.values()];
    for (const d of values) {
      unmarked += d.medCount;
      notes += d.shiftNoteCount;
    }
    noShiftsAnywhere = values.length > 0 && values.every((d) => d.noShiftsScheduled === true);
  }
  const marLines: StatusLine[] = [
    unmarked
      ? { tone: "overdue", text: `${unmarked} scheduled dose${unmarked === 1 ? "" : "s"} past the window with no MAR mark` }
      : { tone: "good", text: "Every dose past its window has a MAR mark" },
    notes
      ? { tone: "overdue", text: `${notes} shift note${notes === 1 ? "" : "s"} missing` }
      : noShiftsAnywhere
        ? { tone: "due", text: "No one is scheduled today, so no shift notes are owed" }
        : { tone: "good", text: "No shift notes missing" },
  ];

  const events = ger.state === "ready" ? gerTally(ger.value, siteIdSet, now) : { awaitingReview: 0, followUpOpen: 0, overdue: 0 };
  const eventLines: StatusLine[] = [
    ...(events.overdue ? [{ tone: "overdue" as const, text: `${events.overdue} past ${events.overdue === 1 ? "its" : "their"} deadline` }] : []),
    events.awaitingReview
      ? { tone: "due", text: `${events.awaitingReview} awaiting review` }
      : { tone: "good", text: "None awaiting review" },
    events.followUpOpen
      ? { tone: "overdue", text: `${events.followUpOpen} follow-up${events.followUpOpen === 1 ? "" : "s"} still open` }
      : { tone: "good", text: "No open follow-ups" },
  ];

  const visits = appointmentTally(workspace.planStacks, individualIds, today);
  const visitLines: StatusLine[] = [
    { tone: visits.thisWeek ? "due" : "good", text: `${visits.thisWeek} scheduled in the next 7 days` },
    visits.awaitingCloseOut
      ? { tone: "overdue", text: `${visits.awaitingCloseOut} past visit${visits.awaitingCloseOut === 1 ? "" : "s"} not marked complete` }
      : { tone: "good", text: "Every past visit is closed out" },
  ];

  const openSites = () => onOpenHouses(sites);
  const go = (page: string, fallback: () => void = openSites) =>
    pageVisible(session, page) ? () => onNavigate(page) : fallback;

  return (
    <section className="panel role-home" aria-label="My houses this week">
      <div className="panel-heading">
        <div>
          <h2>
            <House size={16} /> My houses this week
          </h2>
          <p>Only {houseNoun}. Each tile opens the page where the work lives.</p>
        </div>
      </div>

      <div className="role-home-section">
        <h3>Team</h3>
        <div className="role-home-grid">
          <div className="role-home-tiles">
            <RoleTile
              title="Staff readiness"
              basis={`Staff whose home is ${houseNoun}, read through the same readiness check as the Staff list (training, certifications and required documents).`}
              state={teamState}
              donut={{ segments: teamSegments, total: teamTally.total }}
              lines={donutLines(teamSegments, teamTally.total)}
              drillLabel="Open Staff"
              onOpen={go("Staff")}
            />
          </div>
        </div>
      </div>

      <div className="role-home-section">
        <h3>Due this week</h3>
        <div className="role-home-grid">
          <div className="role-home-tiles">
            {showChecklists && (
              <RoleTile
                title="House checklists & drills"
                basis="Open weekly checklists (including the service log), emergency drills and home safety reports for this month and earlier — the Site detail due list."
                state={stateOf(checklists)}
                figure={{ value: workRows.length, noun: workOverdue ? `open · ${workOverdue} overdue` : "open" }}
                lines={workLines}
                drillLabel="Open Weekly checklist"
                onOpen={go("Weekly checklist")}
              />
            )}
            <RoleTile
              title="Medication counts"
              basis="Each medication's on-hand count projected from its last recorded count, deliveries and MAR doses — the weekly checklist's supply check."
              state={stateOf(supply)}
              donut={{ segments: supplySegments, total: supplyTally.total }}
              lines={donutLines(supplySegments, supplyTally.total)}
              drillLabel="Open Supply forecast"
              onOpen={go("Supply forecast")}
            />
          </div>
        </div>
      </div>

      <div className="role-home-section">
        <h3>Needs you</h3>
        <div className="role-home-grid">
          <div className="role-home-tiles">
            <RoleTile
              title="MAR & shift notes today"
              basis="Today's scheduled doses more than an hour past their time with no Given / Missed / LOA / On hold mark, and shift notes owed for finished shifts — the Site detail due list."
              state={stateOf(due)}
              figure={{ value: unmarked + notes, noun: "open" }}
              lines={marLines}
              drillLabel="Open the house"
              onOpen={openSites}
            />
            <RoleTile
              title="Event reports"
              basis="General event reports at your houses: submitted and waiting for a decision, or approved with follow-up not yet resolved."
              state={stateOf(ger)}
              figure={{ value: events.awaitingReview + events.followUpOpen, noun: "open" }}
              lines={eventLines}
              drillLabel="Show event reports"
              onOpen={
                onOpenEventReports ??
                (() =>
                  document
                    .querySelector(".ger-dashboard-panel")
                    ?.scrollIntoView({ behavior: "smooth", block: "start" }))
              }
            />
            <RoleTile
              title="Appointments"
              basis="Scheduled visits for the Individuals at your houses, from the Appointments calendar."
              state="ready"
              figure={{ value: visits.thisWeek, noun: "this week" }}
              lines={visitLines}
              next={visits.next ? `Next: ${visits.next.label} · ${formatIsoDate(visits.next.date)}` : null}
              drillLabel="Open Appointments"
              onOpen={go("Appointments")}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
