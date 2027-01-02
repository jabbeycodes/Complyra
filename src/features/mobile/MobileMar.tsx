import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { ChevronLeft, ChevronRight, FileText, Pill } from "lucide-react";
import type { ComplyraApi } from "../../data/localApi";
import { useData } from "../../data/DataProvider";
import { useDosesSavedElsewhere } from "../../data/savedElsewhere";
import {
  MAR_EXCEPTION_MARKS,
  type DoseExceptionKind,
  type MedDoseMark,
  type MedDoseMarkStatus,
  type MedInventoryView,
  type PrnDoseLog,
  type SessionUser,
} from "../../data/types";
import {
  canLogDoseException,
  canLogPrnDose,
  canRecordDelivery,
} from "../../data/chart";
import { hhmmToMinutes } from "../../data/dueItems";
import {
  countUnknownNote,
  deliveryHistoryLabel,
  expectedCountNow,
  supplyCountdown,
} from "../../data/medInventory";
import { CountUnknownForm } from "../medInventory/CountUnknownForm";
import { MED_ADMIN_CLEARANCE_MESSAGE } from "../../data/medClearance";
import { AppSelect } from "../../components/AppSelect";
import { useMedAdminLockState } from "../medAdminLock";
import { formatPillCount, type MedCountdown } from "./medcount";
import MobilePeopleList, { PersonAvatar } from "./MobilePeopleList";
import type { WorkspaceIndividual } from "./types";
import { chartSectionId } from "../sectionLinks";
import {
  centralNowHhmm,
  centralTodayIso,
  doseStatusText,
  formatCentralTime,
  formatDoseTime,
  formatIsoDay,
  frequencyText,
  groupPasses,
  marDayHeading,
  passSummaryText,
  passState,
  PASS_STATE_LABEL,
  shiftIsoDate,
  weekOf,
  type MarPassMed,
} from "./mar";
import MarMonthGrid from "../MarMonthGrid";
import PrnDoseResult from "../PrnDoseResult";
import { AllergyLine, MedFactLines, MedFacts } from "../MedVerify";
import { MedAllergyFlag, MedAllergyTag, confirmGiven } from "../medAllergy";
import { isAllergyConflictError, mustNotGive } from "../../data/medicationAllergy";
import { startAtTop } from "../../navigation/scrollPlace";
import { pairMarksWithExceptions } from "../../data/marMonth";
import { useOperatingRules } from "../employeeHub/useOvertimeLines";
import "./marPhone.css";
import "../marMonth.css";
import MedicationScriptLink from "../medicationOrders/MedicationScriptLink";
import type { ChartPerson } from "../../navigation/routes";

type MarTab = "scheduled" | "prn" | "other" | "month";
type RecordChoice = MedDoseMarkStatus | DoseExceptionKind;

const RECORD_GROUPS: {
  legend: string;
  choices: { value: RecordChoice; label: string }[];
}[] = [
  {
    legend: "Given or not due",
    choices: [
      { value: "given", label: "Given" },
      { value: "missed", label: "Missed" },
      { value: "loa", label: "LOA" },
      { value: "on_hold", label: "On hold" },
    ],
  },
  {
    legend: "Not given — reason needed",
    choices: [
      { value: "refused", label: "Refused" },
      { value: "held", label: "Held" },
      { value: "wasted", label: "Wasted" },
    ],
  },
];

/**
 * T545/T614: every choice records the dose itself on the MAR (a
 * med_dose_marks row for this exact slot), so the pass shows it at once,
 * a reload shows it, the unmarked-dose sweep stops counting it, and a
 * second save is refused with "Already marked … by". Refused, Held and
 * (T614) Wasted are MAR outcomes too: each records the dose slot and also
 * logs the exception (reason, pills, refusal streak). Only Wasted pills
 * leave the supply count (T615).
 */
const RECORD_LABEL = Object.fromEntries(
  RECORD_GROUPS.flatMap((group) => group.choices.map((choice) => [choice.value, choice.label])),
) as Record<RecordChoice, string>;

/** "Refused recorded · QA Vitamin D3 1000 IU · 8:00 AM pass". */
function savedDoseText(
  choice: RecordChoice,
  med: MedInventoryView,
  doseTime: string,
): string {
  const what = `${RECORD_LABEL[choice]} recorded`;
  return `${what} · ${med.medicationName} ${med.strength} · ${formatDoseTime(doseTime)} pass`;
}

const MARK_CHOICES: MedDoseMarkStatus[] = [
  "given",
  "missed",
  "loa",
  "on_hold",
  ...MAR_EXCEPTION_MARKS,
];
const EXCEPTION_CHOICES: DoseExceptionKind[] = ["refused", "held", "wasted"];

/**
 * Person header band: who the medications are for, with active allergies
 * shown up front (a safety fact, never hidden behind a tap) and contacts and
 * diagnoses one tap away.
 */
