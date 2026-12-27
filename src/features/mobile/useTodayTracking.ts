/**
 * Today's tracking — one fetch pass over the existing APIs that feeds the
 * mobile home's donut card, greeting summary, and up-next med passes.
 *
 * Everything is scoped to the picked home and to Central today, and every
 * category is gated by the same helpers the tiles use: a category the
 * role cannot see is never fetched and never shown. A category whose API
 * read fails is omitted rather than guessed at — the donut only ever
 * pictures numbers that were actually read.
 *
 * Denominators (chosen for defensibility, documented in the PR body):
 * - Medications: doses with a recorded dose mark today (capped per
 *   person at that person's scheduled total) over total scheduled doses
 *   today, from the MAR getters the mobile MAR itself uses. Dose
 *   exceptions are deliberately excluded — they carry no dose-time/mark
 *   linkage, so a dose the MAR still shows "Not yet given" must not
 *   count as recorded here. They remain visible on the MAR's Other tab.
 * - ISP Data: Individuals with an entry recorded today over Individuals
 *   with an active (selectable) plan at this home — one entry per person
 *   per day is the collection expectation, so people are the unit. The
 *   entries counted here are the home's shift notes; there is no separate
 *   shift-notes category (a note has no expected daily count, so it could
 *   never carry a denominator anyway).
 * - Checklists: items answered on this week's checklist for the home
 *   over its total items, when a checklist covers the current week.
 */
import { useEffect, useState } from "react";
import type { ComplyraApi } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import { canSeeMeds } from "../../data/chart";
import { canSeeControlledCounts, controlledCountDueItems } from "../../data/controlledCounts";
import type { SiteDueItem } from "../../data/dueItems";
import { canSeeShiftNotes } from "../../data/permissions";
import { centralTodayIso, groupPasses, shiftIsoDate } from "./mar";
import { planStatus } from "./isp";
import {
  buildTrackingSummary,
  summarizeMedicationDay,
  type MedicationDayPerson,
  type TrackingCategory,
  type TrackingSummary,
} from "./today";
import type { WorkspaceIndividual } from "./types";
import { HOME_LOAD_LIMIT_MS, settleWithin } from "../../data/settleWithin";

export interface TodayPass {
  personId: string;
  personName: string;
  doseTime: string;
  total: number;
  recorded: number;
  given: number;
}

export interface TodayTracking {
  loading: boolean;
  summary: TrackingSummary;
  passes: TodayPass[];
  /** Scheduled doses still unrecorded today; null when meds are not tracked. */
  medsLeft: number | null;
  /** Controlled count work at this home: due, waiting on a signature, off or missed. */
  controlledCount: SiteDueItem[];
}

const EMPTY: TodayTracking = {
  loading: true,
  summary: buildTrackingSummary([]),
  passes: [],
  medsLeft: null,
  controlledCount: [],
};

const MEDICATIONS_COLOR = "#3f5c3b"; // --moss
const ISP_COLOR = "#8b5e3c"; // --clay
const CHECKLIST_COLOR = "#6f815c"; // --sage

/**
 * One read of a home's day. The phone calls it through the hook below; the
 * demo seed's checks call it directly, so they read what the phone shows.
 */
