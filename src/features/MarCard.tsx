/**
 * Issue #76 — the scheduled-medication MAR check-off on the Individual chart.
 *
 * Lists the day's scheduled doses (medication × dose time). One tap records
 * Given / Missed / LOA / On hold; Refused / Held / Wasted (T614) ask for a
 * reason and pills first, then record the outcome on the dose and the
 * supply event beside it. Any outcome "marks" the dose and clears its
 * Overview due item. A recorded dose is final (T616): its outcome buttons
 * go away and the only way to change it is "Correct this entry", which
 * needs a reason and is archived as a new history row. PRN medications get
 * their own section with "Log PRN dose" (T617), reason required, exactly
 * as on the medication board. Never uses "eMAR" / "T-Log" jargon;
 * Individuals wording only.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Pill } from "lucide-react";
import { Avatar, Empty } from "../components";
import { useData } from "../data/DataProvider";
import { useDosesSavedElsewhere } from "../data/savedElsewhere";
import { canCorrectDoseMark, canLogDoseException, canLogPrnDose } from "../data/chart";
import { MED_ADMIN_CLEARANCE_MESSAGE } from "../data/medClearance";
import { useMedAdminLockState } from "./medAdminLock";
import MarMonthGrid from "./MarMonthGrid";
import PrnDoseResult from "./PrnDoseResult";
import { pairMarksWithExceptions } from "../data/marMonth";
import { MarViewSwitch, type MarView } from "./MarViewSwitch";
import "./marMonth.css";
import { centralTodayIso } from "../data/menuRecords";
import {
  formatCentralTime,
  marDayHeading,
  shiftIsoDate,
} from "./mobile/mar";
import { formatClock, hhmmToMinutes } from "../data/dueItems";
import { doseSlotScheduled } from "../data/doseSchedule";
import { AllergyLine, MedFacts } from "./MedVerify";
import { MedAllergyFlag, MedAllergyTag, confirmGiven } from "./medAllergy";
import { isAllergyConflictError, mustNotGive } from "../data/medicationAllergy";
import type { IndividualProfile } from "../data/planStack";
import MedicationScriptLink from "./medicationOrders/MedicationScriptLink";
import {
  medOnHand,
  onHandDaysLeftLabel,
  onHandHeadline,
  type MedOnHand,
} from "../data/medInventory";
import type {
  DoseExceptionKind,
  MedDoseMark,
  MedDoseMarkStatus,
  MedInventoryView,
  PrnDoseLog,
} from "../data/types";

/** T614: every MAR administration outcome, in the order a pass meets them. */
const STATUS_ORDER: MedDoseMarkStatus[] = [
  "given",
  "refused",
  "held",
  "wasted",
  "missed",
  "loa",
  "on_hold",
];
const STATUS_LABEL: Record<MedDoseMarkStatus, string> = {
  given: "Given",
  missed: "Missed",
  loa: "LOA",
  on_hold: "On hold",
  refused: "Refused",
  held: "Held",
  wasted: "Wasted",
};
/** Outcomes that also log a supply exception: they need a reason and pills. */
const NEEDS_REASON: ReadonlySet<MedDoseMarkStatus> = new Set(["refused", "held", "wasted"]);

interface OutcomeForm {
  key: string;
  medicationId: string;
  doseTime: string;
  /** "first" records a new outcome; "correct" changes a recorded one (T616). */
  mode: "first" | "correct";
  status: MedDoseMarkStatus | null;
  reason: string;
  pills: number;
  lateReason: string;
  /** The API said this first mark is past its window: ask for a late reason. */
  needsLate: boolean;
}
const EXCEPTION_LABEL: Record<DoseExceptionKind, string> = {
  refused: "Refused",
  held: "Held",
  wasted: "Wasted",
};

interface DoseRow {
  view: MedInventoryView;
  medicationId: string;
  medName: string;
  strength: string;
  doseTime: string;
  minutes: number;
}

