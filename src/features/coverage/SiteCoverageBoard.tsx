import { useEffect, useMemo, useRef, useState } from "react";
import type { ScheduleActivityInput } from "../../data/scheduleActivity";
import "./coverage.css";
import { can } from "../../data/status";
import { useData } from "../../data/DataProvider";
import { createHrStore } from "../../data/hrStore";
import { datesInRange, hrShiftSpanProblem, type HrShift, type HrTimeOffRequest } from "../../data/hr";
import { shiftFormFromSpan, shiftSpanFromForm } from "../../data/shiftForm";
import { createOpenShiftStore, offerHoursToStaff } from "../../data/openShiftStore";
import { canStillOffer, cancelPostingQuestion, unfilledRowLabel, type HrOpenShift } from "../../data/openShifts";
import { useOperatingRules, useOvertimeLines } from "../employeeHub/useOvertimeLines";
import { Modal } from "../../components";
import { confirmDialog } from "../../components/ConfirmDialog";
import {
  checkAssignment,
  formatHours,
  overrideNote,
  planBulkRows,
  shiftNotesForDisplay,
  splitShiftReason,
  unreadChecksMessage,
  weekHoursSummary,
  workWeekStart,
  type ApprovedLeave,
  type BulkRow,
  type CheckShift,
} from "./scheduleChecks";
import { useAssigneeClearance } from "../training/clearanceWarning";
import { UnreadChecksNotice } from "../scheduling/UnreadChecksNotice";
import { AssigneeReadinessFlag } from "../readiness/ReadinessVerdict";
import { readStaffReadiness, useStaffReadiness } from "../readiness/useStaffReadiness";
import type { ReadinessApi } from "../../data/staffReadiness";
import { readinessReasonText } from "../../data/staffReadiness";
import {
  TimeOffConflictError,
  publishGate,
  publishReadiness,
  shiftHasEnded,
  shiftWhen,
  timeOffForShift,
  type GateResult,
  type OverlapShift,
} from "../../data/shiftSafeguards";
import { outsideHouseNote, shiftCandidates, type CandidateGroup } from "../../data/shiftEligibility";
import { ConfirmShiftRemoval, PublishReviewDialog, ShiftAckLine } from "../scheduling/ShiftSafeguards";
import { useMinuteClock } from "../scheduling/useMinuteClock";
import {
  shiftBlocksForSite,
  shiftClockFromFacts,
  shiftScheduleProblem,
  shiftScheduleSummary,
} from "../../data/dueItems";
import { openBlocksForDay, owedLinesForDay, rowsToCopy, rowsToFill, type PlanShift } from "./coveragePlan";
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
import { draftShiftsToPublish, publishGatedDrafts, publishWeekNotice } from "./publishWeek";

type StaffChoice = {
  id: string;
  name: string;
  role: string;
  roleKey?: string;
  siteId: string | null;
  siteName?: string | null;
  assignedSiteIds?: string[];
  site: string;
  expiresOn: string | null;
};

/** What the double-booking check and the list of choices both read. */
type BoardShift = CheckShift & OverlapShift;
type BoardLeave = ApprovedLeave & Pick<HrTimeOffRequest, "status" | "startsOn" | "endsOn">;