export async function loadTodayTracking({
  api,
  roleKey,
  siteId,
  people,
  canChecklist,
}: {
  api: Pick<
    ComplyraApi,
    "getSiteShiftNotes" | "getMedInventory" | "getMedDoseMarks" | "getIspData" | "listWeeklyChecklists" | "getControlledCount"
  >;
  roleKey: SessionUser["roleKey"];
  siteId: string;
  people: Pick<WorkspaceIndividual, "id" | "name">[];
  canChecklist: boolean;
}): Promise<TodayTracking> {
  const todayIso = centralTodayIso();
  const canMeds = canSeeMeds(roleKey);
  const canNotes = canSeeShiftNotes(roleKey);

  // T580: every read is bounded and the four parts load side by side,
  // so the card always resolves (within HOME_LOAD_LIMIT_MS) with whatever
  // answered. A part that fails or times out simply stays off the card,
  // as an unreadable part always has.
  const within = <T,>(promise: Promise<T>) => settleWithin(promise, HOME_LOAD_LIMIT_MS);

  // Site notes feed the ISP fraction (entries are shift notes).
  const notesPart = canNotes
    ? within(api.getSiteShiftNotes(siteId)).catch(
        () => [] as Awaited<ReturnType<ComplyraApi["getSiteShiftNotes"]>>,
      )
    : Promise.resolve([] as Awaited<ReturnType<ComplyraApi["getSiteShiftNotes"]>>);

  const medsPart = (async () => {
    if (!(canMeds && people.length > 0)) return null;
    const personDays: MedicationDayPerson[] = [];
    const allPasses: TodayPass[] = [];
    await Promise.all(
      people.map(async (person) => {
        try {
          const [inventory, marks] = await Promise.all([
            within(api.getMedInventory(person.id)),
            within(api.getMedDoseMarks(person.id, todayIso)),
          ]);
          const personPasses = groupPasses(inventory, marks, todayIso);
          // Marks only: pass.recorded counts doses carrying a dose
          // mark. Dose exceptions on the inventory are not read here
          // at all — they never complete a scheduled dose.
          personDays.push({
            scheduledTotal: personPasses.reduce(
              (sum, pass) => sum + pass.total,
              0,
            ),
            markedTotal: personPasses.reduce(
              (sum, pass) => sum + pass.recorded,
              0,
            ),
          });
          for (const pass of personPasses) {
            allPasses.push({
              personId: person.id,
              personName: person.name,
              doseTime: pass.doseTime,
              total: pass.total,
              recorded: pass.recorded,
              given: pass.given,
            });
          }
        } catch {
          // One person's unreadable MAR never sinks the whole card.
        }
      }),
    );
    return {
      medDay: summarizeMedicationDay(personDays),
      passes: allPasses.sort((a, b) => a.doseTime.localeCompare(b.doseTime)),
    };
  })();

  const ispPart = (async () => {
    if (!(canNotes && people.length > 0)) return null;
    const activePlanIds: string[] = [];
    await Promise.all(
      people.map(async (person) => {
        try {
          const data = await within(api.getIspData(person.id));
          const hasActivePlan = data.programs.some(
            (program) => planStatus(program, todayIso).selectable,
          );
          if (hasActivePlan) activePlanIds.push(person.id);
        } catch {
          // Unreadable plan data excludes the person from the fraction.
        }
      }),
    );
    return activePlanIds;
  })();

  const checklistPart = (async () => {
    if (!canChecklist) return null;
    try {
      const checklists = await within(api.listWeeklyChecklists({ siteId }));
      const covering = checklists
        .map((checklist) => ({
          checklist,
          anchor: (checklist.weekStart ?? checklist.weekOf).slice(0, 10),
        }))
        .filter(
          ({ anchor }) =>
            anchor <= todayIso && todayIso <= shiftIsoDate(anchor, 6),
        )
        .sort((a, b) => b.anchor.localeCompare(a.anchor));
      return covering[0]?.checklist ?? null;
    } catch {
      // No readable checklist this week — the category stays out.
      return null;
    }
  })();

  const countPart = canSeeControlledCounts(roleKey)
    ? within(api.getControlledCount(siteId)).then((view) => controlledCountDueItems(view)).catch(() => [])
    : Promise.resolve([]);

  const [siteNotes, meds, activePlanIds, current, controlledCount] = await Promise.all([
    notesPart,
    medsPart,
    ispPart,
    checklistPart,
    countPart,
  ]);

  const categories: TrackingCategory[] = [];
  let passes: TodayPass[] = [];
  let medsLeft: number | null = null;
  if (meds) {
    if (meds.medDay.total > 0) {
      categories.push({
        id: "medications",
        label: "Medications",
        color: MEDICATIONS_COLOR,
        completed: meds.medDay.completed,
        total: meds.medDay.total,
      });
      medsLeft = meds.medDay.left;
    }
    passes = meds.passes;
  }
  if (activePlanIds && activePlanIds.length > 0) {
    const withEntryToday = new Set(
      siteNotes
        .filter((note) => note.noteDate.slice(0, 10) === todayIso)
        .map((note) => note.individualId),
    );
    categories.push({
      id: "ispData",
      label: "ISP Data",
      color: ISP_COLOR,
      completed: activePlanIds.filter((id) => withEntryToday.has(id)).length,
      total: activePlanIds.length,
    });
  }
  if (current && current.items.length > 0) {
    categories.push({
      id: "checklists",
      label: "Checklists",
      color: CHECKLIST_COLOR,
      completed: current.items.filter((item) => item.answer !== null).length,
      total: current.items.length,
    });
  }

  return {
    loading: false,
    summary: buildTrackingSummary(categories),
    passes,
    medsLeft,
    controlledCount,
  };
}

export function useTodayTracking({
  api,
  session,
  siteId,
  people,
  canChecklist,
  refreshKey = 0,
}: {
  api: ComplyraApi;
  session: SessionUser;
  siteId: string | null;
  people: WorkspaceIndividual[];
  canChecklist: boolean;
  /**
   * Bumped by the shell each time the user returns to the home view, so
   * work recorded in the MAR/ISP flows shows up without a page reload.
   * One bump = one refetch; there is no polling.
   */
  refreshKey?: number;
}): TodayTracking {
  const [tracking, setTracking] = useState<TodayTracking>(EMPTY);
  const peopleKey = people.map((person) => person.id).join(",");
  const roleKey = session.roleKey;

  useEffect(() => {
    if (!siteId) {
      setTracking({ ...EMPTY, loading: false });
      return;
    }
    let cancelled = false;
    setTracking(EMPTY);
    void loadTodayTracking({ api, roleKey, siteId, people, canChecklist }).then((loaded) => {
      if (!cancelled) setTracking(loaded);
    });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, siteId, peopleKey, roleKey, canChecklist, refreshKey]);

  return tracking;
}
