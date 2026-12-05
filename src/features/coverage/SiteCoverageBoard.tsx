import { useEffect, useMemo, useRef, useState } from "react";
import "./coverage.css";
import { can } from "../../data/status";
import { useData } from "../../data/DataProvider";
import { createHrStore, type HrShiftInput } from "../../data/hrStore";
import type { ScheduleActivityInput } from "../../data/scheduleActivity";
import { hrShiftSpanProblem, type HrShift } from "../../data/hr";
import { shiftFormFromSpan, shiftSpanFromForm } from "../../data/shiftForm";
import { createOpenShiftStore } from "../../data/openShiftStore";
import type { HrOpenShift } from "../../data/openShifts";
import { useOperatingRules, useOvertimeLines } from "../employeeHub/useOvertimeLines";
import { Modal } from "../../components";
import {
  checkAssignment,
  formatHours,
  overrideNote,
  shiftNotesForDisplay,
  planBulkRows,
  weekHoursSummary,
  workWeekStart,
  type ApprovedLeave,
  type CheckShift,
} from "./scheduleChecks";
import { useAssigneeClearanceWarning } from "../training/clearanceWarning";
import { AssigneeReadinessFlag } from "../readiness/ReadinessVerdict";
import {
  shiftBlocksForSite,
  shiftClockFromFacts,
  shiftScheduleProblem,
  shiftScheduleSummary,
} from "../../data/dueItems";
import { owedLinesForDay, rowsToCopy, rowsToFill, type PlanShift } from "./coveragePlan";
import { canEditSiteReview, normalizeSiteFacts, type SiteFacts } from "../../data/siteReview";
import {
  accountabilityStateLabel,
  type ShiftAccountability,
} from "../../data/shiftAccountability";
import {
  chicagoShiftInstants,
  coverageQueryWindow,
  currentWeekStart,
  dayHeading,
  shiftTouchesDate,
  shiftTimeOnDate,
  weekDates,
} from "./coverageWeek";
import { recordScheduleChange, shiftActivityDetail } from "./scheduleActivityLog";
import { draftShiftsToPublish, publishWeekNotice } from "./publishWeek";

type StaffChoice = {
  id: string;
  name: string;
  role: string;
  roleKey?: string;
  siteId: string | null;
  site: string;
  expiresOn: string | null;
};

type Draft = {
  shiftId: string | null;
  date: string;
  staffId: string;
  start: string;
  end: string;
  /** The manager's reason when a check needs one (overtime, leave, not cleared). */
  reason: string;
};

/** Stand-in while there is no session: the hook skips its fetch. */
const NO_SESSION = {
  userId: "",
  fullName: "",
  agencyId: "",
  roleKey: "",
  platformAdmin: false,
  mustChangePassword: true,
};

/** "alex would reach 48 h this week" ×2 → "alex would reach 48 h this week (2)". */
function skippedSummary(reasons: string[]): string {
  const counts = new Map<string, number>();
  for (const why of reasons) counts.set(why, (counts.get(why) ?? 0) + 1);
  return [...counts].map(([why, n]) => (n > 1 ? `${why} (${n} shifts)` : why)).join("; ");
}

const HOUR_FIELDS: Array<{ key: keyof SiteFacts; label: string }> = [
  { key: "dayShiftStart", label: "Day starts" },
  { key: "dayShiftEnd", label: "Day ends" },
  { key: "eveningShiftStart", label: "Evening starts" },
  { key: "eveningShiftEnd", label: "Evening ends" },
  { key: "overnightShiftStart", label: "Overnight starts" },
  { key: "overnightShiftEnd", label: "Overnight ends" },
];

function staffChoices(staff: StaffChoice[], today: string): StaffChoice[] {
  return staff
    .filter((person) => !person.expiresOn || person.expiresOn >= today)
    .sort((a, b) => a.name.localeCompare(b.name));
}

function compactOwed(
  owed: Array<{ blockId: string; text: string }>,
  hasRows: boolean,
): string | null {
  if (hasRows || owed.length < 2) return null;
  const tails = owed.map((line) => {
    const mark = line.text.indexOf(" · ");
    return mark === -1 ? null : line.text.slice(mark + 3);
  });
  const tail = tails[0];
  if (!tail || tails.some((item) => item !== tail || item.includes(" · "))) return null;
  return `Open. ${tail}`;
}

/**
 * One text line carrying a shift's accountability: the owner (or
 * "Unowned"), the state in words, the done fraction, and the first
 * missing obligations by name — the state never rides on color alone.
 * Undone work reads "Missing" once the window has ended and "Still to
 * do" while it can still be done.
 */
