/**
 * NurseHome — the nurse's role home (founder order, 2026-12-07, with the
 * founder's health-tracking addition at 13:51 CST). It renders under the
 * Overview's personal-compliance card for a nurse and on the phone home,
 * for the Individuals at the nurse's sites only:
 *
 *  - Medication work: orders awaiting nurse review (drafts + active
 *    orders at or past their review date — the Medication orders
 *    worklist rule) and today's MAR (marks on time / late / missed +
 *    doses past their window with no mark).
 *  - Clinical tracking: appointments this week and past visits not
 *    closed out.
 *  - Health maintenance, per Individual: annual physicals, dental exams,
 *    vision exams (the chart's clinical renewals) and immunizations
 *    (flu-shot renewal + each vaccine's latest Health-tracking next-due).
 *  - Delegation oversight: active / pending / expired (one vocabulary).
 *
 * Measures with no data model in the product today (labs due dates,
 * controlled-substance count schedule, PRN follow-up list, vitals/weights
 * schedule) are deliberately left OUT — no tile is shown for a source
 * that does not exist.
 *
 * Scope: `sites` is the viewer's sitesVisibleTo list — a nurse's
 * membership home plus active assignment sites (the existing rule; a
 * nurse is never widened here). Individuals are those living there.
 */
import { useEffect, useMemo, useState } from "react";
import { Stethoscope } from "lucide-react";
import { useData } from "../../data/DataProvider";
import { pageVisible } from "../../data/status";
import { todayIso } from "../../data/chart";
import type { SiteDueItemsResult } from "../../data/dueItems";
import type { HealthTrackEntry } from "../../data/healthTrack";
import type { MedDoseMark, MedicationOrderView } from "../../data/types";
import RoleTile, { donutLines, type StatusLine, type TileState } from "./RoleTile";
import {
  HEALTH_MAINTENANCE_MEASURES,
  appointmentTally,
  delegationTally,
  formatIsoDate,
  immunizationTally,
  marTodayTally,
  orderReviewTally,
  renewalTally,
  roleHomeKind,
  tallySegments,
  type StatusTally,
} from "./roleHome";
import "./roleHome.css";

type Load<T> = { state: "loading" } | { state: "error" } | { state: "ready"; value: T };