type Draft = {
  shiftId: string | null;
  date: string;
  staffId: string;
  start: string;
  end: string;
  reason: string;
  originalReason: ReturnType<typeof splitShiftReason>;
  /**
   * D72/T586: whether this save puts the shift in front of staff. A new
   * board row is published on save; a change keeps the shift's status, so
   * an edited draft stays a draft and is gated at Review and publish.
   */
  publishes: boolean;
  /** Who was on the shift when it was opened: they are never asked about again. */
  originalStaffId: string | null;
  /** The shift had already ended when it was opened. */
  ended: boolean;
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

const CHOICE_GROUPS: Array<{ group: CandidateGroup; label: (site: string) => string }> = [
  { group: "here", label: (site) => `Staff at ${site}` },
  { group: "outside", label: (site) => `Not assigned to ${site}: needs a reason` },
  { group: "unavailable", label: () => "Cannot work this shift" },
];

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
  // and approved leave. Null = not read: the hours then count this house
  // only and say so, and nobody is put on a shift until it is read.
  const [agencyShifts, setAgencyShifts] = useState<BoardShift[] | null>(null);
  const [approvedLeave, setApprovedLeave] = useState<BoardLeave[]>([]);
  const [timeOffUnread, setTimeOffUnread] = useState(false);
  const [clearanceUnread, setClearanceUnread] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [hours, setHours] = useState<SiteFacts | null>(null);
  // T588: the row waiting on "Yes, cancel the shift".
  const [removing, setRemoving] = useState<HrShift | null>(null);
  // X7 (a): the week's drafts, sorted by the publish gate (T586), waiting
  // on the review dialog.
  const [publishReview, setPublishReview] = useState<GateResult<HrShift> | null>(null);

  const canEdit = Boolean(
    session && (canEditSiteReview(session.roleKey) || can(session, "hub.manage_schedule")),
  );
  // Posting is the database's own rule: only a schedule manager may offer hours.
  const canOffer = Boolean(session && can(session, "hub.manage_schedule"));
  const now = useMinuteClock();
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
  const draftTimes = draft ? shiftSpanFromForm(draft.date, draft.start, draft.end) : null;
  // A shift that is over is corrected on the record, with a reason.
  const correcting = Boolean(draft?.ended || (draftTimes && shiftHasEnded(draftTimes.endsAt)));
  // Batch 59: warn (never block) when the draft's chosen staffer is a DSP
  // who is not training-cleared yet. Clearance that could not be read does
  // block. A correction does not ask about clearance, so it is not read.
  const draftPerson = draft ? people.find((person) => person.id === draft.staffId) : undefined;
  const draftClearance = useAssigneeClearance(
    api,
    correcting ? null : (draftPerson?.id ?? null),
    draftPerson?.roleKey ?? null,
  );
  // T586: readiness of the house's DSPs and the person in the draft. A
  // NOT READY person needs a written reason to be published, and a bulk
  // fill never puts them on the floor.
  const readinessSubjects = [
    ...houseWriters,
    ...(draftPerson && !houseWriters.some((p) => p.id === draftPerson.id) ? [draftPerson] : []),
  ]
    .filter((person) => person.roleKey)
    .map((person) => ({ userId: person.id, roleKey: person.roleKey as string }));
  const readiness = useStaffReadiness(canEditSession(session, siteId) ? session : null, readinessSubjects);
  // T586 fails closed: null = no verdict yet (loading, failed or never
  // read), which needs the same reason as NOT READY and is never "clear".
  const notReadyOf = (staffId: string): string[] | null =>
    publishReadiness(readiness.byStaff, staffId, readinessReasonText);
  const loadTicket = useRef(0);
  const savingDraft = useRef(false);
  // T559: the house + week the shown rows were loaded for. Until the picked
  // house's own rows land, the board shows "Loading" — never the previous
  // house's shifts, and never the "Nobody is published" banner it has not
  // verified.
  const [loadedKey, setLoadedKey] = useState<string | null>(null);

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
              siteId: row.siteId,
              status: row.status,
            }))
        : null,
    );
    setTimeOffUnread(!leave);
    setApprovedLeave(
      (leave ?? [])
        .filter((row) => row.status === "approved")
        .map((row) => ({
          staffId: row.staffId,
          status: row.status,
          startsOn: row.startsOn,
          endsOn: row.endsOn,
          dates: datesInRange(row.startsOn, row.endsOn),
        })),
    );
    // Clearance flags for the owed lines: only a DSP positively read as not
    // cleared is flagged. A failed read flags nobody (the board never guesses
    // a flag it could not read) and holds DSP saves until it works.
    const clearance = await api.listStaffNeedingClearance(siteId).catch(() => null);
    if (ticket !== loadTicket.current) return;
    setClearanceUnread(!clearance);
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
    setLoadedKey(`${siteId}|${start}`);
  }

  useEffect(() => {
    if (!session || !siteId) return;
    loadWeek(weekStart).catch((err: Error) => {
      setError(err.message || "Could not load this week's coverage.");
    });
    // loadWeek reads the session and site already listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, siteId, weekStart]);

  // A notice speaks about the house and week it was given on.
  useEffect(() => setNotice(""), [siteId, weekStart]);

  if (!canEdit) return null;

  /** Reads the week again after a check could not be read; an open draft stays as typed. */
  async function recheck() {
    setRechecking(true);
    if (draftClearance.unread) draftClearance.retry();
    try {
      await loadWeek(weekStart);
      setError("");
    } catch (err) {
      setError((err as Error).message || "Could not load this week's coverage.");
    } finally {
      setRechecking(false);
    }
  }

  const weekLoaded = loadedKey === `${siteId}|${weekStart}`;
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
  const checkShifts: BoardShift[] = agencyShifts ?? shifts.map((row) => ({ ...row, siteName: site?.name }));
  const nameOf = (id: string) => people.find((person) => person.id === id)?.name ?? "Staff";
  const draftSpanProblem = draftTimes ? hrShiftSpanProblem(draftTimes.startsAt, draftTimes.endsAt) : null;
  const candidates = draft && draftTimes
    ? shiftCandidates({
        staff: people,
        shift: { id: draft.shiftId ?? "", siteId, ...draftTimes },
        todayIso: today,
        timeOff: approvedLeave,
        shifts: checkShifts,
        correction: correcting,
      })
    : [];
  const outsideNoteOf = (staffId: string) => {
    const person = people.find((row) => row.id === staffId);
    return person ? outsideHouseNote(person, siteId) : null;
  };
  const draftCheck = draft && draftTimes && draft.staffId && draft.staffId !== "__open__"
    ? checkAssignment({
        shiftId: draft.shiftId,
        staffId: draft.staffId,
        staffName: nameOf(draft.staffId),
        startsAt: draftTimes.startsAt,
        endsAt: draftTimes.endsAt,
        agencyShifts: checkShifts,
        approvedLeave,
        uncleared: Boolean(draftClearance.warning) || unclearedIds.has(draft.staffId),
        lines: overtime,
        // A NOT READY reason is asked for only when this save publishes.
        notReady: draft.publishes ? notReadyOf(draft.staffId) : [],
        outsideNote:
          draft.publishes && draft.staffId !== draft.originalStaffId ? outsideNoteOf(draft.staffId) : null,
        correction: correcting,
      })
    : null;
  // Nobody is saved past a check that could not be read. Clearance is a DSP's.
  // Someone no longer on the staff list has no known role, so theirs counts too.
  const draftUnread = draftCheck
    ? unreadChecksMessage({
        shifts: agencyShifts === null,
        timeOff: timeOffUnread,
        clearance: (!draftPerson || draftPerson.roleKey === "dsp") && (clearanceUnread || draftClearance.unread),
        correction: correcting,
      })
    : null;
  const bulkUnread = weekLoaded
    ? unreadChecksMessage(
        { shifts: agencyShifts === null, timeOff: timeOffUnread, clearance: clearanceUnread },
        "No shifts can be added",
      )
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
          unclearedStaffIds: unclearedIds,
        })
      : [],
    shifts: shifts.filter((row) => shiftTouchesDate(row.startsAt, row.endsAt, date)),
    // T650: usual hours still ahead that nobody covers and nobody was offered.
    uncovered: blocks ? openBlocksForDay({ date, blocks, existing: planShifts, now }) : [],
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
    const ended = Boolean(shift && shiftHasEnded(shift.endsAt));
    // A correction is explained afresh; what the shift already says is kept.
    const originalReason = splitShiftReason(ended ? null : shift?.notes);
    setDraft({
      shiftId: shift?.id ?? null,
      ...span,
      staffId: shift?.staffId ?? "",
      reason: originalReason.reason,
      originalReason,
      publishes: !shift || shift.status === "published",
      originalStaffId: shift?.staffId ?? null,
      ended,
    });
    setError("");
  }

  /**
   * A typed reason answers the checks for one day and time, so a new time
   * starts over. Why a past shift is corrected does not depend on the time.
   */
  function changeDraftTimes(next: { start: string; end: string }) {
    if (!draft) return;
    const times = shiftSpanFromForm(draft.date, next.start, next.end);
    const stillCorrecting = correcting && (draft.ended || Boolean(times && shiftHasEnded(times.endsAt)));
    setDraft({ ...draft, ...next, reason: stillCorrecting ? draft.reason : draft.originalReason.reason });
  }

  // T650: "Not covered" hours are not offered to anyone until they are posted.
  function offerOpenHours(date: string, hours: { start: string; end: string }) {
    setDraft({
      shiftId: null,
      date,
      start: hours.start,
      end: hours.end,
      staffId: "__open__",
      reason: "",
      originalReason: splitShiftReason(null),
      publishes: true,
      originalStaffId: null,
      ended: false,
    });
    setError("");
  }

  const openShiftStoreFor = (user: NonNullable<typeof session>) =>
    createOpenShiftStore({
      agencyId: user.agencyId,
      userId: user.userId,
      fullName: user.fullName,
      canManageSchedule: can(user, "hub.manage_schedule"),
      readOnly: user.roleKey === "auditor",
      canPostAgencyWide: false,
    });

  /** T650: turn an unassigned schedule row into a posting staff can take. */
  async function offerRow(shift: HrShift) {
    if (!session || !siteId || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      setNotice(
        await offerHoursToStaff({
          store: openShiftStoreFor(session),
          hrStore: createHrStore({ agencyId: session.agencyId, userId: session.userId, roleKey: session.roleKey }),
          siteId,
          startsAt: shift.startsAt,
          endsAt: shift.endsAt,
          title: shift.title,
          emptyRowId: shift.id,
        }),
      );
      await loadWeek(weekStart).catch(() => setError("Posted. Could not reload this week's coverage."));
      await recordScheduleChange(
        api,
        {
          action: "open_shift.posted",
          detail: shiftActivityDetail({ who: "Open for a PRN", siteName: site?.name, startsAt: shift.startsAt, endsAt: shift.endsAt }),
          shiftId: shift.id,
        },
        refresh,
      );
    } catch (err) {
      setError((err as Error).message || "Could not post this shift.");
    } finally {
      setBusy(false);
    }
  }

  /**
   * The database knows of time off this board could not read (another
   * house's). Count it from here on, so the board asks for the reason.
   */
  function learnTimeOff(staffId: string, span: { startsAt: string; endsAt: string }) {
    const row = timeOffForShift(staffId, span);
    setApprovedLeave((rows) => [...rows, { ...row, dates: datesInRange(row.startsOn, row.endsOn) }]);
  }

  /** Adds the planned rows; one refused for time off is left open and named with the skipped ones. */
  async function addPlanned<T extends BulkRow & { title: string }>(
    store: ReturnType<typeof createHrStore>,
    plan: ReturnType<typeof planBulkRows<T>>,
  ): Promise<number> {
    let added = 0;
    for (const row of plan.keep) {
      try {
        await store.createShift({
          siteId,
          staffId: row.staffId,
          title: row.title,
          startsAt: row.startsAt,
          endsAt: row.endsAt,
          status: "published",
          notes: null,
        });
        added += 1;
      } catch (err) {
        if (!(err instanceof TimeOffConflictError)) throw err;
        plan.skipped.push({ row, why: `${nameOf(row.staffId)} has approved time off` });
      }
    }
    return added;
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
    // The notice beside the button says which check, and offers to read it again.
    if (draftUnread || draftClearance.loading) return;
    if (draftCheck && draftCheck.blockers.length > 0) {
      setError(draftCheck.blockers[0]);
      return;
    }
    if (draftCheck && draftCheck.needsReason.length > 0 && !draft.reason.trim()) {
      setError("Add the reason before saving: it is kept with the shift.");
      return;
    }
    const opened = correcting ? shifts.find((row) => row.id === draft.shiftId) : undefined;
    if (
      opened &&
      opened.staffId === draft.staffId &&
      Date.parse(opened.startsAt) === Date.parse(draftTimes.startsAt) &&
      Date.parse(opened.endsAt) === Date.parse(draftTimes.endsAt)
    ) {
      setError("Nothing has changed yet. Change the person or the time, then save the correction.");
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
        setNotice(
          await offerHoursToStaff({
            store: openShiftStoreFor(session),
            hrStore: createHrStore({ agencyId: session.agencyId, userId: session.userId, roleKey: session.roleKey }),
            siteId,
            startsAt: times.startsAt,
            endsAt: times.endsAt,
          }),
        );
        logged = {
          action: "open_shift.posted",
          detail: shiftActivityDetail({ who: "Open for a PRN", siteName: site?.name, ...times }),
        };
      } else {
        const store = createHrStore({ agencyId: session.agencyId, userId: session.userId, roleKey: session.roleKey });
        const reason = draft.reason.trim();
        const reasonsRequired = draftCheck?.needsReason ?? [];
        const notes = reason
          ? reasonsRequired.length > 0
            ? overrideNote(reasonsRequired.map((row) => row.kind), reason)
            : draft.originalReason.prefix + reason
          : null;
        const assignment = {
          staffId: draft.staffId,
          startsAt: times.startsAt,
          endsAt: times.endsAt,
          ...(correcting ? { correctionReason: reason } : {}),
          ...(reasonsRequired.some((row) => row.kind === "time_off") ? { timeOffReason: reason } : {}),
        };
        const saved = draft.shiftId
          ? await store.updateShift(draft.shiftId, {
              ...assignment,
              // The store adds a correction to the notes already there.
              ...(!correcting && draft.reason !== draft.originalReason.reason ? { notes } : {}),
            })
          : await store.createShift({ ...assignment, siteId, title: "Coverage", status: "published", notes: correcting ? null : notes });
        logged = {
          action: correcting ? "shift.corrected" : draft.shiftId ? "shift.updated" : "shift.created",
          detail: shiftActivityDetail({ who: nameOf(draft.staffId), siteName: site?.name, ...times }),
          shiftId: saved.id,
        };
        // D72: a published save tells the person at once. An edited draft
        // stays a draft, so nobody has been told yet; say so plainly.
        setNotice(
          correcting
            ? `Past shift corrected: ${shiftWhen(times.startsAt, times.endsAt)}, ${nameOf(draft.staffId)}. The reason is in the activity log.`
            : draft.publishes
            ? `Saved and published: ${shiftWhen(times.startsAt, times.endsAt)}. ${nameOf(draft.staffId)} was notified just now and will get reminders before it starts.`
            : `Saved as a draft: ${shiftWhen(times.startsAt, times.endsAt)}. ${nameOf(draft.staffId)} has not been told yet. Use Publish week when it is ready.`,
        );
      }
      setDraft(null);
      await loadWeek(weekStart).catch(() => setError("Shift saved. Could not reload this week's coverage."));
      if (logged) await recordScheduleChange(api, logged, refresh);
    } catch (err) {
      if (err instanceof TimeOffConflictError && !correcting) learnTimeOff(draft.staffId, draftTimes);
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
      setRemoving(null);
      setNotice(
        shift.staffId && shift.status === "published"
          ? `Shift cancelled. ${nameOf(shift.staffId)} was notified.`
          : "Shift cancelled.",
      );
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
    if (!session || busy) return;
    if (!(await confirmDialog(cancelPostingQuestion(shift, site?.name ?? "this house", null)))) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await openShiftStoreFor(session).cancelOpenShift(shift.id);
      setNotice("Posting cancelled. These hours are no longer offered to staff.");
      await loadWeek(weekStart);
    } catch (err) {
      setError((err as Error).message || "Could not take down this open shift.");
    } finally {
      setBusy(false);
    }
  }

  async function fillWeek() {
    // The notice on the board says which check could not be read.
    if (!session || !siteId || !blocks || !weekLoaded || bulkUnread) return;
    if (readiness.loading) {
      setError("Still checking each person's readiness. Try again in a moment.");
      return;
    }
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
      readinessOf: notReadyOf,
      outsideNoteOf,
    });
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const store = createHrStore({ agencyId: session.agencyId, userId: session.userId, roleKey: session.roleKey });
      const added = await addPlanned(store, plan);
      await loadWeek(weekStart);
      const left = plan.skipped.length
        ? ` Left ${plan.skipped.length} open: ${skippedSummary(plan.skipped.map((row) => row.why))}. Add someone else, or open those for a PRN.`
        : "";
      setNotice(`Put ${added} shifts on this week from the usual house hours.${left}`);
      if (added > 0) {
        await recordScheduleChange(
          api,
          {
            action: "schedule.filled",
            detail: `${added} shifts put on ${site?.name ?? "the house"} for the week of ${dayHeading(dates[0])} from the usual house hours`,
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
    if (!session || !siteId || !weekLoaded || bulkUnread) return;
    if (readiness.loading) {
      setError("Still checking each person's readiness. Try again in a moment.");
      return;
    }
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
      // T586: last week can carry people from outside this house, whose
      // readiness the board has not read. Read theirs now; anyone still
      // without a verdict is left open rather than published unchecked.
      const unread = people.filter(
        (person) =>
          person.roleKey &&
          !readiness.byStaff.has(person.id) &&
          rows.some((row) => row.staffId === person.id),
      );
      const extra = unread.length
        ? await readStaffReadiness(
            store,
            (api ?? null) as ReadinessApi | null,
            session,
            unread.map((person) => ({ userId: person.id, roleKey: person.roleKey as string })),
          ).catch(() => new Map())
        : new Map();
      const copyReadiness = new Map([...readiness.byStaff, ...extra]);
      const plan = planBulkRows({
        rows: rows.flatMap((row) => (row.staffId ? [{ ...row, staffId: row.staffId }] : [])),
        agencyShifts: checkShifts,
        approvedLeave,
        unclearedIds,
        lines: overtime,
        nameOf,
        readinessOf: (staffId) => publishReadiness(copyReadiness, staffId, readinessReasonText),
        outsideNoteOf,
      });
      const added = await addPlanned(store, plan);
      await loadWeek(weekStart);
      const left = plan.skipped.length
        ? ` Left ${plan.skipped.length} open: ${skippedSummary(plan.skipped.map((row) => row.why))}.`
        : "";
      setNotice(`Copied ${added} shifts from last week. Change any row a PRN is covering.${left}`);
      if (added > 0) {
        await recordScheduleChange(
          api,
          {
            action: "schedule.copied",
            detail: `${added} shifts copied from last week to ${site?.name ?? "the house"} for the week of ${dayHeading(dates[0])}`,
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
   * X7 (a): publish the week. Rows this board adds are published as they
   * save; drafts ("scheduled") come from the Team Schedule or from an
   * edited draft. The control is always offered: an empty or
   * already-published week answers with a notice, never a disabled or
   * missing button. Drafts go through the same publish gate as Review and
   * publish (T586): a NOT READY or unchecked person, time off, someone from
   * outside the house, a double booking or a start in the past holds a
   * shift back, and only an overridable hold publishes, with a reason.
   */
  async function openPublishWeek() {
    if (!session || !siteId || busy) return;
    // An unread week is not an empty one. A failed read already says so above.
    if (!weekLoaded) {
      setError((shown) => shown || "This week's shifts are still loading. Try again in a moment.");
      return;
    }
    setError("");
    const drafts = draftShiftsToPublish(shifts, dates);
    if (drafts.length === 0) {
      setNotice(publishWeekNotice({ published: 0, weekHasShifts: live.length > 0 }));
      return;
    }
    // Nothing publishes past a check that could not be read.
    if (bulkUnread || agencyShifts === null) {
      setError(bulkUnread ?? "This week's shifts are still loading. Try again in a moment.");
      return;
    }
    if (readiness.loading) {
      setError("Still checking each person's readiness. Try again in a moment.");
      return;
    }
    setNotice("");
    // Drafts can name people from outside this house, whose readiness the
    // board has not read. Read theirs now; anyone still without a verdict
    // is held back as unchecked by the gate.
    const unread = people.filter(
      (person) =>
        person.roleKey &&
        !readiness.byStaff.has(person.id) &&
        drafts.some((row) => row.staffId === person.id),
    );
    let extra: typeof readiness.byStaff = new Map();
    if (unread.length) {
      setBusy(true);
      try {
        const store = createHrStore({ agencyId: session.agencyId, userId: session.userId, roleKey: session.roleKey });
        extra = await readStaffReadiness(
          store,
          (api ?? null) as ReadinessApi | null,
          session,
          unread.map((person) => ({ userId: person.id, roleKey: person.roleKey as string })),
        ).catch(() => new Map());
      } finally {
        setBusy(false);
      }
    }
    const verdicts = new Map([...readiness.byStaff, ...extra]);
    const notReady = new Map(
      drafts.flatMap((row) =>
        row.staffId ? [[row.staffId, publishReadiness(verdicts, row.staffId, readinessReasonText)] as const] : [],
      ),
    );
    setPublishReview(
      publishGate({
        drafts,
        allShifts: checkShifts,
        notReady,
        nameOf,
        outsideNote: (shift) => (shift.staffId ? outsideNoteOf(shift.staffId) : null),
        timeOff: approvedLeave,
      }),
    );
  }

  async function publishWeek(gate: GateResult<HrShift>, choice: { overrideIds: string[]; reason: string }) {
    if (!session || !siteId) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const store = createHrStore({ agencyId: session.agencyId, userId: session.userId, roleKey: session.roleKey });
      const result = await publishGatedDrafts({
        gate,
        ...choice,
        update: (id, patch) => store.updateShift(id, patch),
      });
      for (const failure of result.failures) {
        if (failure.error instanceof TimeOffConflictError && failure.shift.staffId) {
          learnTimeOff(failure.shift.staffId, failure.shift);
        }
      }
      setPublishReview(null);
      setNotice(
        publishWeekNotice({
          published: result.published,
          weekHasShifts: true,
          notified: result.notified.size,
          held: result.held,
        }),
      );
      if (result.failures.length) {
        setError(
          result.failures
            .map((row) => `${shiftWhen(row.shift.startsAt, row.shift.endsAt)}: ${(row.error as Error)?.message || "could not publish"}`)
            .join(" "),
        );
      }
      await loadWeek(weekStart).catch(() => setError("Published. Could not reload this week's coverage."));
      if (result.published > 0) {
        await recordScheduleChange(
          api,
          {
            action: "schedule.published",
            detail: `${result.published} ${result.published === 1 ? "shift" : "shifts"} published at ${site?.name ?? "the house"} for the week of ${dayHeading(dates[0])}`,
          },
          refresh,
        );
      }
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
              <button type="button" className="button" disabled={busy || !weekLoaded || Boolean(bulkUnread)} onClick={() => void fillWeek()}>Fill open hours</button>
              <button type="button" className="button" disabled={busy || !weekLoaded || Boolean(bulkUnread)} onClick={() => void copyLastWeek()}>Use last week</button>
              <button type="button" className="button primary" disabled={busy} onClick={() => void openPublishWeek()}>Publish week</button>
            </div>
          </div>
          <p className="coverage-hours">{shiftScheduleSummary(shiftClockFromFacts(facts))}</p>
          {!weekLoaded && !error && (
            <p className="coverage-loading" role="status">Loading this week&rsquo;s coverage…</p>
          )}
          {weekLoaded && live.length === 0 && (
            <p className="coverage-empty">
              Nobody is published for this week, so staff have no shifts to see and no one is named on a shift. Fill the usual hours, or leave a shift open for a PRN to take.
            </p>
          )}
          {!draft && <UnreadChecksNotice message={bulkUnread} retrying={rechecking} onRetry={() => void recheck()} />}
          {error && !draft && <p className="form-error" role="alert">{error}</p>}
          {notice && <p className="coverage-notice" role="status">{notice}</p>}

          {weekLoaded && (
          <>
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
                  // Any recorded override label (overtime, not cleared, time off,
                  // Published while NOT READY) is shown with its reason.
                  const override =
                    notes && (splitShiftReason(notes).prefix || /overtime reason|override|time off|past shift corrected|outside this house/i.test(notes))
                      ? notes
                      : null;
                  return (
                    <div key={row.id} className={`coverage-shift${row.staffId ? "" : " is-open"}`}>
                      <div className="coverage-shift-head">
                        <strong>{row.staffId ? nameOf(row.staffId) : unfilledRowLabel(row, now)}</strong>
                        <span>{shiftTimeOnDate(row.startsAt, row.endsAt, day.date)}</span>
                      </div>
                      {row.status === "scheduled" && <p className="coverage-unpublished">Not published yet</p>}
                      {acc && <p className="coverage-accountability">{accountabilityLine(acc)}</p>}
                      <ShiftAckLine shift={row} />
                      {override && <p className="coverage-override">{override}</p>}
                      <span className="coverage-shift-actions">
                        {canOffer && !row.staffId && canStillOffer(row.startsAt, now) && (
                          <button type="button" className="text-button" disabled={busy} onClick={() => void offerRow(row)}>Offer to staff</button>
                        )}
                        <button type="button" className="text-button" onClick={() => openDraft(day.date, row)}>
                          {shiftHasEnded(row.endsAt) ? "Correct past shift" : "Change"}
                        </button>
                        {!shiftHasEnded(row.endsAt) && (
                          <button type="button" className="text-button" onClick={() => setRemoving(row)}>Cancel shift</button>
                        )}
                      </span>
                    </div>
                  );
                })}
                {day.openings.map((opening) => (
                  <div key={opening.id} className="coverage-shift is-open">
                    <div className="coverage-shift-head">
                      <strong>Posted, waiting for someone</strong>
                      <span>
                        {opening.startsAt && opening.endsAt
                          ? shiftTimeOnDate(opening.startsAt, opening.endsAt, day.date)
                          : opening.title}
                      </span>
                    </div>
                    <span className="coverage-shift-actions">
                      <button type="button" className="text-button" disabled={busy} onClick={() => void removeOpening(opening)}>Cancel posting</button>
                    </span>
                  </div>
                ))}
                {canOffer && day.uncovered.length > 0 && (
                  <button type="button" className="coverage-add" onClick={() => offerOpenHours(day.date, day.uncovered[0])}>Offer open hours to staff</button>
                )}
                <button type="button" className="coverage-add" onClick={() => openDraft(day.date)}>Add someone</button>
              </div>
            ))}
          </div>
          </>
          )}
          {publishReview && (
            <PublishReviewDialog
              clear={publishReview.clear}
              held={publishReview.held}
              describe={(shift) => `${shiftWhen(shift.startsAt, shift.endsAt)} · ${shift.staffId ? nameOf(shift.staffId) : "Open shift"}`}
              busy={busy}
              onPublish={(choice) => void publishWeek(publishReview, choice)}
              onClose={() => setPublishReview(null)}
            />
          )}
          {removing && (
            <ConfirmShiftRemoval
              description={`${shiftWhen(removing.startsAt, removing.endsAt)} at ${site.name}`}
              staffName={removing.staffId ? nameOf(removing.staffId) : null}
              published={removing.status === "published"}
              busy={busy}
              onConfirm={() => void removeShift(removing)}
              onClose={() => setRemoving(null)}
            />
          )}
          {draft && (
            <Modal
              title={draft.ended ? "Correct a past shift" : draft.shiftId ? "Change this shift" : `Add coverage, ${dayHeading(draft.date)}`}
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
                    {canOffer && !draft.shiftId && (
                      <option value="__open__" disabled={Boolean(draftTimes && !canStillOffer(draftTimes.startsAt, now))}>
                        Leave open for a PRN
                      </option>
                    )}
                    {CHOICE_GROUPS.map(({ group, label }) => {
                      const rows = candidates.filter((row) => row.group === group);
                      return rows.length === 0 ? null : (
                        <optgroup key={group} label={label(site.name)}>
                          {rows.map((row) => (
                            <option key={row.id} value={row.id} disabled={group === "unavailable"}>
                              {row.name}, {people.find((person) => person.id === row.id)?.role}
                              {row.note ? `. ${row.note}` : ""}
                            </option>
                          ))}
                        </optgroup>
                      );
                    })}
                    {/* Whoever is on it now stays named, even when they could not be picked today. */}
                    {draft.staffId && draft.staffId !== "__open__" && !candidates.some((row) => row.id === draft.staffId) && (
                      <option value={draft.staffId}>{nameOf(draft.staffId)}</option>
                    )}
                  </select>
                </label>
                {draftClearance.warning && (
                  <p className="coverage-clearance-warning" role="alert">
                    {draftClearance.warning}
                  </p>
                )}
                <AssigneeReadinessFlag
                  staffId={correcting ? null : (draftPerson?.id ?? null)}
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
                        changeDraftTimes({ start: start ?? draft.start, end: end ?? draft.end });
                      }}
                    >
                      Use {block} hours
                    </button>
                  ))}
                </div>
                <div className="coverage-draft-times">
                  <label>
                    Starts
                    <input aria-label="Shift starts" type="time" value={draft.start} onChange={(event) => changeDraftTimes({ start: event.target.value, end: draft.end })} />
                  </label>
                  <label>
                    Ends
                    <input aria-label="Shift ends" type="time" value={draft.end} onChange={(event) => changeDraftTimes({ start: draft.start, end: event.target.value })} />
                  </label>
                </div>
                {(draftCheck || Boolean(draft.originalReason.reason)) && (
                  <div className="coverage-checks">
                    {draftCheck && (
                      <p className="coverage-check-hours">
                        {nameOf(draft.staffId)}: {formatHours(draftCheck.weekHours)} this week with this shift
                      </p>
                    )}
                    {draftCheck?.blockers.map((text) => (
                      <p key={text} className="coverage-check is-block" role="alert">{text}</p>
                    ))}
                    {draftCheck?.warnings.map((text) => (
                      <p key={text} className="coverage-check is-warn">{text}</p>
                    ))}
                    {draftCheck?.needsReason.map((row) => (
                      <p key={row.kind} className="coverage-check is-reason">{row.text}</p>
                    ))}
                    {(Boolean(draft.originalReason.reason) ||
                      Boolean(draftCheck?.needsReason.length && !draftCheck.blockers.length)) && (
                      <label>
                        {correcting ? "Reason for the correction (kept with the shift)" : "Reason (kept with the shift)"}
                        <textarea
                          aria-label={correcting ? "Reason for the correction" : "Reason"}
                          rows={2}
                          value={draft.reason}
                          onChange={(event) => setDraft({ ...draft, reason: event.target.value })}
                        />
                      </label>
                    )}
                  </div>
                )}
                <UnreadChecksNotice message={draftUnread} retrying={rechecking} onRetry={() => void recheck()} />
                {draftClearance.loading && (
                  <p className="coverage-loading" role="status">Checking {draftPerson?.name}&rsquo;s training clearance…</p>
                )}
                {(error || draftSpanProblem) && <p className="form-error" role="alert">{error || draftSpanProblem}</p>}
                <div className="coverage-draft-actions">
                  <button
                    type="submit"
                    className="button primary"
                    disabled={busy || Boolean(draftUnread) || draftClearance.loading || !draftTimes || Boolean(draftSpanProblem) || Boolean(draftCheck && draftCheck.blockers.length > 0)}
                  >
                    {correcting ? "Save correction" : "Save coverage"}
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

/** The readiness read runs only for a signed-in viewer with a house picked. */
function canEditSession(session: unknown, siteId: string | null): boolean {
  return Boolean(session && siteId);
}

function addWeek(weekStart: string, direction: number): string {
  const [year, month, day] = weekStart.split("-").map(Number);
  const utc = new Date(Date.UTC(year, (month || 1) - 1, day || 1));
  utc.setUTCDate(utc.getUTCDate() + direction * 7);
  return utc.toISOString().slice(0, 10);
}