function accountabilityLine(acc: ShiftAccountability): string {
  const counts = `${acc.doneCount} of ${acc.totalDue} done`;
  const head =
    acc.state === "unowned"
      ? "Unowned"
      : `${acc.ownerName ?? "Unassigned"} · ${accountabilityStateLabel(acc.state)}`;
  if (acc.totalDue === 0) return `${head} · Nothing due in this window`;
  if (acc.missingItems.length === 0) return `${head} · ${counts} · All complete`;
  const verb = acc.endsAt <= new Date().toISOString() ? "Missing" : "Still to do";
  const labels = acc.missingItems.slice(0, 3).map((entry) => entry.label);
  const more =
    acc.missingItems.length > 3 ? ` · and ${acc.missingItems.length - 3} more` : "";
  return `${head} · ${counts} · ${verb}: ${labels.join("; ")}${more}`;
}

function choiceLabel(person: StaffChoice, siteId: string): string {
  const where = person.siteId === siteId ? "" : person.siteId ? ", other house" : ", agency";
  return `${person.name}, ${person.role}${where}`;
}

export default function SiteCoverageBoard({ siteId }: { siteId: string | null }) {
  const { api, session, workspace, refresh } = useData();
  const [weekStart, setWeekStart] = useState(currentWeekStart);
  const [shifts, setShifts] = useState<HrShift[]>([]);
  const [unclearedIds, setUnclearedIds] = useState<ReadonlySet<string>>(new Set());
  const [accountability, setAccountability] = useState<Map<string, ShiftAccountability>>(new Map());
  const [openShifts, setOpenShifts] = useState<HrOpenShift[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const operating = useOperatingRules(session);
  const overtime = useOvertimeLines(session ?? NO_SESSION);
  // Every house's shifts around this week (for hours and double-booking)
  // and approved leave. Null = not read: the board then checks this house
  // only and says so.
  const [agencyShifts, setAgencyShifts] = useState<CheckShift[] | null>(null);
  const [approvedLeave, setApprovedLeave] = useState<ApprovedLeave[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [hours, setHours] = useState<SiteFacts | null>(null);

  const canEdit = Boolean(
    session && (canEditSiteReview(session.roleKey) || can(session, "hub.manage_schedule")),
  );
  const site = workspace?.sites.find((row) => row.id === siteId) ?? null;
  const facts = site ? normalizeSiteFacts(site) : null;
  const today = currentWeekStart();
  const people = useMemo(
    () => staffChoices((workspace?.staff ?? []) as StaffChoice[], today),
    [workspace?.staff, today],
  );

  const [hoursSite, setHoursSite] = useState<string | null>(null);
  if (siteId !== hoursSite) {
    setHoursSite(siteId);
    setHours(facts);
    if (draft) setDraft(null);
  }

  const houseWriters = people.filter((person) => person.roleKey === "dsp" && person.siteId === siteId);
  // Batch 59: warn (never block) when the draft's chosen staffer is a DSP
  // who is not training-cleared yet.
  const draftPerson = draft ? people.find((person) => person.id === draft.staffId) : undefined;
  const clearanceWarning = useAssigneeClearanceWarning(
    api,
    draftPerson?.id ?? null,
    draftPerson?.roleKey ?? null,
  );
  const loadTicket = useRef(0);
  const savingDraft = useRef(false);

  async function loadWeek(start: string) {
    if (!session || !siteId) return;
    const ticket = ++loadTicket.current;
    const store = createHrStore({ agencyId: session.agencyId, userId: session.userId, roleKey: session.roleKey });
    const range = coverageQueryWindow(start);
    const posted = createOpenShiftStore({
      agencyId: session.agencyId,
      userId: session.userId,
      fullName: session.fullName,
      canManageSchedule: can(session, "hub.manage_schedule"),
      readOnly: session.roleKey === "auditor",
      canPostAgencyWide: false,
    });
    // A week either side covers a Monday work week and overnights.
    const wide = {
      fromIso: coverageQueryWindow(addWeek(start, -1)).fromIso,
      toIso: coverageQueryWindow(addWeek(start, 1)).toIso,
    };
    const [rows, openings, everyHouse, leave] = await Promise.all([
      store.listShifts(range.fromIso, range.toIso, siteId),
      posted.listOpenShifts(),
      store.listShifts(wide.fromIso, wide.toIso).catch(() => null),
      store.listTimeOffRequests({}).catch(() => null),
    ]);
    if (ticket !== loadTicket.current) return;
    const dates = weekDates(start);
    setShifts(rows.filter((row) => row.status !== "cancelled"));
    const siteNameOf = (id: string | null) => workspace?.sites.find((row) => row.id === id)?.name;
    setAgencyShifts(
      everyHouse
        ? everyHouse
            .filter((row) => row.status !== "cancelled")
            .map((row) => ({
              id: row.id,
              staffId: row.staffId,
              startsAt: row.startsAt,
              endsAt: row.endsAt,
              siteName: siteNameOf(row.siteId),
            }))
        : null,
    );
    setApprovedLeave(
      (leave ?? [])
        .filter((row) => row.status === "approved")
        .map((row) => ({ staffId: row.staffId, dates: row.days.map((day) => day.date) })),
    );
    // Clearance flags for the owed lines: only a DSP positively read as not
    // cleared is flagged. A failed read leaves the set empty — the board
    // never guesses a flag it could not read.
    const clearance = await api.listStaffNeedingClearance(siteId).catch(() => null);
    if (ticket !== loadTicket.current) return;
    if (clearance) {
      const dspIds = new Set(people.filter((person) => person.roleKey === "dsp").map((person) => person.id));
      setUnclearedIds(
        new Set(
          clearance
            .filter((row) => !row.clearedForInRatio && dspIds.has(row.userId))
            .map((row) => row.userId),
        ),
      );
    }
    // Accountability reads the same local coverage buckets the shift list
    // just loaded (the demo seed lands with that load), so it runs after.
    // A failed read leaves the board usable without the lines — the board
    // never pictures numbers it could not actually read.
    const rollups = await api
      .getShiftAccountability(siteId, range.fromIso, range.toIso)
      .catch(() => [] as ShiftAccountability[]);
    if (ticket !== loadTicket.current) return;
    setAccountability(new Map(rollups.map((row) => [row.shiftId, row])));
    setOpenShifts(
      openings.filter(
        (row) =>
          row.siteId === siteId &&
          row.kind === "temporary" &&
          row.status === "open" &&
          row.startsAt &&
          row.endsAt &&
          dates.some((date) => shiftTouchesDate(row.startsAt!, row.endsAt!, date)),
      ),
    );
  }

  useEffect(() => {
    if (!session || !siteId) return;
    loadWeek(weekStart).catch((err: Error) => {
      setError(err.message || "Could not load this week's coverage.");
    });
    // loadWeek reads the session and site already listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, siteId, weekStart]);

  if (!canEdit) return null;

  const dates = weekDates(weekStart);
  const planShifts: PlanShift[] = [
    ...shifts
      .filter((row) => dates.some((date) => shiftTouchesDate(row.startsAt, row.endsAt, date)))
      .map((row) => ({
        id: row.id,
        staffId: row.staffId,
        staffName: people.find((choice) => choice.id === row.staffId)?.name ?? "Staff",
        startsAt: row.startsAt,
        endsAt: row.endsAt,
      })),
    ...openShifts
      .filter((row) => row.startsAt && row.endsAt)
      .map((row) => ({
        id: row.id,
        staffId: null,
        staffName: "Open",
        startsAt: row.startsAt!,
        endsAt: row.endsAt!,
      })),
  ];
  const live = planShifts;
  const checkShifts: CheckShift[] =
    agencyShifts ??
    shifts.map((row) => ({ id: row.id, staffId: row.staffId, startsAt: row.startsAt, endsAt: row.endsAt, siteName: site?.name }));
  const nameOf = (id: string) => people.find((person) => person.id === id)?.name ?? "Staff";
  const draftTimes = draft ? shiftSpanFromForm(draft.date, draft.start, draft.end) : null;
  const draftSpanProblem = draftTimes ? hrShiftSpanProblem(draftTimes.startsAt, draftTimes.endsAt) : null;
  const draftCheck = draft && draftTimes && draft.staffId && draft.staffId !== "__open__"
    ? checkAssignment({
        shiftId: draft.shiftId,
        staffId: draft.staffId,
        staffName: nameOf(draft.staffId),
        startsAt: draftTimes.startsAt,
        endsAt: draftTimes.endsAt,
        agencyShifts: checkShifts,
        approvedLeave,
        uncleared: Boolean(clearanceWarning) || unclearedIds.has(draft.staffId),
        lines: overtime,
      })
    : null;
  const hoursWeekStart = workWeekStart(weekStart, overtime.weekStartsOn);
  const hoursRows = weekHoursSummary({
    staff: people.map((person) => ({ id: person.id, name: person.name })),
    agencyShifts: checkShifts,
    weekStart: hoursWeekStart,
    lines: overtime,
  }).filter((row) => houseWriters.some((person) => person.id === row.id) || shifts.some((s) => s.staffId === row.id));
  const blocks = facts ? shiftBlocksForSite(facts) : null;
  const days = dates.map((date) => ({
    date,
    heading: dayHeading(date),
    owed: blocks
      ? owedLinesForDay({
          date,
          blocks,
          shifts: planShifts.filter((row) => shiftTouchesDate(row.startsAt, row.endsAt, date)),
          writers: houseWriters.map((person) => ({ userId: person.id, name: person.name })),
          graceMinutes: operating.noteGraceMinutes,
          weekHasSchedule: planShifts.length > 0,
          unclearedStaffIds: unclearedIds,
        })
      : [],
    shifts: shifts.filter((row) => shiftTouchesDate(row.startsAt, row.endsAt, date)),
    openings: openShifts.filter(
      (row) => row.startsAt && row.endsAt && shiftTouchesDate(row.startsAt, row.endsAt, date),
    ),
  })).map((day) => ({
    ...day,
    summary: compactOwed(day.owed, day.shifts.length + day.openings.length > 0),
  }));

  function openDraft(date: string, shift?: HrShift) {
    const clock = facts ? shiftClockFromFacts(facts) : null;
    const span = shift
      ? shiftFormFromSpan(shift.startsAt, shift.endsAt)
      : { date, start: clock?.dayStart ?? "06:00", end: clock?.dayEnd ?? "14:00" };
    setDraft({
      shiftId: shift?.id ?? null,
      ...span,
      staffId: shift?.staffId ?? "",
      reason: "",
    });
    setError("");
  }

  async function saveDraft() {
    if (!session || !siteId || !draft || busy || savingDraft.current) return;
    if (!draftTimes || draftSpanProblem) {
      setError(draftSpanProblem ?? "Choose two different shift times.");
      return;
    }
    if (!draft.staffId) {
      setError("Choose who is working, or leave it open for a PRN.");
      return;
    }
    if (draftCheck && draftCheck.blockers.length > 0) {
      setError(draftCheck.blockers[0]);
      return;
    }
    if (draftCheck && draftCheck.needsReason.length > 0 && !draft.reason.trim()) {
      setError("Add the reason before saving: it is kept with the shift.");
      return;
    }
    savingDraft.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    let logged: ScheduleActivityInput | null = null;
    try {
      const times = draftTimes;
      if (draft.staffId === "__open__") {
        if (draft.shiftId) throw new Error("Take this person off before posting the shift as open.");
        const posted = createOpenShiftStore({
          agencyId: session.agencyId,
          userId: session.userId,
          fullName: session.fullName,
          canManageSchedule: can(session, "hub.manage_schedule"),
      readOnly: session.roleKey === "auditor",
          canPostAgencyWide: false,
        });
        await posted.postOpenShift({
          siteId,
          kind: "temporary",
          audience: "site",
          title: "Coverage",
          startsAt: times.startsAt,
          endsAt: times.endsAt,
          pickupMode: "first_come",
          slots: 1,
          notes: "Posted from the house dashboard.",
        });
        setNotice("Posted. A PRN takes it from Open Shifts, and then that person owes the note.");
        logged = {
          action: "open_shift.posted",
          detail: shiftActivityDetail({ who: "Open for a PRN", siteName: site?.name, ...times }),
        };
      } else {
        const store = createHrStore({ agencyId: session.agencyId, userId: session.userId, roleKey: session.roleKey });
        const input: HrShiftInput = {
          siteId,
          staffId: draft.staffId,
          title: "Coverage",
          startsAt: times.startsAt,
          endsAt: times.endsAt,
          status: "published",
          notes:
            draftCheck && draftCheck.needsReason.length > 0
              ? overrideNote(draftCheck.needsReason.map((row) => row.kind), draft.reason)
              : null,
        };
        const saved = draft.shiftId
          ? await store.updateShift(draft.shiftId, input)
          : await store.createShift(input);
        logged = {
          action: draft.shiftId ? "shift.updated" : "shift.created",
          detail: shiftActivityDetail({ who: nameOf(draft.staffId), siteName: site?.name, ...times }),
          shiftId: saved.id,
        };
      }
      setDraft(null);
      await loadWeek(weekStart).catch(() => setError("Shift saved. Could not reload this week's coverage."));
      if (logged) await recordScheduleChange(api, logged, refresh);
    } catch (err) {
      setError((err as Error).message || "Could not save the shift.");
    } finally {
      savingDraft.current = false;
      setBusy(false);
    }
  }

  async function removeShift(shift: HrShift) {
    if (!session || !siteId) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const store = createHrStore({ agencyId: session.agencyId, userId: session.userId, roleKey: session.roleKey });
      await store.updateShift(shift.id, { status: "cancelled" });
      await loadWeek(weekStart);
      await recordScheduleChange(
        api,
        {
          action: "shift.cancelled",
          detail: shiftActivityDetail({
            who: shift.staffId ? nameOf(shift.staffId) : null,
            siteName: site?.name,
            startsAt: shift.startsAt,
            endsAt: shift.endsAt,
          }),
          shiftId: shift.id,
        },
        refresh,
      );
    } catch (err) {
      setError((err as Error).message || "Could not take this person off the shift.");
    } finally {
      setBusy(false);
    }
  }

  async function removeOpening(shift: HrOpenShift) {
    if (!session) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const posted = createOpenShiftStore({
        agencyId: session.agencyId,
        userId: session.userId,
        fullName: session.fullName,
        canManageSchedule: can(session, "hub.manage_schedule"),
      readOnly: session.roleKey === "auditor",
        canPostAgencyWide: false,
      });
      await posted.cancelOpenShift(shift.id);
      await loadWeek(weekStart);
    } catch (err) {
      setError((err as Error).message || "Could not take down this open shift.");
    } finally {
      setBusy(false);
    }
  }

  async function fillWeek() {
    if (!session || !siteId || !blocks) return;
    if (houseWriters.length === 0) {
      setError("This house has no assigned DSP to put on the usual hours.");
      return;
    }
    const rows = rowsToFill({
      dates,
      blocks,
      existing: planShifts,
      writers: houseWriters.map((person) => ({ userId: person.id, name: person.name })),
    });
    if (rows.length === 0) {
      setNotice("The open hours are already covered.");
      setError("");
      return;
    }
    const plan = planBulkRows({
      rows: rows.map((row) => ({ ...row, ...chicagoShiftInstants(row.date, row.start, row.end) })),
      agencyShifts: checkShifts,
      approvedLeave,
      unclearedIds,
      lines: overtime,
      nameOf,
    });
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const store = createHrStore({ agencyId: session.agencyId, userId: session.userId, roleKey: session.roleKey });
      for (const row of plan.keep) {
        await store.createShift({
          siteId,
          staffId: row.staffId,
          title: row.title,
          startsAt: row.startsAt,
          endsAt: row.endsAt,
          status: "published",
          notes: null,
        });
      }
      await loadWeek(weekStart);
      const left = plan.skipped.length
        ? ` Left ${plan.skipped.length} open: ${skippedSummary(plan.skipped.map((row) => row.why))}. Add someone else, or open those for a PRN.`
        : "";
      setNotice(`Put ${plan.keep.length} shifts on this week from the usual house hours.${left}`);
      if (plan.keep.length > 0) {
        await recordScheduleChange(
          api,
          {
            action: "schedule.filled",
            detail: `${plan.keep.length} shifts put on ${site?.name ?? "the house"} for the week of ${dayHeading(dates[0])} from the usual house hours`,
          },
          refresh,
        );
      }
    } catch (err) {
      setError((err as Error).message || "Could not fill this week.");
    } finally {
      setBusy(false);
    }
  }

  async function copyLastWeek() {
    if (!session || !siteId) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const store = createHrStore({ agencyId: session.agencyId, userId: session.userId, roleKey: session.roleKey });
      const previousWeek = addWeek(weekStart, -1);
      const range = coverageQueryWindow(previousWeek);
      const previous = (await store.listShifts(range.fromIso, range.toIso, siteId)).filter((row) => row.status !== "cancelled");
      const rows = rowsToCopy({
        previous: previous.map((row) => ({
          id: row.id,
          staffId: row.staffId,
          staffName: people.find((choice) => choice.id === row.staffId)?.name ?? "Staff",
          startsAt: row.startsAt,
          endsAt: row.endsAt,
        })),
        previousWeekStart: previousWeek,
        targetWeekStart: weekStart,
        target: planShifts,
      });
      if (rows.length === 0) {
        setNotice("Last week has no published coverage to copy.");
        return;
      }
      const plan = planBulkRows({
        rows: rows.flatMap((row) => (row.staffId ? [{ ...row, staffId: row.staffId }] : [])),
        agencyShifts: checkShifts,
        approvedLeave,
        unclearedIds,
        lines: overtime,
        nameOf,
      });
      for (const row of plan.keep) {
        await store.createShift({
          siteId,
          staffId: row.staffId,
          title: row.title,
          startsAt: row.startsAt,
          endsAt: row.endsAt,
          status: "published",
          notes: null,
        });
      }
      await loadWeek(weekStart);
      const left = plan.skipped.length
        ? ` Left ${plan.skipped.length} open: ${skippedSummary(plan.skipped.map((row) => row.why))}.`
        : "";
      setNotice(`Copied ${plan.keep.length} shifts from last week. Change any row a PRN is covering.${left}`);
      if (plan.keep.length > 0) {
        await recordScheduleChange(
          api,
          {
            action: "schedule.copied",
            detail: `${plan.keep.length} shifts copied from last week to ${site?.name ?? "the house"} for the week of ${dayHeading(dates[0])}`,
          },
          refresh,
        );
      }
    } catch (err) {
      setError((err as Error).message || "Could not copy last week.");
    } finally {
      setBusy(false);
    }
  }

  /**
   * X7 (a): publish the week. Rows this board writes are published as
   * they save; a draft ("scheduled") row comes from the Employee Hub's
   * Team Schedule. Publishing flips every draft on this house's week to
   * published so staff see it. An empty or already-published week is
   * not an error: the board says there is nothing to publish.
   */
  async function publishWeek() {
    if (!session || !siteId || busy) return;
    const drafts = draftShiftsToPublish(shifts, dates);
    setError("");
    if (drafts.length === 0) {
      setNotice(publishWeekNotice({ published: 0, weekHasShifts: live.length > 0 }));
      return;
    }
    setBusy(true);
    setNotice("");
    try {
      const store = createHrStore({ agencyId: session.agencyId, userId: session.userId, roleKey: session.roleKey });
      for (const row of drafts) await store.updateShift(row.id, { status: "published" });
      await loadWeek(weekStart);
      setNotice(publishWeekNotice({ published: drafts.length, weekHasShifts: true }));
      await recordScheduleChange(
        api,
        {
          action: "schedule.published",
          detail: `${drafts.length} ${drafts.length === 1 ? "shift" : "shifts"} published at ${site?.name ?? "the house"} for the week of ${dayHeading(dates[0])}`,
        },
        refresh,
      );
    } catch (err) {
      setError((err as Error).message || "Could not publish this week.");
    } finally {
      setBusy(false);
    }
  }

  async function saveHours() {
    if (!siteId || !hours) return;
    const problem = shiftScheduleProblem(shiftClockFromFacts(hours));
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api.saveSiteFacts(siteId, {
        dayShiftStart: hours.dayShiftStart,
        dayShiftEnd: hours.dayShiftEnd,
        eveningShiftStart: hours.eveningShiftStart,
        eveningShiftEnd: hours.eveningShiftEnd,
        overnightShiftStart: hours.overnightShiftStart,
        overnightShiftEnd: hours.overnightShiftEnd,
      });
      await refresh();
    } catch (err) {
      setError((err as Error).message || "Could not save the house hours.");
    } finally {
      setBusy(false);
    }
  }

  const statusLabel = { ok: "", approaching: "Near the limit", overtime: "Overtime" } as const;

  return (
    <section className="panel coverage-board" aria-label="This week's coverage">
      <div className="panel-heading">
        <div>
          <h2>{site ? `${site.name} coverage` : "House coverage"}</h2>
          <p>
            {site
              ? `Who works each shift this week. Whoever is on a shift owes its Shift note ${operating.noteGraceMinutes} minutes after their shift ends (your agency's setting).`
              : "Choose one program site. A house manager sees the home they run. A program manager or administrator picks the home on this dashboard."}
          </p>
        </div>
      </div>
      {site && facts && (
        <>
          <div className="coverage-toolbar">
            <div className="coverage-weeknav" role="group" aria-label="Week">
              <button type="button" className="button" onClick={() => setWeekStart(addWeek(weekStart, -1))}>Previous week</button>
              <button type="button" className="button" onClick={() => setWeekStart(currentWeekStart())}>This week</button>
              <button type="button" className="button" onClick={() => setWeekStart(addWeek(weekStart, 1))}>Next week</button>
            </div>
            <span className="coverage-range">{dayHeading(dates[0])} to {dayHeading(dates[6])}</span>
            <div className="coverage-bulk">
              <button type="button" className="button" disabled={busy} onClick={() => void fillWeek()}>Fill open hours</button>
              <button type="button" className="button" disabled={busy} onClick={() => void copyLastWeek()}>Use last week</button>
              <button type="button" className="button primary" disabled={busy} onClick={() => void publishWeek()}>Publish week</button>
            </div>
          </div>
          <p className="coverage-hours">{shiftScheduleSummary(shiftClockFromFacts(facts))}</p>
          {live.length === 0 && (
            <p className="coverage-empty">
              Nobody is published for this week. Assigned DSPs still owe the Shift notes. Fill the usual hours, or leave a shift open for a PRN to take.
            </p>
          )}
          {error && !draft && <p className="form-error" role="alert">{error}</p>}
          {notice && <p className="coverage-notice" role="status">{notice}</p>}

          <section className="coverage-hours-panel" aria-label="Hours this week">
            <h3>
              Hours this week
              <span>
                limit {formatHours(overtime.weeklyLimitHours)} · overtime past{" "}
                {formatHours(overtime.weeklyLimitHours + overtime.toleranceHours)}
              </span>
            </h3>
            {hoursRows.length === 0 ? (
              <p className="coverage-hours-empty">No one is scheduled this week yet.</p>
            ) : (
              <ul>
                {hoursRows.map((row) => (
                  <li key={row.id} className={`is-${row.status}`}>
                    <span className="coverage-hours-name">{row.name}</span>
                    <span className="coverage-hours-bar" aria-hidden="true">
                      <span
                        style={{
                          width: `${Math.min(100, (row.hours / (overtime.weeklyLimitHours + overtime.toleranceHours)) * 100)}%`,
                        }}
                      />
                    </span>
                    <span className="coverage-hours-value">
                      {formatHours(row.hours)}
                      {statusLabel[row.status] ? ` · ${statusLabel[row.status]}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {agencyShifts === null && (
              <p className="coverage-hours-empty">
                Other houses' shifts could not be read, so these hours count this house only.
              </p>
            )}
          </section>

          <div className="coverage-week">
            {days.map((day) => (
              <div key={day.date} className="coverage-day">
                <h3>{day.heading}</h3>
                <div className="coverage-owed-list">
                  {day.summary ? (
                    <p className="coverage-owed">{day.summary}</p>
                  ) : (
                    day.owed.map((line) => (
                      <p
                        key={`${line.blockId}-${line.carryover}`}
                        className={`coverage-owed${
                          /Not covered|nobody assigned|still open|Open for a PRN/.test(line.text)
                            ? " is-gap"
                            : / covers part /.test(line.text)
                              ? " is-partial"
                              : ""
                        }`}
                      >
                        {line.text}
                      </p>
                    ))
                  )}
                </div>
                {!day.summary && day.shifts.length === 0 && day.openings.length === 0 && (
                  <p className="coverage-open-day">Open</p>
                )}
                {day.shifts.map((row) => {
                  const acc = accountability.get(row.id);
                  const notes = shiftNotesForDisplay(row.notes);
                  const override = notes && /overtime reason|override|time off/i.test(notes) ? notes : null;
                  return (
                    <div key={row.id} className={`coverage-shift${row.staffId ? "" : " is-open"}`}>
                      <div className="coverage-shift-head">
                        <strong>{row.staffId ? nameOf(row.staffId) : "Open shift"}</strong>
                        <span>{shiftTimeOnDate(row.startsAt, row.endsAt, day.date)}</span>
                      </div>
                      {row.status === "scheduled" && <p className="coverage-unpublished">Not published yet</p>}
                      {acc && <p className="coverage-accountability">{accountabilityLine(acc)}</p>}
                      {override && <p className="coverage-override">{override}</p>}
                      <span className="coverage-shift-actions">
                        <button type="button" className="text-button" onClick={() => openDraft(day.date, row)}>Change</button>
                        <button type="button" className="text-button" onClick={() => void removeShift(row)}>Take off</button>
                      </span>
                    </div>
                  );
                })}
                {day.openings.map((opening) => (
                  <div key={opening.id} className="coverage-shift is-open">
                    <div className="coverage-shift-head">
                      <strong>Open for a PRN</strong>
                      <span>
                        {opening.startsAt && opening.endsAt
                          ? shiftTimeOnDate(opening.startsAt, opening.endsAt, day.date)
                          : opening.title}
                      </span>
                    </div>
                    <span className="coverage-shift-actions">
                      <button type="button" className="text-button" onClick={() => void removeOpening(opening)}>Take off</button>
                    </span>
                  </div>
                ))}
                <button type="button" className="coverage-add" onClick={() => openDraft(day.date)}>Add someone</button>
              </div>
            ))}
          </div>
          {draft && (
            <Modal
              title={draft.shiftId ? "Change this shift" : `Add coverage, ${dayHeading(draft.date)}`}
              onClose={() => {
                if (savingDraft.current) return;
                setDraft(null);
                setError("");
              }}
            >
              <form
                className="coverage-draft"
                onSubmit={(event) => {
                  event.preventDefault();
                  void saveDraft();
                }}
              >
                <label>
                  Who is working
                  <select
                    aria-label="Who is working"
                    value={draft.staffId}
                    onChange={(event) => setDraft({ ...draft, staffId: event.target.value })}
                  >
                    <option value="">Choose a person</option>
                    {!draft.shiftId && <option value="__open__">Leave open for a PRN</option>}
                    {people.map((person) => (
                      <option key={person.id} value={person.id}>{choiceLabel(person, site.id)}</option>
                    ))}
                  </select>
                </label>
                {clearanceWarning && (
                  <p className="coverage-clearance-warning" role="alert">
                    {clearanceWarning}
                  </p>
                )}
                <AssigneeReadinessFlag
                  staffId={draftPerson?.id ?? null}
                  roleKey={draftPerson?.roleKey ?? null}
                  className="coverage-clearance-warning readiness-flag"
                />
                <div className="coverage-presets">
                  {(["day", "evening", "overnight"] as const).map((block) => (
                    <button
                      key={block}
                      type="button"
                      className="button"
                      onClick={() => {
                        const clock = shiftClockFromFacts(facts);
                        const start = block === "day" ? clock.dayStart : block === "evening" ? clock.eveningStart : clock.overnightStart;
                        const end = block === "day" ? clock.dayEnd : block === "evening" ? clock.eveningEnd : clock.overnightEnd;
                        setDraft({ ...draft, start: start ?? draft.start, end: end ?? draft.end });
                      }}
                    >
                      Use {block} hours
                    </button>
                  ))}
                </div>
                <div className="coverage-draft-times">
                  <label>
                    Starts
                    <input aria-label="Shift starts" type="time" value={draft.start} onChange={(event) => setDraft({ ...draft, start: event.target.value })} />
                  </label>
                  <label>
                    Ends
                    <input aria-label="Shift ends" type="time" value={draft.end} onChange={(event) => setDraft({ ...draft, end: event.target.value })} />
                  </label>
                </div>
                {draftCheck && (
                  <div className="coverage-checks">
                    <p className="coverage-check-hours">
                      {nameOf(draft.staffId)}: {formatHours(draftCheck.weekHours)} this week with this shift
                    </p>
                    {draftCheck.blockers.map((text) => (
                      <p key={text} className="coverage-check is-block" role="alert">{text}</p>
                    ))}
                    {draftCheck.warnings.map((text) => (
                      <p key={text} className="coverage-check is-warn">{text}</p>
                    ))}
                    {draftCheck.needsReason.map((row) => (
                      <p key={row.kind} className="coverage-check is-reason">{row.text}</p>
                    ))}
                    {draftCheck.needsReason.length > 0 && draftCheck.blockers.length === 0 && (
                      <label>
                        Reason (kept with the shift)
                        <textarea
                          aria-label="Reason"
                          rows={2}
                          value={draft.reason}
                          onChange={(event) => setDraft({ ...draft, reason: event.target.value })}
                        />
                      </label>
                    )}
                  </div>
                )}
                {(error || draftSpanProblem) && <p className="form-error" role="alert">{error || draftSpanProblem}</p>}
                <div className="coverage-draft-actions">
                  <button
                    type="submit"
                    className="button primary"
                    disabled={busy || !draftTimes || Boolean(draftSpanProblem) || Boolean(draftCheck && draftCheck.blockers.length > 0)}
                  >
                    Save coverage
                  </button>
                  <button type="button" className="button" disabled={busy} onClick={() => { setDraft(null); setError(""); }}>Cancel</button>
                </div>
              </form>
            </Modal>
          )}
          <div className="coverage-regular">
            <h3>Regular house hours</h3>
            <p>These are the usual day, evening, and overnight windows. Changing them does not rewrite a week that is already published. A new row on this board starts from these hours, and you can still type a different time for a PRN.</p>
            {hours && (
              <div className="coverage-hour-grid">
                {HOUR_FIELDS.map((field) => (
                  <label key={field.key}>
                    {field.label}
                    <input
                      aria-label={field.label}
                      type="time"
                      value={String(hours[field.key] ?? "")}
                      onChange={(event) => setHours({ ...hours, [field.key]: event.target.value })}
                    />
                  </label>
                ))}
              </div>
            )}
            <button type="button" className="button primary" disabled={busy} onClick={() => void saveHours()}>
              Save house hours
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function addWeek(weekStart: string, direction: number): string {
  const [year, month, day] = weekStart.split("-").map(Number);
  const utc = new Date(Date.UTC(year, (month || 1) - 1, day || 1));
  utc.setUTCDate(utc.getUTCDate() + direction * 7);
  return utc.toISOString().slice(0, 10);
}