export function PersonHeader({
  person,
  onOpenChart,
}: {
  person: WorkspaceIndividual;
  onOpenChart: (person: ChartPerson) => void;
}) {
  const [open, setOpen] = useState(false);
  const profile = person.profile;
  const allergies = (profile?.allergies ?? []).filter(
    (allergy) => allergy.status === "active",
  );
  return (
    <section className="msh-person-card msh-person-band">
      <div className="msh-person-main">
        <PersonAvatar person={person} size={52} />
        <div className="msh-person-id">
          <strong>{person.name}</strong>
          <small>{person.site}</small>
        </div>
        <button
          type="button"
          className="msh-band-button"
          onClick={() => onOpenChart({ individualId: person.id })}
        >
          <FileText size={16} aria-hidden="true" /> Chart
        </button>
      </div>
      <AllergyLine profile={profile} />
      <Collapsible open={open} onOpenChange={(next) => setOpen(next)}>
      <CollapsibleTrigger className="msh-facts-toggle">
        {open ? "Hide" : "Show"} contacts and diagnoses
      </CollapsibleTrigger>
      <CollapsiblePanel className="msh-facts">
          <div>
            <h4>Allergies</h4>
            {allergies.length === 0 && <p>No allergies listed.</p>}
            {allergies.map((allergy) => (
              <p key={allergy.allergen}>
                <strong>{allergy.allergen}</strong>
                {allergy.reaction ? ` — ${allergy.reaction}` : ""}
              </p>
            ))}
          </div>
          <div>
            <h4>Diagnoses</h4>
            <p>{profile?.diagnosis?.trim() || "No diagnosis on file."}</p>
          </div>
          <div>
            <h4>Contacts</h4>
            {(profile?.guardians ?? []).length === 0 &&
              (profile?.providerContacts ?? []).length === 0 && (
                <p>No contacts on file.</p>
              )}
            {(profile?.guardians ?? []).map((guardian) => (
              <p key={`g-${guardian.name}`}>
                <strong>{guardian.name}</strong>
                {guardian.relationship ? ` · ${guardian.relationship}` : ""}
                {guardian.phone ? ` · ${guardian.phone}` : ""}
              </p>
            ))}
            {(profile?.providerContacts ?? []).map((contact) => (
              <p key={`p-${contact.id}`}>
                <strong>{contact.name}</strong>
                {contact.role ? ` · ${contact.role}` : ""}
                {contact.phone ? ` · ${contact.phone}` : ""}
              </p>
            ))}
          </div>
      </CollapsiblePanel>
      </Collapsible>
    </section>
  );
}

/**
 * T746: the check at the top of every dose form. Person, allergies, dose,
 * route, time and directions come first; everything staff fill in or press
 * comes after. Opening a form lands here, not wherever the list was scrolled.
 */
function VerifyPanel({
  person,
  med,
  time,
}: {
  person: WorkspaceIndividual;
  med: MedInventoryView;
  time?: string;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: "start" });
  }, []);
  return (
    <div className="med-verify" ref={panel}>
      <div className="med-verify-person">
        <PersonAvatar person={person} size={44} />
        <span>
          <strong>{person.name}</strong>
          <small>{person.site}</small>
        </span>
      </div>
      <AllergyLine profile={person.profile} />
      <h3 className="msh-form-title" ref={title} tabIndex={-1}>
        {med.medicationName}
      </h3>
      <MedAllergyFlag med={med} />
      <MedFacts med={med} time={time} />
    </div>
  );
}

/**
 * T758: the open pass's heading. Opened from far down the list, or returned to
 * from a dose form, the page keeps its scroll; the heading comes into view if
 * the header or the navigation would cut it, and nothing moves otherwise.
 */