function useLoad<T>(key: string, enabled: boolean, read: () => Promise<T>): Load<T> {
  const [result, setResult] = useState<Load<T>>({ state: "loading" });
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setResult({ state: "loading" });
    read()
      .then((value) => {
        if (!cancelled) setResult({ state: "ready", value });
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

function nextLine(tally: StatusTally): string | null {
  if (!tally.next) return tally.total ? "Nothing due in the next 30 days." : null;
  const when = formatIsoDate(tally.next.date);
  return tally.overdue
    ? `Most overdue: ${tally.next.label} · due ${when}`
    : `Next due: ${tally.next.label} · ${when}`;
}

export default function NurseHome({
  sites,
  onNavigate,
  onOpenHouses,
  onOpenPerson,
}: {
  /** The viewer's visible sites (sitesVisibleTo), narrowed to the current focus. */
  sites: { id: string; name: string }[];
  onNavigate: (page: string) => void;
  onOpenHouses: (sites: { id: string; name: string }[]) => void;
  /** Open an Individual's chart by name. */
  onOpenPerson: (name: string) => void;
}) {
  const { api, session, workspace } = useData();
  const isNurse = roleHomeKind(session?.roleKey) === "nurse";
  const enabled = Boolean(isNurse && workspace && sites.length);
  const siteIds = useMemo(() => sites.map((s) => s.id), [sites]);
  const people = useMemo(() => {
    const ids = new Set(siteIds);
    return (workspace?.individuals ?? []).filter((p) => ids.has(p.siteId));
  }, [workspace, siteIds]);
  const peopleKey = people.map((p) => p.id).join(",");
  const today = todayIso();

  const orders = useLoad<MedicationOrderView[]>(peopleKey, enabled, () => api.listMedicationOrderWorklist());
  const marks = useLoad<MedDoseMark[]>(`${peopleKey}|${today}`, enabled, async () =>
    (await Promise.all(people.map((p) => api.getMedDoseMarks(p.id, today)))).flat(),
  );
  const due = useLoad<SiteDueItemsResult[]>(siteIds.join(","), enabled, () =>
    Promise.all(siteIds.map((id) => api.getSiteDueItems(id))),
  );
  const shots = useLoad<Map<string, HealthTrackEntry[]>>(peopleKey, enabled, async () =>
    new Map(
      await Promise.all(
        people.map(
          async (p) => [p.id, await api.listHealthTrackEntries({ individualId: p.id, kind: "immunization" })] as const,
        ),
      ),
    ),
  );

  if (!isNurse || !workspace || !session || !sites.length) return null;

  const individualIds = new Set(people.map((p) => p.id));
  const stacks = workspace.planStacks;
  const siteNoun = sites.length === 1 ? "your site" : `your ${sites.length} sites`;
  const go = (page: string) => (pageVisible(session, page) ? () => onNavigate(page) : () => onOpenHouses(sites));
  const openChartOr = (tally: StatusTally) => {
    const name = tally.next?.label.split(" · ")[0];
    return name && people.some((p) => p.name === name) ? () => onOpenPerson(name) : go("Individuals");
  };

  // Medication orders awaiting review.
  const ordersTally = orders.state === "ready" ? orderReviewTally(orders.value, individualIds, today) : null;
  const orderStatus: StatusTally = ordersTally
    ? {
        current: ordersTally.ok,
        dueSoon: ordersTally.drafts + ordersTally.expiring,
        overdue: ordersTally.expired,
        total: ordersTally.ok + ordersTally.drafts + ordersTally.expiring + ordersTally.expired,
        next: null,
      }
    : { current: 0, dueSoon: 0, overdue: 0, total: 0, next: null };
  const orderSegments = tallySegments(orderStatus, {
    current: "Active, no review due",
    dueSoon: "Draft or review due soon",
    missingOrExpired: "Past review date",
  });
  const orderLines: StatusLine[] = ordersTally
    ? [
        { tone: ordersTally.drafts ? "due" : "good", text: `${ordersTally.drafts} draft${ordersTally.drafts === 1 ? "" : "s"} to review and activate` },
        { tone: ordersTally.expiring ? "due" : "good", text: `${ordersTally.expiring} active order${ordersTally.expiring === 1 ? "" : "s"} due for review within 14 days` },
        { tone: ordersTally.expired ? "overdue" : "good", text: `${ordersTally.expired} past the end / review date` },
        { tone: "good", text: `${ordersTally.ok} active with no review due` },
      ]
    : [];

  // MAR today.
  const unmarked = due.state === "ready" ? due.value.reduce((n, d) => n + d.medCount, 0) : 0;
  const scopedMarks =
    marks.state === "ready" ? marks.value.filter((m) => individualIds.has(m.individualId)) : [];
  const mar = marTodayTally(scopedMarks, unmarked);
  const marSegments = tallySegments(mar, {
    current: "Marked on time",
    dueSoon: "Marked late",
    missingOrExpired: "Missed or unmarked",
  });

  const visits = appointmentTally(stacks, individualIds, today);
  const visitLines: StatusLine[] = [
    { tone: visits.thisWeek ? "due" : "good", text: `${visits.thisWeek} scheduled in the next 7 days` },
    visits.awaitingCloseOut
      ? { tone: "overdue", text: `${visits.awaitingCloseOut} past visit${visits.awaitingCloseOut === 1 ? "" : "s"} not marked complete — follow-up and notes due` }
      : { tone: "good", text: "Every past visit is closed out" },
  ];

  const immunizations =
    shots.state === "ready" ? immunizationTally(stacks, individualIds, shots.value, today) : null;

  const delegations = delegationTally(stacks, individualIds, today);
  const delegationStatus: StatusTally = {
    current: delegations.active,
    dueSoon: delegations.pending,
    overdue: delegations.expired,
    total: delegations.active + delegations.pending + delegations.expired,
    next: null,
  };
  const delegationSegments = tallySegments(delegationStatus, {
    current: "Active",
    dueSoon: "Pending signatures",
    missingOrExpired: "Expired or rescinded",
  });

  return (
    <section className="panel role-home" aria-label="My clinical work">
      <div className="panel-heading">
        <div>
          <h2>
            <Stethoscope size={16} /> My clinical work
          </h2>
          <p>
            The Individuals at {siteNoun} ({people.length}). Each tile opens the page where the work lives.
          </p>
        </div>
      </div>

      <div className="role-home-section">
        <h3>Medication work</h3>
        <div className="role-home-grid">
          <div className="role-home-tiles">
            <RoleTile
              title="Medication orders awaiting review"
              basis="Prescriber orders for the Individuals at your sites: drafts waiting to be reviewed and activated, and active orders within 14 days of or past their end / review date — the Medication orders worklist."
              state={stateOf(orders)}
              donut={{ segments: orderSegments, total: orderStatus.total, unit: "orders" }}
              lines={orderLines}
              drillLabel="Open Medication orders"
              onOpen={go("Medication orders")}
            />
            <RoleTile
              title="MAR today"
              basis="Today's MAR marks (on time, late, missed) plus scheduled doses more than an hour past their time with no mark — the house due list."
              state={stateOf(marks, due)}
              donut={{ segments: marSegments, total: mar.total, unit: "doses" }}
              lines={donutLines(marSegments, mar.total)}
              drillLabel="Open the house"
              onOpen={() => onOpenHouses(sites)}
            />
          </div>
        </div>
      </div>

      <div className="role-home-section">
        <h3>Clinical tracking</h3>
        <div className="role-home-grid">
          <div className="role-home-tiles">
            <RoleTile
              title="Health appointments"
              basis="Scheduled visits for the Individuals at your sites, from the Appointments calendar. A past visit stays open until it is marked complete with its notes."
              state="ready"
              figure={{ value: visits.thisWeek, noun: "this week" }}
              lines={visitLines}
              next={visits.next ? `Next: ${visits.next.label} · ${formatIsoDate(visits.next.date)}` : null}
              drillLabel="Open Appointments"
              onOpen={go("Appointments")}
            />
            <RoleTile
              title="Delegation oversight"
              basis="Nursing delegations on the charts of the Individuals at your sites, in the Delegations page's status words."
              state="ready"
              donut={{ segments: delegationSegments, total: delegationStatus.total, unit: "delegations" }}
              lines={donutLines(delegationSegments, delegationStatus.total)}
              drillLabel="Open Delegations"
              onOpen={go("Delegations")}
            />
          </div>
        </div>
      </div>

      <div className="role-home-section">
        <h3>Health maintenance</h3>
        <div className="role-home-grid">
          <div className="role-home-tiles">
            {HEALTH_MAINTENANCE_MEASURES.map(({ kind, title }) => {
              const tally = renewalTally(stacks, individualIds, kind);
              const segments = tallySegments(tally);
              return (
                <RoleTile
                  key={kind}
                  title={title}
                  basis={`One per Individual at your sites, from the chart's Health card renewal (due soon = within its reminder window). Recording the exam on the chart moves the next due date.`}
                  state="ready"
                  donut={{ segments, total: tally.total, unit: "people" }}
                  lines={donutLines(segments, tally.total)}
                  next={nextLine(tally)}
                  drillLabel={tally.next ? "Open the chart" : "Open Individuals"}
                  onOpen={openChartOr(tally)}
                />
              );
            })}
            <RoleTile
              title="Immunizations"
              basis="Each Individual's flu-shot renewal plus every vaccine logged in Health tracking, read from its latest dose's next-due date (due soon = within 30 days; no next-due date = no dose scheduled)."
              state={stateOf(shots)}
              donut={
                immunizations
                  ? { segments: tallySegments(immunizations), total: immunizations.total, unit: "vaccines" }
                  : undefined
              }
              lines={immunizations ? donutLines(tallySegments(immunizations), immunizations.total) : []}
              next={immunizations ? nextLine(immunizations) : null}
              drillLabel={immunizations?.next ? "Open the chart" : "Open Individuals"}
              onOpen={immunizations ? openChartOr(immunizations) : go("Individuals")}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