export default function MarCard({
  individualId,
  individualName = "",
  siteName,
  logoDataUrl,
  onMarksChanged,
  photoUrl,
  color,
  profile,
}: {
  individualId: string;
  /** Printed on the month grid's audit header. */
  individualName?: string;
  siteName?: string;
  logoDataUrl?: string | null;
  /** Called after a mark lands (or a refusal reveals one) so the chart
   * can refresh its own med data — the countdown reads separate state. */
  onMarksChanged?: () => void;
  /** Shown beside the name so staff can check who they are giving to. */
  photoUrl?: string | null;
  color?: string;
  /** T746: the chart's allergies, shown beside the name while doses are recorded. */
  profile?: Pick<IndividualProfile, "allergies" | "allergiesStamp"> | null;
}) {
  const { api, session, workspace } = useData();
  const dosesElsewhere = useDosesSavedElsewhere();
  // Wave 7M: the MAR day is the agency (Central) day — the same day the
  // phone MAR writes and the due-item clock uses. The old UTC day made
  // every dose read "Not marked" from 7 p.m. on, though the mark existed.
  const today = centralTodayIso();
  // Dated view (mirrors the phone MAR): the card opens on Central today
  // and can page to any other day; marks and exceptions load for the
  // viewed day, while the on-hand countdown stays a today fact.
  const [dateIso, setDateIso] = useState(today);
  // Day pass (record doses) or the read-only month grid (audit view).
  const [view, setView] = useState<MarView>("day");
  const [views, setViews] = useState<MedInventoryView[] | null>(null);
  const [marks, setMarks] = useState<MedDoseMark[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  // A mark recorded after the dose window ends needs a late reason; when
  // the API refuses for that, the row opens a reason input and retries.
  const [latePrompt, setLatePrompt] = useState<{
    key: string;
    status: MedDoseMarkStatus;
    reason: string;
  } | null>(null);
  // T614/T616: the reason form for Refused / Held / Wasted, and the
  // explicit correction flow for a recorded dose.
  const [outcomeForm, setOutcomeForm] = useState<OutcomeForm | null>(null);
  const [notice, setNotice] = useState("");
  // T617: PRN doses (listed for the viewed day; logged from today).
  const [prnLogs, setPrnLogs] = useState<PrnDoseLog[]>([]);
  const [prnForm, setPrnForm] = useState<{
    medicationId: string;
    reason: string;
    followUp: string;
  } | null>(null);
  // Clearance gate: an uncleared DSP sees the record but no mark buttons.
  // The lock reason names what still gates (D55: never training hours).
  const medLock = useMedAdminLockState(api, session);
  const medLocked = medLock.locked;
  // Wave 4C: the same on-hand countdown the phone MAR shows under each
  // med — newest count baseline minus doses recorded Given since — so
  // the chart MAR reads one figure with the board and the forecast. The
  // range read mirrors MobileMar: earliest baseline through today. A
  // failed read names the figure unavailable; it never shows the raw
  // recorded count as on hand.
  const [marksRange, setMarksRange] = useState<MedDoseMark[] | null>(null);
  const [rangeLoad, setRangeLoad] = useState<"loading" | "ready" | "failed">(
    "loading",
  );

  async function reloadRange(inv: MedInventoryView[]) {
    const earliest =
      inv
        .map((view) => (view.lastCountedOn ?? view.deliveredOn ?? today).slice(0, 10))
        .sort()[0] ?? today;
    try {
      setMarksRange(await api.getMedDoseMarksInRange(individualId, earliest, today));
      setRangeLoad("ready");
    } catch {
      setMarksRange(null);
      setRangeLoad("failed");
    }
  }

  // Only the newest read of the day's doses is shown: one begun before a dose
  // was recorded here would put "Not marked" back.
  const marksRead = useRef(0);
  async function readMarks() {
    const read = ++marksRead.current;
    const rows = await api.getMedDoseMarks(individualId, dateIso);
    if (read === marksRead.current) setMarks(rows);
  }

  async function reloadMarks() {
    try {
      await readMarks();
    } catch (err) {
      setError((err as Error).message);
    }
    if (views) await reloadRange(views);
  }

  /** After a write that also touched exceptions or PRN logs: re-read the
   * inventory views (they carry the exceptions) and the PRN log too. */
  async function reloadAll() {
    let inv = views;
    try {
      inv = await api.getMedInventory(individualId);
      setViews(inv);
    } catch (err) {
      setError((err as Error).message);
    }
    try {
      await readMarks();
    } catch (err) {
      setError((err as Error).message);
    }
    await reloadPrn();
    if (inv) await reloadRange(inv);
  }

  async function reloadPrn() {
    try {
      setPrnLogs(await api.listPrnDoses(individualId));
    } catch {
      setPrnLogs([]);
    }
  }

  // Another person or day starts afresh. A workspace reload (an allergy or a
  // medication saved) or a dose saved in another tab reads again in place: a
  // dose form that is open keeps what was typed in it.
  const page = `${individualId}|${dateIso}`;
  const shownPage = useRef("");
  useEffect(() => {
    let live = true;
    if (shownPage.current !== page) {
      shownPage.current = page;
      setViews(null);
      setError("");
      setMarksRange(null);
      setRangeLoad("loading");
      setOutcomeForm(null);
      setPrnForm(null);
      setNotice("");
    }
    Promise.all([api.getMedInventory(individualId), readMarks()])
      .then(([inv]) => {
        if (!live) return;
        setViews(inv);
        void reloadRange(inv);
        if (inv.some((view) => view.kind === "prn")) void reloadPrn();
      })
      .catch((err) => live && setError((err as Error).message));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, page, workspace, dosesElsewhere]);

  const doses = useMemo<DoseRow[]>(() => {
    const rows: DoseRow[] = [];
    for (const v of views ?? []) {
      if (v.kind !== "scheduled") continue;
      for (const t of v.doseTimes) {
        // T119: a slot before an activated order's first dose is not on
        // the schedule unless someone recorded a mark against it anyway.
        const marked = marks.some((m) => m.medicationId === v.medicationId && m.doseTime === t);
        if (!marked && !doseSlotScheduled(v, dateIso, t)) continue;
        rows.push({
          view: v,
          medicationId: v.medicationId,
          medName: v.medicationName,
          strength: v.strength,
          doseTime: t,
          minutes: hhmmToMinutes(t),
        });
      }
    }
    return rows.sort((a, b) => a.minutes - b.minutes);
  }, [views, marks, dateIso]);

  // Exceptions (refused / held / wasted) recorded on the viewed day —
  // the phone MAR's "Other" list, filtered the same way.
  // T545: a Refused/Held recorded on the phone is a mark plus an
  // exception; the mark row shows it (with the reason), so only exceptions
  // with no mark are listed here.
  const dayExceptions = useMemo(() => {
    const all = (views ?? []).flatMap((view) =>
      view.doseExceptions.filter((exception) => exception.occurredOn === dateIso),
    );
    const { byMarkId, unpaired } = pairMarksWithExceptions(marks, all);
    const unpairedIds = new Set(unpaired.map((exception) => exception.id));
    return {
      byMarkId,
      rows: (views ?? []).flatMap((view) =>
        view.doseExceptions
          .filter((exception) => unpairedIds.has(exception.id))
          .map((exception) => ({ view, exception })),
      ),
    };
  }, [views, marks, dateIso]);

  const onHandByMed = new Map<string, MedOnHand>();
  for (const view of views ?? []) {
    if (view.kind !== "scheduled") continue;
    onHandByMed.set(view.medicationId, medOnHand(view, marksRange, today, rangeLoad));
  }

  if (!session) return null;
  const viewer = session;
  const roleCanMark = canLogDoseException(session.roleKey);
  const canMark = roleCanMark && !medLocked;
  const canLogPrn = canLogPrnDose(session.roleKey) && !medLocked;
  const prnViews = (views ?? []).filter((view) => view.kind === "prn");

  function markFor(medicationId: string, doseTime: string): MedDoseMark | undefined {
    return marks.find(
      (m) => m.medicationId === medicationId && m.doseTime === doseTime,
    );
  }

  /**
   * T614/T616: record Refused / Held / Wasted (reason + pills), or correct a
   * recorded dose (new outcome + reason). The mark goes first — it is the
   * dose record and carries the window, late and "Already marked" checks —
   * then the supply exception beside it, as the phone MAR does.
   */
  async function submitOutcome(form: OutcomeForm) {
    const status = form.status;
    if (!status) return;
    const existing = markFor(form.medicationId, form.doseTime);
    const reason = form.reason.trim();
    const med = views?.find((view) => view.medicationId === form.medicationId);
    if (status === "given" && !(await confirmGiven(med))) return;
    setError("");
    setNotice("");
    setBusy(form.key);
    let marked = false;
    try {
      await api.markMedDose({
        medicationId: form.medicationId,
        doseDate: dateIso,
        doseTime: form.doseTime,
        status,
        lateReason: form.needsLate && form.lateReason.trim() ? form.lateReason.trim() : undefined,
        baseMarkedAt: form.mode === "correct" ? existing?.markedAt : undefined,
        correctionReason: form.mode === "correct" ? reason : undefined,
        allergyConfirmed: med ? mustNotGive(med) : undefined,
      });
      marked = true;
      if (NEEDS_REASON.has(status)) {
        await api.addMedDoseException({
          medicationId: form.medicationId,
          kind: status as DoseExceptionKind,
          pillsAffected: form.pills,
          reason,
          occurredOn: dateIso,
        });
      }
      setOutcomeForm(null);
      setNotice(
        form.mode === "correct"
          ? `Corrected to ${STATUS_LABEL[status]}. The earlier entry is kept in the history.`
          : `${STATUS_LABEL[status]} recorded.`,
      );
      await reloadAll();
      onMarksChanged?.();
    } catch (err) {
      const message = (err as Error).message;
      if (marked) {
        // The outcome is on the MAR; only the reason/pill note failed.
        setOutcomeForm(null);
        setError(
          `${STATUS_LABEL[status]} is recorded on the MAR, but the reason and pill count did not save (${message}). Add them from the medication supply forecast.`,
        );
        await reloadAll();
        onMarksChanged?.();
      } else if (
        form.mode === "first" &&
        !form.needsLate &&
        message.includes("past its recording window")
      ) {
        setOutcomeForm({ ...form, needsLate: true });
      } else {
        setError(message);
        if (message.startsWith("Already ")) {
          setOutcomeForm(null);
          await reloadMarks();
          onMarksChanged?.();
        }
      }
    } finally {
      setBusy(null);
    }
  }

  /** T617: log a PRN dose from the MAR Day — reason required. */
  async function submitPrn(medicationId: string, reason: string, followUp: string) {
    const med = prnViews.find((view) => view.medicationId === medicationId);
    const name = med?.medicationName ?? "";
    if (!(await confirmGiven(med))) return;
    setError("");
    setNotice("");
    setBusy(`prn:${medicationId}`);
    try {
      await api.logPrnDose(medicationId, {
        pills: 1,
        reason: reason.trim(),
        followUp: followUp.trim() || undefined,
        allergyConfirmed: med ? mustNotGive(med) : undefined,
      });
      setPrnForm(null);
      setNotice(`PRN dose logged · ${name}`.trim());
      await reloadAll();
      onMarksChanged?.();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function mark(
    medicationId: string,
    doseTime: string,
    status: MedDoseMarkStatus,
    lateReason?: string,
  ) {
    const key = `${medicationId}:${doseTime}`;
    const med = views?.find((view) => view.medicationId === medicationId);
    // A late reason means this dose was already asked about on the first try.
    if (status === "given" && !lateReason && !(await confirmGiven(med))) return;
    setError("");
    setNotice("");
    setBusy(key);
    try {
      await api.markMedDose({
        medicationId,
        // The viewed day, exactly as the phone MAR passes it: the API
        // judges the recording window from this date, so a past day's
        // first mark comes back "past its recording window" and lands
        // through the late-reason retry below — never silently
        // back-dated — and an early/future mark is refused by the API
        // and shown as an error.
        doseDate: dateIso,
        doseTime,
        status,
        lateReason,
        // T616: one-tap outcomes are offered only on an unmarked dose, so
        // this is always a first mark — never a base. If another session
        // marked the dose meanwhile the API refuses ("Already … by").
        // Corrections go through submitOutcome with a reason.
        baseMarkedAt: undefined,
        allergyConfirmed: med ? mustNotGive(med) : undefined,
      });
      setLatePrompt(null);
      await reloadMarks();
      onMarksChanged?.();
    } catch (err) {
      const message = (err as Error).message;
      if (!lateReason && message.includes("past its recording window")) {
        setLatePrompt({ key, status, reason: "" });
      } else if (isAllergyConflictError(err)) {
        // The allergy was recorded after this screen loaded: show the flag too.
        await reloadAll();
        setError(message);
      } else {
        setError(message);
        if (message.startsWith("Already ")) {
          // Someone else marked this dose: pull the real mark in so the
          // row now shows who recorded it instead of "Not marked".
          await reloadMarks();
          onMarksChanged?.();
        }
      }
    } finally {
      setBusy(null);
    }
  }

  if (view === "month") {
    return (
      <section className="chart-widget mar-card is-month" aria-labelledby="mar-heading">
        <div className="chart-widget-head">
          <h2 id="mar-heading">
            <Pill size={16} aria-hidden="true" /> Medication administration — month
          </h2>
        </div>
        <MarViewSwitch value={view} onChange={setView} />
        <MarMonthGrid
          individualId={individualId}
          individualName={individualName}
          siteName={siteName}
          logoDataUrl={logoDataUrl}
          initialMonth={dateIso.slice(0, 7)}
        />
      </section>
    );
  }

  return (
    <section className="chart-widget mar-card" aria-labelledby="mar-heading">
      <div className="chart-widget-head">
        <h2 id="mar-heading">
          <Pill size={16} aria-hidden="true" /> Medication administration —{" "}
          {dateIso === today ? "today" : marDayHeading(dateIso, today)}
        </h2>
      </div>
      {individualName && (
        <div className="mar-person">
          <Avatar name={individualName} color={color} src={photoUrl} />
          <span>
            <strong>{individualName}</strong>
            {siteName && <small>{siteName}</small>}
          </span>
          <AllergyLine profile={profile} />
        </div>
      )}
      <MarViewSwitch value={view} onChange={setView} />
      <p className="muted mar-help">
        {dateIso === today ? (
          <>
            Scheduled doses for today. Record each dose as Given, Refused,
            Held, Wasted, Missed, LOA, or On hold — any of these clears the
            dose from the site due-items list.
          </>
        ) : (
          <>
            Scheduled doses for {marDayHeading(dateIso, today)}. Recording a
            dose for a past day asks for a late-entry reason.
          </>
        )}{" "}
        A recorded dose is final; to fix a mistake use Correct this entry and
        say why.
      </p>

      {medLocked && roleCanMark && (
        <p className="muted mar-lock-note">{medLock.message ?? `${MED_ADMIN_CLEARANCE_MESSAGE}.`}</p>
      )}

      {/* D65 (founder, 2026-12-17): no medication-consent banner on the
          MAR, and consent state never blocks a mark. Consent gaps stay
          on the chart and compliance surfaces. Absence is the design. */}

      {/* Day navigation, mirroring the phone MAR: page by day, with a
          one-tap return to today whenever another day is on screen. */}
      <div className="mar-daynav">
        <button
          type="button"
          className="button mar-daynav-button"
          aria-label="Previous day"
          onClick={() => {
            setDateIso((value) => shiftIsoDate(value, -1));
            setLatePrompt(null);
          }}
        >
          <ChevronLeft size={18} aria-hidden="true" />
        </button>
        <span className="mar-daynav-label">
          <strong>{marDayHeading(dateIso, today)}</strong>
          <span className="muted"> · All times Central</span>
        </span>
        <button
          type="button"
          className="button mar-daynav-button"
          aria-label="Next day"
          onClick={() => {
            setDateIso((value) => shiftIsoDate(value, 1));
            setLatePrompt(null);
          }}
        >
          <ChevronRight size={18} aria-hidden="true" />
        </button>
        {dateIso !== today && (
          <button
            type="button"
            className="button mar-daynav-today"
            onClick={() => {
              setDateIso(today);
              setLatePrompt(null);
            }}
          >
            Back to today
          </button>
        )}
      </div>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="mar-notice" role="status">
          {notice}
        </p>
      )}

      {views && doses.length === 0 && (
        <Empty
          mark="none"
          title="No scheduled doses"
          text={`No scheduled medications with dose times for ${
            dateIso === today ? "today" : "this day"
          }.`}
        />
      )}

      {onHandByMed.size > 0 && (
        <ul className="record-list mar-supply" aria-label="Pills on hand">
          {(views ?? [])
            .filter((view) => onHandByMed.has(view.medicationId))
            .map((view) => {
              const state = onHandByMed.get(view.medicationId)!;
              const days = onHandDaysLeftLabel(state);
              return (
                <li key={view.medicationId} className="record-row mar-supply-row">
                  <span>
                    <strong>
                      {view.medicationName} {view.strength}
                    </strong>{" "}
                    · {onHandHeadline(state)}
                    {days ? ` · ${days}` : ""} <MedAllergyTag med={view} />
                  </span>
                </li>
              );
            })}
        </ul>
      )}

      {doses.length > 0 && (
        <ul className="record-list mar-list">
          {doses.map((dose) => {
            const key = `${dose.medicationId}:${dose.doseTime}`;
            const existing = markFor(dose.medicationId, dose.doseTime);
            return (
              <li key={key} className="record-row mar-row">
                <div className="mar-row-body">
                  <strong>
                    {dose.medName} {dose.strength}
                  </strong>
                  <span className="muted"> · {formatClock(dose.minutes)}</span>
                  <MedAllergyFlag med={dose.view} />
                  <MedFacts med={dose.view} />
                  {existing ? (
                    <p className="muted mar-status">
                      {STATUS_LABEL[existing.status]} · {existing.markedByName}
                      {dayExceptions.byMarkId.get(existing.id)
                        ? ` · ${dayExceptions.byMarkId.get(existing.id)!.reason}`
                        : ""}
                      {existing.late
                        ? ` · Late${existing.lateReason ? `: ${existing.lateReason}` : ""}`
                        : ""}
                      {existing.correctionReason
                        ? ` · Corrected: ${existing.correctionReason}`
                        : ""}
                    </p>
                  ) : (
                    <p className="muted mar-status mar-status-open">Not marked</p>
                  )}
                  {/* D61: the medication's script, one tap from the MAR row. */}
                  <MedicationScriptLink
                    compact
                    fileId={dose.view.prescriptionFileId}
                    medicationName={dose.medName}
                  />
                  {latePrompt?.key === key && (
                    <form
                      className="stack"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void mark(
                          dose.medicationId,
                          dose.doseTime,
                          latePrompt.status,
                          latePrompt.reason,
                        );
                      }}
                    >
                      <label>
                        This dose is past its recording window. Reason for the
                        late entry (required)
                        <input
                          value={latePrompt.reason}
                          onChange={(event) =>
                            setLatePrompt((prev) =>
                              prev
                                ? { ...prev, reason: event.target.value }
                                : prev,
                            )
                          }
                        />
                      </label>
                      <button
                        className="button primary"
                        type="submit"
                        disabled={!latePrompt.reason.trim() || busy === key}
                      >
                        Save late entry
                      </button>
                    </form>
                  )}
                  {outcomeForm?.key === key && (
                    <OutcomeFormView
                      form={outcomeForm}
                      current={existing?.status ?? null}
                      busy={busy === key}
                      onChange={setOutcomeForm}
                      onCancel={() => setOutcomeForm(null)}
                      onSubmit={() => void submitOutcome(outcomeForm)}
                    />
                  )}
                </div>
                {canMark && !existing && outcomeForm?.key !== key && (
                  <div className="mar-actions" role="group" aria-label={`Record the ${formatClock(dose.minutes)} dose`}>
                    {STATUS_ORDER.map((status) => (
                      <button
                        key={status}
                        type="button"
                        className="button mar-status-button"
                        disabled={busy === key}
                        onClick={() => {
                          if (NEEDS_REASON.has(status)) {
                            setLatePrompt(null);
                            setOutcomeForm({
                              key,
                              medicationId: dose.medicationId,
                              doseTime: dose.doseTime,
                              mode: "first",
                              status,
                              reason: "",
                              pills: 1,
                              lateReason: "",
                              needsLate: false,
                            });
                          } else {
                            void mark(dose.medicationId, dose.doseTime, status);
                          }
                        }}
                      >
                        {STATUS_LABEL[status]}
                      </button>
                    ))}
                  </div>
                )}
                {/* T616: a recorded dose is final — no outcome buttons. A
                    deliberate, reasoned correction is the only way in. */}
                {canMark && existing && outcomeForm?.key !== key && (
                  <div className="mar-actions">
                    {canCorrectDoseMark(viewer.roleKey, viewer.userId, existing) ? (
                      <button
                        type="button"
                        className="button mar-status-button"
                        disabled={busy === key}
                        onClick={() => {
                          setLatePrompt(null);
                          setOutcomeForm({
                            key,
                            medicationId: dose.medicationId,
                            doseTime: dose.doseTime,
                            mode: "correct",
                            status: null,
                            reason: "",
                            pills: 1,
                            lateReason: "",
                            needsLate: false,
                          });
                        }}
                      >
                        Correct this entry
                      </button>
                    ) : (
                      <p className="muted mar-locked-note">
                        Recorded. Ask your house manager or nurse to correct it.
                      </p>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* T617: PRN medications, logged from the MAR Day with a reason. */}
      {prnViews.length > 0 && (
        <div className="mar-prn">
          <h3 className="stack-subhead">PRN (as needed) — {marDayHeading(dateIso, today)}</h3>
          <ul className="record-list">
            {prnViews.map((view) => {
              const dayLogs = prnLogs
                .filter((log) => log.medicationId === view.medicationId && log.givenOn === dateIso)
                .sort((a, b) => a.givenAt.localeCompare(b.givenAt));
              const open = prnForm?.medicationId === view.medicationId;
              const prnKey = `prn:${view.medicationId}`;
              return (
                <li key={view.medicationId} className="record-row mar-row mar-prn-row">
                  <div className="mar-row-body">
                    <strong>
                      {view.medicationName} {view.strength}
                    </strong>
                    <span className="muted"> · PRN</span>
                    <MedAllergyFlag med={view} />
                    <MedFacts med={view} />
                    {dayLogs.length === 0 ? (
                      <p className="muted mar-status">No PRN dose logged this day</p>
                    ) : (
                      dayLogs.map((log) => (
                        <div key={log.id}>
                        <p className="muted mar-status">
                          Given {formatCentralTime(log.givenAt)} Central · {log.givenByName || "staff"} ·{" "}
                          {log.reason}
                        </p>
                        <PrnDoseResult
                          log={log}
                          medicationName={view.medicationName}
                          canRecord={canLogPrn}
                          onSaved={async () => {
                            await reloadAll();
                            onMarksChanged?.();
                          }}
                        />
                        </div>
                      ))
                    )}
                    <MedicationScriptLink
                      compact
                      fileId={view.prescriptionFileId}
                      medicationName={view.medicationName}
                    />
                    {open && prnForm && (
                      <form
                        className="stack"
                        onSubmit={(event) => {
                          event.preventDefault();
                          if (prnForm.reason.trim()) {
                            void submitPrn(view.medicationId, prnForm.reason, prnForm.followUp);
                          }
                        }}
                      >
                        <label>
                          Why {view.medicationName} was given (required)
                          <input
                            value={prnForm.reason}
                            onChange={(event) =>
                              setPrnForm((prev) => (prev ? { ...prev, reason: event.target.value } : prev))
                            }
                          />
                        </label>
                        <label>
                          Follow-up note (optional)
                          <input
                            value={prnForm.followUp}
                            onChange={(event) =>
                              setPrnForm((prev) => (prev ? { ...prev, followUp: event.target.value } : prev))
                            }
                          />
                        </label>
                        <div className="chart-actions">
                          <button
                            className="button primary"
                            type="submit"
                            disabled={!prnForm.reason.trim() || busy === prnKey}
                          >
                            <Pill size={16} aria-hidden="true" /> Log PRN dose
                          </button>
                          <button className="button" type="button" onClick={() => setPrnForm(null)}>
                            Cancel
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                  {canLogPrn && dateIso === today && !open && (
                    <div className="mar-actions">
                      <button
                        type="button"
                        className="button mar-status-button"
                        onClick={() =>
                          setPrnForm({ medicationId: view.medicationId, reason: "", followUp: "" })
                        }
                      >
                        Log PRN dose
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {canLogPrn && dateIso !== today && (
            <p className="muted">PRN doses are logged at the time they are given. Go back to today to log one.</p>
          )}
        </div>
      )}

      {dayExceptions.rows.length > 0 && (
        <div>
          <h3 className="stack-subhead">
            Exceptions — {marDayHeading(dateIso, today)}
          </h3>
          <ul className="record-list">
            {dayExceptions.rows.map(({ view, exception }) => (
              <li key={exception.id} className="record-row">
                <div className="mar-row-body">
                  <strong>
                    {view.medicationName} {view.strength}
                  </strong>
                  <span className="muted">
                    {" "}
                    · {EXCEPTION_LABEL[exception.kind]}
                  </span>
                  <p className="muted mar-status">
                    {exception.pillsAffected} pill
                    {exception.pillsAffected === 1 ? "" : "s"} ·{" "}
                    {exception.reason} · {formatCentralTime(exception.createdAt)}{" "}
                    Central
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/**
 * The reason form for Refused / Held / Wasted (first record), and the
 * T616 correction form (choose the corrected outcome, say why). Labels in
 * plain words; every target at least 48px through the shared button CSS.
 */
function OutcomeFormView({
  form,
  current,
  busy,
  onChange,
  onCancel,
  onSubmit,
}: {
  form: OutcomeForm;
  current: MedDoseMarkStatus | null;
  busy: boolean;
  onChange: (next: OutcomeForm) => void;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  const correcting = form.mode === "correct";
  const status = form.status;
  const needsPills = status !== null && NEEDS_REASON.has(status);
  const canSubmit =
    !busy &&
    status !== null &&
    form.reason.trim().length > 0 &&
    (!needsPills || form.pills >= 1) &&
    (!form.needsLate || form.lateReason.trim().length > 0);
  return (
    <form
      className="stack mar-outcome-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit) onSubmit();
      }}
    >
      {correcting ? (
        <>
          <p className="muted">
            Recorded as {current ? STATUS_LABEL[current] : "—"}. Choose the correct outcome.
            The current entry is kept in the history.
          </p>
          <div className="mar-actions" role="group" aria-label="Corrected outcome">
            {STATUS_ORDER.filter((option) => option !== current).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={status === option}
                className={status === option ? "button primary mar-status-button" : "button mar-status-button"}
                onClick={() => onChange({ ...form, status: option })}
              >
                {STATUS_LABEL[option]}
              </button>
            ))}
          </div>
        </>
      ) : (
        <p className="muted">
          Recording <strong>{status ? STATUS_LABEL[status] : ""}</strong> for this dose.
        </p>
      )}
      <label>
        {correcting ? "Why are you correcting this entry? (required)" : "Reason (required)"}
        <input
          value={form.reason}
          onChange={(event) => onChange({ ...form, reason: event.target.value })}
        />
      </label>
      {needsPills && (
        <label>
          Pills affected
          <input
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            value={form.pills}
            onChange={(event) =>
              onChange({ ...form, pills: Math.max(0, Math.floor(Number(event.target.value) || 0)) })
            }
          />
        </label>
      )}
      {form.needsLate && (
        <label>
          This dose is past its recording window. Reason for the late entry (required)
          <input
            value={form.lateReason}
            onChange={(event) => onChange({ ...form, lateReason: event.target.value })}
          />
        </label>
      )}
      <div className="chart-actions">
        <button className="button primary" type="submit" disabled={!canSubmit}>
          {correcting ? "Save correction" : `Save ${status ? STATUS_LABEL[status] : ""}`}
        </button>
        <button className="button" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