function PassTitle({ doseTime }: { doseTime: string }) {
  const title = useRef<HTMLHeadingElement>(null);
  // Braces: current browsers return a promise here, which is not a cleanup.
  useLayoutEffect(() => {
    title.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <h3 className="msh-pass-title" ref={title}>
      {formatDoseTime(doseTime)} pass
    </h3>
  );
}

function AdministerForm({
  api,
  session,
  person,
  med,
  doseTime,
  doseDate,
  onDone,
  onCancel,
  onConflict,
  onPartial,
}: {
  api: ComplyraApi;
  session: SessionUser;
  person: WorkspaceIndividual;
  med: MedInventoryView;
  doseTime: string;
  doseDate: string;
  /** Called with the saved choice once the record lands. */
  onDone: (choice: RecordChoice) => void;
  onCancel: () => void;
  /** Wave 7M: the dose was marked by someone else after this screen
   * loaded — the API refused with "Already given by …"; the parent
   * closes the form, reloads the pass, and shows that message. */
  onConflict: (message: string) => void;
  /** T545: the dose mark saved but the exception note did not; the parent
   * closes the form, reloads (the dose shows recorded) and shows why. */
  onPartial: (message: string) => void;
}) {
  const [recordType, setRecordType] = useState<RecordChoice>(mustNotGive(med) ? "held" : "given");
  const [confirmTime, setConfirmTime] = useState(false);
  const [pills, setPills] = useState(1);
  const [reason, setReason] = useState("");
  const [lateReason, setLateReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [, setTick] = useState(0);

  // Keep the "administered at" reading fresh while the form is open.
  useEffect(() => {
    const timer = window.setInterval(() => setTick((value) => value + 1), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  // Refused / Held / Wasted ask for pills + reason (they log an exception);
  // every choice but Wasted also marks the dose slot.
  const isException = EXCEPTION_CHOICES.includes(recordType as DoseExceptionKind);
  const marksDose = MARK_CHOICES.includes(recordType as MedDoseMarkStatus);
  const nowLabel = `${formatDoseTime(centralNowHhmm())} Central · ${marDayHeading(centralTodayIso(), centralTodayIso())}`;
  // A mark recorded after the dose window ends is stamped Late and must
  // carry a brief reason; the API is the final judge on the window, this
  // prompt (past day, or an hour past today's dose time) mirrors it.
  const todayCentral = centralTodayIso();
  const needsLateReason =
    marksDose &&
    (doseDate < todayCentral ||
      (doseDate === todayCentral &&
        hhmmToMinutes(centralNowHhmm()) > hhmmToMinutes(doseTime) + 60));
  const canSubmit =
    confirmTime &&
    !busy &&
    (!isException || (reason.trim().length > 0 && pills >= 1)) &&
    (!needsLateReason || lateReason.trim().length > 0);

  const submit = async () => {
    if (recordType === "given" && !(await confirmGiven(med))) return;
    setBusy(true);
    setError("");
    let marked = false;
    try {
      if (marksDose) {
        // The MAR API stamps the administration time itself (server time,
        // judged in Central) and enforces the agency's med-pass windows, so
        // the time staff confirm here is the current Central time — the form
        // confirms it rather than letting it be back-dated. The mark goes
        // first: it is the dose record, and it carries the window, late and
        // "Already marked" checks.
        await api.markMedDose({
          medicationId: med.medicationId,
          doseDate,
          doseTime,
          status: recordType as MedDoseMarkStatus,
          lateReason:
            needsLateReason && lateReason.trim()
              ? lateReason.trim()
              : undefined,
          allergyConfirmed: mustNotGive(med),
        });
        marked = true;
      }
      if (isException) {
        await api.addMedDoseException({
          medicationId: med.medicationId,
          kind: recordType as DoseExceptionKind,
          pillsAffected: pills,
          reason: reason.trim(),
          occurredOn: doseDate,
        });
      }
      onDone(recordType);
    } catch (err) {
      const message = (err as Error).message;
      if (marked) {
        // The dose is on the MAR; only the reason/pill note failed. Close
        // the form so the pass shows the recorded dose (never a fresh,
        // unrecorded-looking form) and say exactly what is missing.
        onPartial(
          `${RECORD_LABEL[recordType]} is recorded on the MAR, but the reason and pill count did not save (${message}). Add them from the chart's medication board.`,
        );
        return;
      }
      if (message.startsWith("Already ") || isAllergyConflictError(err)) {
        onConflict(message);
        return;
      }
      setError(message);
      setBusy(false);
    }
  };

  return (
    <form
      className="msh-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit) void submit();
      }}
    >
      <VerifyPanel
        person={person}
        med={med}
        time={`${formatDoseTime(doseTime)} Central · ${marDayHeading(doseDate, centralTodayIso())}`}
      />

      <dl className="msh-dl">
        <div>
          <dt>Administered at</dt>
          <dd>{nowLabel}</dd>
        </div>
        <div>
          <dt>Administered by</dt>
          <dd>{session.fullName}</dd>
        </div>
      </dl>

      <label className="msh-field">
        <span>Record type</span>
        <AppSelect
          value={recordType}
          onChange={(next) => setRecordType(next as RecordChoice)}
          options={RECORD_GROUPS.map((group) => ({
            label: group.legend,
            options: group.choices.map((choice) => ({
              value: choice.value,
              label: choice.label,
            })),
          }))}
        />
      </label>

      {isException && (
        <>
          <label className="msh-field">
            <span>Pills affected</span>
            <input
              type="number"
              min={1}
              step={1}
              value={pills}
              onChange={(event) => setPills(Number(event.target.value))}
            />
          </label>
          <label className="msh-field">
            <span>Reason (required)</span>
            <textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={3}
              placeholder="What happened with this dose?"
            />
          </label>
        </>
      )}

      {needsLateReason && (
        <label className="msh-field">
          <span>Late entry — reason (required)</span>
          <textarea
            value={lateReason}
            onChange={(event) => setLateReason(event.target.value)}
            rows={2}
            placeholder="Why is this dose being recorded late?"
          />
        </label>
      )}

      <label className="msh-confirm">
        <input
          type="checkbox"
          checked={confirmTime}
          onChange={(event) => setConfirmTime(event.target.checked)}
        />
        <span>
          I confirm the administered time above is correct (Central time).
        </span>
      </label>

      {error && (
        <p className="msh-alert" role="alert">
          {error}
        </p>
      )}
      <div className="msh-form-actions clear-of-nav">
        <button type="button" className="msh-button secondary" onClick={onCancel}>
          Back
        </button>
        <button type="submit" className="msh-button primary" disabled={!canSubmit}>
          {busy ? "Saving…" : "Save record"}
        </button>
      </div>
    </form>
  );
}

/**
 * The per-medication supply countdown line. Roles that may record counts
 * (canRecordDelivery) get it as a button — tapping it opens the refill
 * count form; everyone else sees the same text read-only, with no
 * disabled fake button.
 */
function CountdownLine({
  countdown,
  canReset,
  onReset,
}: {
  countdown: MedCountdown;
  canReset: boolean;
  onReset: () => void;
}) {
  if (canReset) {
    return (
      <button
        type="button"
        className="msh-count-button"
        onClick={onReset}
        aria-label={`${countdown.label}. Record a refill count`}
      >
        <span className="msh-count-main">{countdown.label}</span>
        <span className="msh-count-sub">
          {countdown.countedLabel ? `${countdown.countedLabel} · ` : ""}
          Tap to record a refill count
        </span>
      </button>
    );
  }
  return (
    <p className="msh-count-text">
      <span className="msh-count-main">{countdown.label}</span>
      {countdown.countedLabel && (
        <span className="msh-count-sub">{countdown.countedLabel}</span>
      )}
    </p>
  );
}

/**
 * The countdown area's state when the dose records behind the
 * countdowns could not be loaded: no pills-left figure is shown (any
 * number would overstate supply), and Retry re-runs the load.
 */
function CountUnavailable({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="msh-count-unavailable" role="alert">
      <span className="msh-count-main">
        Count unavailable — dose records couldn&rsquo;t load
      </span>
      <button type="button" className="msh-chip-button" onClick={onRetry}>
        Retry
      </button>
    </div>
  );
}

function RefillCountForm({
  api,
  med,
  individualName,
  countdown,
  expected,
  onDone,
  onCancel,
}: {
  api: ComplyraApi;
  med: MedInventoryView;
  individualName: string;
  countdown: MedCountdown;
  /** The figure a new count is checked against; kept while a count is unknown. */
  expected: number | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [pillsText, setPillsText] = useState("");
  const [varianceReason, setVarianceReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pills = Number(pillsText);
  // A count that disagrees with the countdown's expected on-hand figure
  // must carry an explanation — the API refuses it otherwise.
  const differs =
    expected !== null &&
    pillsText.trim() !== "" &&
    Number.isInteger(pills) &&
    pills !== expected;
  const valid =
    pillsText.trim() !== "" &&
    Number.isInteger(pills) &&
    pills >= 0 &&
    !busy &&
    (!differs || varianceReason.trim().length > 0);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      // A refill reset IS a delivery/count record: today's counted pills
      // become the new countdown baseline, audited with the recorder.
      await api.recordMedDelivery({
        medicationId: med.medicationId,
        remainingPills: pills,
        pillsPerDay: med.kind === "prn" ? 0 : med.dosesPerDay,
        countedOn: centralTodayIso(),
        varianceReason: differs ? varianceReason.trim() : undefined,
      });
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const markUnknown = async (reason: string) => {
    setBusy(true);
    setError("");
    try {
      await api.markMedCountUnknown({ medicationId: med.medicationId, reason });
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <>
    <form
      className="msh-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) void submit();
      }}
    >
      <h3 className="msh-form-title">
        {med.medicationName} {med.strength}
      </h3>
      <p className="msh-form-sub">Refill count · supply restarts from today</p>

      <dl className="msh-dl">
        <div>
          <dt>Countdown now</dt>
          <dd>{countdown.label}</dd>
        </div>
        <div>
          <dt>Last count</dt>
          <dd>{countdown.countedLabel ?? "No count recorded yet"}</dd>
        </div>
      </dl>
      {med.countUnknown && (
        <p className="msh-section-note" role="note">
          {countUnknownNote(med.countUnknown)}
        </p>
      )}

      <label className="msh-field">
        <span>Pills now on hand</span>
        <input
          type="number"
          min={0}
          step={1}
          inputMode="numeric"
          value={pillsText}
          onChange={(event) => setPillsText(event.target.value)}
          placeholder="Count the bottle"
          autoFocus
        />
      </label>
      {expected !== null && (
        <p className="msh-section-note">
          {countdown.hasBaseline ? "Expected" : "Last known"} on hand: {formatPillCount(expected)} pills
        </p>
      )}
      {differs && (
        <label className="msh-field">
          <span>Count variance — why the count differs (required)</span>
          <textarea
            value={varianceReason}
            onChange={(event) => setVarianceReason(event.target.value)}
            rows={2}
            placeholder="What explains the difference?"
          />
        </label>
      )}
      <p className="msh-section-note">
        Saving records this count with your name and today's date (Central)
        and restarts the countdown from it.
      </p>

      {med.deliveries.length > 0 && (
        <div className="msh-form-history">
          <h4>Recent counts</h4>
          {med.deliveries.slice(0, 3).map((delivery) => (
            <p key={delivery.id}>
              {deliveryHistoryLabel(delivery, {
                medicationName: med.medicationName,
                individualName,
              })}
            </p>
          ))}
        </div>
      )}

      {error && (
        <p className="msh-alert" role="alert">
          {error}
        </p>
      )}
      <div className="msh-form-actions clear-of-nav">
        <button type="button" className="msh-button secondary" onClick={onCancel}>
          Back
        </button>
        <button type="submit" className="msh-button primary" disabled={!valid}>
          {busy ? "Saving…" : "Save count"}
        </button>
      </div>
    </form>
    {!med.countUnknown && (
      <CountUnknownForm phone onMark={markUnknown} />
    )}
    </>
  );
}

/**
 * The PRN dose form: a dose is an audit record, not a tap — it requires
 * the reason it was given and stamps the giver + actual Central time.
 */
function PrnDoseForm({
  api,
  person,
  med,
  onDone,
  onCancel,
}: {
  api: ComplyraApi;
  person: WorkspaceIndividual;
  med: MedInventoryView;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState("");
  const [followUp, setFollowUp] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const valid = reason.trim().length > 0 && !busy;

  const submit = async () => {
    if (!(await confirmGiven(med))) return;
    setBusy(true);
    setError("");
    try {
      await api.logPrnDose(med.medicationId, {
        pills: 1,
        reason: reason.trim(),
        followUp: followUp.trim() ? followUp.trim() : undefined,
        allergyConfirmed: mustNotGive(med),
      });
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <form
      className="msh-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) void submit();
      }}
    >
      <VerifyPanel person={person} med={med} />
      <p className="msh-section-note">PRN dose · recorded with your name and the time now (Central)</p>
      <label className="msh-field">
        <span>Why it was given (required)</span>
        <textarea
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          rows={3}
          placeholder="What was happening that called for this dose?"
        />
      </label>
      <label className="msh-field">
        <span>Follow-up note (optional)</span>
        <textarea
          value={followUp}
          onChange={(event) => setFollowUp(event.target.value)}
          rows={2}
          placeholder="Anything to check or watch for after?"
        />
      </label>
      {error && (
        <p className="msh-alert" role="alert">
          {error}
        </p>
      )}
      <div className="msh-form-actions clear-of-nav">
        <button type="button" className="msh-button secondary" onClick={onCancel}>
          Back
        </button>
        <button type="submit" className="msh-button primary" disabled={!valid}>
          {busy ? "Saving…" : "Log dose"}
        </button>
      </div>
    </form>
  );
}

export default function MobileMar({
  api,
  session,
  people,
  logoDataUrl,
  onOpenChart,
}: {
  api: ComplyraApi;
  session: SessionUser;
  people: WorkspaceIndividual[];
  /** Agency logo for the printed month. */
  logoDataUrl?: string | null;
  onOpenChart: (person: ChartPerson, sectionId?: string) => void;
}) {
  const todayIso = centralTodayIso();
  const [personId, setPersonId] = useState<string | null>(null);
  const [dateIso, setDateIso] = useState(todayIso);
  const [tab, setTab] = useState<MarTab>("scheduled");
  const [passTime, setPassTime] = useState<string | null>(null);
  const [administer, setAdminister] = useState<MarPassMed | null>(null);
  // The medication whose dose was just saved: once the reloaded pass shows
  // its mark, the row gets one soft confirm ring, then the mark clears.
  // The ring waits for the reload so it never lands on a "not yet given" row.
  const [justRecorded, setJustRecorded] = useState<string | null>(null);
  const [refillMed, setRefillMed] = useState<MedInventoryView | null>(null);
  const [prnMed, setPrnMed] = useState<MedInventoryView | null>(null);
  const [prnLogs, setPrnLogs] = useState<PrnDoseLog[]>([]);
  const [inventory, setInventory] = useState<MedInventoryView[]>([]);
  const [marks, setMarks] = useState<MedDoseMark[]>([]);
  const [marksRange, setMarksRange] = useState<MedDoseMark[]>([]);
  // True when the dose-range read behind the countdowns failed: the
  // countdowns must not render figures computed without the dose
  // records (they would overstate supply), so they show an explicit
  // unavailable state with a retry instead.
  const [countsUnavailable, setCountsUnavailable] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  // T545: the outcome of the last dose save. Kept apart from `error`
  // because reload() clears `error`, which used to wipe this message the
  // moment the pass reloaded. Cleared when staff move to another pass,
  // day, person or form.
  const [notice, setNotice] = useState<{ tone: "ok" | "alert"; text: string } | null>(null);
  // D65 (founder, 2026-12-17): the phone MAR shows no medication-
  // consent banner and never loads the consent register; consent
  // state never blocks a dose. Gaps stay on chart/compliance surfaces.

  // A save notice belongs to the pass it was saved on.
  useEffect(() => {
    setNotice(null);
  }, [personId, dateIso, tab, passTime]);

  const person = people.find((row) => row.id === personId) ?? null;
  // T758: a person's page starts at its top, not where the list was scrolled.
  useLayoutEffect(startAtTop, [personId]);
  // The agency's med-pass window places each pass on the timeline.
  const rules = useOperatingRules(session);
  const nowMinutes = hhmmToMinutes(centralNowHhmm());
  // Clearance gate: an uncleared DSP keeps the MAR view but cannot open
  // the dose/exception forms or the PRN log (the APIs refuse them too).
  // The lock reason names what still gates (D55: never training hours).
  const medLock = useMedAdminLockState(api, session);
  const medLocked = medLock.locked;
  const canMark = canLogDoseException(session.roleKey) && !medLocked;
  const canPrn = canLogPrnDose(session.roleKey) && !medLocked;
  const canReset = canRecordDelivery(session.roleKey);

  const { workspace } = useData();
  const dosesElsewhere = useDosesSavedElsewhere();
  const loadSeq = useRef(0);
  /** `quiet`: read again in place, with the list and any open form left up. */
  const reload = useCallback(async (quiet = false) => {
    if (!personId) return;
    // A slower, older read never replaces a newer one.
    const seq = ++loadSeq.current;
    const current = () => seq === loadSeq.current;
    if (!quiet) {
      setLoading(true);
      setError("");
    }
    try {
      const [nextInventory, nextMarks] = await Promise.all([
        api.getMedInventory(personId),
        api.getMedDoseMarks(personId, dateIso),
      ]);
      if (!current()) return;
      setInventory(nextInventory);
      setMarks(nextMarks);
      // The countdown burns down from each med's count baseline, so it
      // needs Given marks from the earliest baseline through Central
      // today — one range read, not a call per day.
      const baselines = nextInventory
        .map((view) => (view.lastCountedOn ?? view.deliveredOn ?? todayIso).slice(0, 10))
        .sort();
      const earliest = baselines[0] ?? todayIso;
      try {
        const range = await api.getMedDoseMarksInRange(personId, earliest, todayIso);
        if (!current()) return;
        setMarksRange(range);
        setCountsUnavailable(false);
      } catch {
        // Never substitute an empty range and render a countdown as if
        // no doses had been given — that overstates supply. The
        // countdown area shows its unavailable state until a retry
        // loads the real dose records.
        if (current()) setCountsUnavailable(true);
      }
      // Per-dose PRN audit records (reason, giver, actual time) for the
      // history under each PRN med; a failed read just hides the history.
      try {
        const logs = await api.listPrnDoses(personId);
        if (current()) setPrnLogs(logs);
      } catch {
        if (current()) setPrnLogs([]);
      }
    } catch (err) {
      if (current()) setError((err as Error).message);
    } finally {
      if (current()) setLoading(false);
    }
  }, [api, personId, dateIso, todayIso]);

  // A workspace reload (an allergy or a medication saved) or a dose saved in
  // another tab is read again in place.
  const loadedFor = useRef<typeof reload | null>(null);
  useEffect(() => {
    const quiet = loadedFor.current === reload;
    loadedFor.current = reload;
    void reload(quiet);
  }, [reload, workspace, dosesElsewhere]);
  /** The medication as last read, so a form opened earlier shows a new warning. */
  const asRead = (med: MedInventoryView) =>
    inventory.find((view) => view.medicationId === med.medicationId) ?? med;

  // Countdowns are always "as of Central today", whatever day the MAR is
  // browsing — supply is a now-fact, not a per-day one.
  const countdowns = useMemo(() => {
    const map = new Map<string, MedCountdown>();
    for (const view of inventory) {
      map.set(view.medicationId, supplyCountdown(view, marksRange, todayIso));
    }
    return map;
  }, [inventory, marksRange, todayIso]);

  const passes = useMemo(
    () => groupPasses(inventory, marks, dateIso),
    [inventory, marks, dateIso],
  );
  const activePass = passes.find((pass) => pass.doseTime === passTime) ?? null;
  const ringReady =
    justRecorded != null &&
    (activePass?.meds.some(
      (med) => med.inventory.medicationId === justRecorded && Boolean(med.mark),
    ) ??
      false);
  useEffect(() => {
    if (!ringReady) return;
    const timer = window.setTimeout(() => setJustRecorded(null), 1200);
    return () => window.clearTimeout(timer);
  }, [ringReady]);
  const prnMeds = inventory.filter((item) => item.kind === "prn");
  const medName = useCallback(
    (medicationId: string) =>
      inventory.find((item) => item.medicationId === medicationId)
        ?.medicationName ?? "Medication",
    [inventory],
  );
  const otherMarks = marks.filter((mark) => mark.status !== "given");
  // T545: a Refused/Held save writes a mark and an exception; show the
  // pair once (the mark row carries the reason and pills), and list only
  // exceptions with no mark (Wasted, older records) on their own.
  const { byMarkId: markException, unpaired: unpairedExceptions } = pairMarksWithExceptions(
    marks,
    inventory.flatMap((item) =>
      item.doseExceptions.filter((exception) => exception.occurredOn === dateIso),
    ),
  );
  const unpairedIds = new Set(unpairedExceptions.map((exception) => exception.id));
  const otherExceptions = inventory.flatMap((item) =>
    item.doseExceptions
      .filter((exception) => unpairedIds.has(exception.id))
      .map((exception) => ({ item, exception })),
  );

  if (!person) {
    return (
      <div>
        <p className="msh-section-note">
          Pick the person whose medications you are passing. Times are Central.
        </p>
        <MobilePeopleList
          people={people}
          onPick={(row) => {
            setPersonId(row.id);
            setPassTime(null);
            setAdminister(null);
            setRefillMed(null);
          }}
        />
      </div>
    );
  }

  // T746: a dose form carries the person, allergies and day itself. The band,
  // view switch and week strip step aside so the check and the form's own
  // buttons share the screen; Back brings them back.
  const doseFormOpen = Boolean((administer && activePass) || prnMed);

  return (
    <div className="msh-mar">
      {!doseFormOpen && (
        <>
          <button
            type="button"
            className="msh-text-button"
            onClick={() => {
              setPersonId(null);
              setPassTime(null);
              setAdminister(null);
              setRefillMed(null);
            }}
          >
            ‹ All Individuals
          </button>
          <PersonHeader person={person} onOpenChart={onOpenChart} />
          <SegmentedControl
            className="msh-mar-segments"
            aria-label="Medication views"
            value={tab}
            onValueChange={(next) => {
              if (!next) return;
              setTab(next as MarTab);
              setAdminister(null);
              setRefillMed(null);
            }}
          >
            <SegmentedControlIndicator className="msh-mar-segment-indicator" />
            {(
              [
                ["scheduled", "Scheduled"],
                ["prn", "PRN"],
                ["other", "Other"],
                ["month", "Month"],
              ] as [MarTab, string][]
            ).map(([value, label]) => (
              <SegmentedControlItem key={value} value={value} className="msh-mar-segment">
                {label}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </>
      )}

      {tab !== "month" && !doseFormOpen && (
        <div className="msh-week">
          <div className="msh-week-strip" role="group" aria-label="Choose a day">
            <button
              type="button"
              className="msh-week-step"
              aria-label="Previous week"
              onClick={() => {
                setDateIso((value) => shiftIsoDate(value, -7));
                setPassTime(null);
                setAdminister(null);
                setRefillMed(null);
              }}
            >
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            {weekOf(dateIso).map((day) => {
              const selected = day === dateIso;
              return (
                <button
                  key={day}
                  type="button"
                  className={`msh-week-day${selected ? " is-selected" : ""}${
                    day === todayIso ? " is-today" : ""
                  }`}
                  aria-pressed={selected}
                  aria-label={marDayHeading(day, todayIso)}
                  onClick={() => {
                    setDateIso(day);
                    setPassTime(null);
                    setAdminister(null);
                    setRefillMed(null);
                  }}
                >
                  <span>{formatIsoDay(day).slice(0, 2)}</span>
                  <strong>{Number(day.slice(8))}</strong>
                </button>
              );
            })}
            <button
              type="button"
              className="msh-week-step"
              aria-label="Next week"
              onClick={() => {
                setDateIso((value) => shiftIsoDate(value, 7));
                setPassTime(null);
                setAdminister(null);
                setRefillMed(null);
              }}
            >
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
          <div className="msh-week-caption">
            <strong>{marDayHeading(dateIso, todayIso)}</strong>
            <span>Times are Central</span>
            {dateIso !== todayIso && (
              <button
                type="button"
                className="msh-week-today"
                onClick={() => {
                  setDateIso(todayIso);
                  setPassTime(null);
                  setAdminister(null);
                  setRefillMed(null);
                }}
              >
                Back to today
              </button>
            )}
          </div>
        </div>
      )}

      {error && (
        <p className="msh-alert" role="alert">
          {error}
        </p>
      )}
      {notice && !administer && (
        <p
          className={notice.tone === "ok" ? "msh-notice" : "msh-alert"}
          role={notice.tone === "ok" ? "status" : "alert"}
        >
          {notice.text}
        </p>
      )}
      {loading && <p className="msh-empty">Loading medications…</p>}

      {!administer && !refillMed && !activePass && tab === "scheduled" && !loading && (
        <>
          {passes.length === 0 ? (
            <p className="msh-empty">No scheduled medications this day.</p>
          ) : (
            <ol className="msh-timeline" aria-label="Med passes">
              {passes.map((pass) => {
                const state = passState(pass, {
                  dateIso,
                  todayIso,
                  nowMinutes,
                  windowBeforeMinutes: rules.medWindowBeforeMinutes,
                  windowAfterMinutes: rules.medWindowAfterMinutes,
                });
                return (
                  <li key={pass.doseTime} className={`msh-tl-item is-${state}`}>
                    <button
                      type="button"
                      className="msh-tl-button"
                      onClick={() => setPassTime(pass.doseTime)}
                    >
                      <span className="msh-tl-node" aria-hidden="true" />
                      <span className="msh-tl-body">
                        <span className="msh-tl-head">
                          <span className="msh-tl-time">
                            <small>Scheduled time</small> {formatDoseTime(pass.doseTime)}
                          </span>
                          <span className="msh-tl-state">{PASS_STATE_LABEL[state]}</span>
                        </span>
                        <span className="msh-tl-meds">
                          {pass.meds.map((med) => (
                            <span
                              key={med.inventory.medicationId}
                              className={med.mark ? "msh-tl-med is-recorded" : "msh-tl-med"}
                            >
                              <strong>{med.inventory.medicationName}</strong>{" "}
                              <MedAllergyTag med={med.inventory} />
                              <MedFactLines med={med.inventory} />
                            </span>
                          ))}
                        </span>
                        <small className="msh-tl-summary">{passSummaryText(pass)}</small>
                      </span>
                      <ChevronRight className="msh-tl-chevron" size={18} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </>
      )}

      {!administer && !refillMed && activePass && tab === "scheduled" && (
        <div>
          <button
            type="button"
            className="msh-text-button"
            onClick={() => setPassTime(null)}
          >
            ‹ All passes
          </button>
          <PassTitle doseTime={activePass.doseTime} />
          <p className="msh-pass-summary">{passSummaryText(activePass)}</p>
          <div className="msh-list">
            {activePass.meds.map((med) => {
              const tappable = !med.mark && canMark;
              const ringing =
                ringReady && justRecorded === med.inventory.medicationId;
              const countdown = countdowns.get(med.inventory.medicationId);
              return (
                <div
                  key={`${med.inventory.medicationId}-${activePass.doseTime}`}
                  className={
                    ringing
                      ? "msh-row msh-med-row cr-confirmed"
                      : "msh-row msh-med-row"
                  }
                >
                  <button
                    type="button"
                    className="msh-med-main"
                    disabled={!tappable}
                    onClick={() => {
                      if (!tappable) return;
                      setNotice(null);
                      setAdminister(med);
                    }}
                  >
                    <span className="msh-med-thumb" aria-hidden="true">
                      <Pill size={22} />
                    </span>
                    <span className="msh-row-main">
                      <strong>{med.inventory.medicationName}</strong>
                      <MedAllergyTag med={med.inventory} />
                      <MedFactLines
                        med={med.inventory}
                        time={`${formatDoseTime(activePass.doseTime)} Central`}
                      />
                      <small>{frequencyText(med.inventory.doseTimes)}</small>
                      <small className="msh-status-text">
                        {doseStatusText(med.mark)}
                      </small>
                    </span>
                    {tappable && (
                      <span className="msh-chevron" aria-hidden="true">
                        ›
                      </span>
                    )}
                  </button>
                  {countsUnavailable ? (
                    <CountUnavailable onRetry={() => void reload()} />
                  ) : (
                    countdown && (
                      <CountdownLine
                        countdown={countdown}
                        canReset={canReset}
                        onReset={() => setRefillMed(med.inventory)}
                      />
                    )
                  )}
                  {/* D61: the medication's script (share sheet in the app). */}
                  <MedicationScriptLink
                    compact
                    fileId={med.inventory.prescriptionFileId}
                    medicationName={med.inventory.medicationName}
                  />
                </div>
              );
            })}
          </div>
          {medLocked ? (
            <p className="msh-section-note">
              {medLock.message ?? `${MED_ADMIN_CLEARANCE_MESSAGE}.`}
            </p>
          ) : (
            !canMark && (
              <p className="msh-section-note">
                Your role can view this pass but cannot record doses.
              </p>
            )
          )}
        </div>
      )}

      {administer && activePass && (
        <AdministerForm
          api={api}
          session={session}
          person={person}
          med={asRead(administer.inventory)}
          doseTime={activePass.doseTime}
          doseDate={dateIso}
          onCancel={() => setAdminister(null)}
          onDone={(choice) => {
            setJustRecorded(administer.inventory.medicationId);
            setNotice({
              tone: "ok",
              text: savedDoseText(choice, administer.inventory, activePass.doseTime),
            });
            setAdminister(null);
            void reload();
          }}
          onConflict={(message) => {
            setNotice({ tone: "alert", text: message });
            setAdminister(null);
            void reload();
          }}
          onPartial={(message) => {
            setJustRecorded(administer.inventory.medicationId);
            setNotice({ tone: "alert", text: message });
            setAdminister(null);
            void reload();
          }}
        />
      )}

      {refillMed && (
        <RefillCountForm
          api={api}
          med={asRead(refillMed)}
          individualName={person.name}
          countdown={
            countdowns.get(refillMed.medicationId) ??
            supplyCountdown(refillMed, marksRange, todayIso)
          }
          expected={expectedCountNow(refillMed, marksRange, todayIso)}
          onCancel={() => setRefillMed(null)}
          onDone={() => {
            setRefillMed(null);
            void reload();
          }}
        />
      )}

      {prnMed && (
        <PrnDoseForm
          api={api}
          person={person}
          med={asRead(prnMed)}
          onCancel={() => setPrnMed(null)}
          onDone={() => {
            setPrnMed(null);
            void reload();
          }}
        />
      )}

      {!administer && !refillMed && !prnMed && tab === "prn" && (
        <div className="msh-list">
          {medLocked && (
            <p className="msh-section-note">
              {medLock.message ?? `${MED_ADMIN_CLEARANCE_MESSAGE}.`}
            </p>
          )}
          {prnMeds.length === 0 && (
            <p className="msh-empty">No PRN medications for {person.name}.</p>
          )}
          {prnMeds.map((item) => (
            <div key={item.medicationId} className="msh-row static msh-med-row">
              <div className="msh-med-line">
                <span className="msh-med-thumb" aria-hidden="true">
                  <Pill size={22} />
                </span>
                <span className="msh-row-main">
                  <strong>{item.medicationName}</strong>
                  <MedAllergyTag med={item} />
                  <MedFactLines med={item} />
                  <small>As needed (PRN)</small>
                  <small>
                    {item.prnDosesSinceDelivery} dose
                    {item.prnDosesSinceDelivery === 1 ? "" : "s"} logged since
                    the last delivery count
                  </small>
                </span>
              {canPrn && (
                <button
                  type="button"
                  className="msh-chip-button"
                  onClick={() => setPrnMed(item)}
                >
                  Log dose
                </button>
              )}
              </div>
              <MedicationScriptLink
                compact
                fileId={item.prescriptionFileId}
                medicationName={item.medicationName}
              />
              {countsUnavailable ? (
                <CountUnavailable onRetry={() => void reload()} />
              ) : (
                countdowns.get(item.medicationId) && (
                  <CountdownLine
                    countdown={countdowns.get(item.medicationId)!}
                    canReset={canReset}
                    onReset={() => setRefillMed(item)}
                  />
                )
              )}
              {prnLogs.filter((log) => log.medicationId === item.medicationId)
                .length > 0 && (
                <div className="msh-form-history">
                  <h4>Dose history</h4>
                  {prnLogs
                    .filter((log) => log.medicationId === item.medicationId)
                    .slice(0, 5)
                    .map((log) => (
                      <div key={log.id}>
                      <p>
                        {log.givenOn} · {formatCentralTime(log.givenAt)} —{" "}
                        {formatPillCount(log.pills)} pill
                        {log.pills === 1 ? "" : "s"} ·{" "}
                        {log.reason || "No reason recorded"} · by{" "}
                        {log.givenByName || "staff"}
                      </p>
                      <PrnDoseResult
                        log={log}
                        medicationName={item.medicationName}
                        canRecord={canPrn}
                        onSaved={reload}
                      />
                      </div>
                    ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {!administer && !refillMed && !prnMed && tab === "month" && (
        <MarMonthGrid
          variant="phone"
          individualId={person.id}
          individualName={person.name}
          siteName={person.site}
          logoDataUrl={logoDataUrl}
          initialMonth={dateIso.slice(0, 7)}
        />
      )}

      {!administer && !refillMed && tab === "other" && (
        <div className="msh-list">
          {otherMarks.length === 0 && otherExceptions.length === 0 && (
            <p className="msh-empty">
              No missed doses or exceptions recorded this day.
            </p>
          )}
          {otherMarks.map((mark) => {
            const paired = markException.get(mark.id);
            return (
              <div key={mark.id} className="msh-row static">
                <span className="msh-row-main">
                  <strong>
                    {medName(mark.medicationId)} · {formatDoseTime(mark.doseTime)}
                  </strong>
                  <small>{doseStatusText(mark)}</small>
                  {paired && (
                    <small>
                      {paired.pillsAffected} pill
                      {paired.pillsAffected === 1 ? "" : "s"} · {paired.reason}
                    </small>
                  )}
                </span>
              </div>
            );
          })}
          {otherExceptions.map(({ item, exception }) => (
            <div key={exception.id} className="msh-row static">
              <span className="msh-row-main">
                <strong>
                  {item.medicationName} ·{" "}
                  {exception.kind === "refused"
                    ? "Refused"
                    : exception.kind === "held"
                      ? "Held"
                      : "Wasted"}
                </strong>
                <small>
                  {exception.pillsAffected} pill
                  {exception.pillsAffected === 1 ? "" : "s"} · {exception.reason}
                  {" · "}
                  {formatCentralTime(exception.createdAt)} Central
                </small>
              </span>
            </div>
          ))}
        </div>
      )}

      {!doseFormOpen && (
        <button
          type="button"
          className="msh-supply-row"
          onClick={() => onOpenChart({ individualId: person.id }, chartSectionId("medicationBoard"))}
        >
          <Pill size={18} aria-hidden="true" />
          <span>
            <strong>Med count &amp; supply</strong>
            <small>Counts, deliveries and reorders in the chart</small>
          </span>
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
