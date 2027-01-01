import { useCallback, useEffect, useMemo, useState } from "react";
import { useNewestRead } from "../../data/newestRead";
import { useOnSavedElsewhere, useSavesElsewhere } from "../../data/savedElsewhere";
import {
  CheckCircle2,
  ChevronRight,
  FileHeart,
  FileSignature,
  HeartPulse,
  ClipboardList,
  PackageSearch,
  Pill,
  Plus,
  Wallet,
} from "lucide-react";
import "./healthPhone.css";
import type { ComplyraApi } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import { canSeeMeds } from "../../data/chart";
import { canViewPersonalSpending } from "../../data/permissions";
import { canViewCare } from "../../data/careScreening";
import { canSeeConsents } from "../../data/consents";
import {
  computePersonalBalanceCents,
  formatCents,
} from "../../data/personalSpending";
import {
  canViewHealthTrack,
  validateHealthTrackDraft,
  type HealthTrackEntry,
  type HealthTrackKind,
} from "../../data/healthTrack";
import {
  HEALTH_DATE_LABELS,
  HEALTH_KIND_FIELDS,
  formatHealthTime,
  healthOptionLabel,
  shownHealthDetails,
} from "../healthTrack/kindFields";
import { centralTodayIso, formatIsoDay } from "./mar";
import { AppSelect } from "../../components/AppSelect";
import {
  healthHomeStatuses,
  healthKindLabel,
  healthTodaySummary,
  initialHealthDetails,
} from "./health";
import MobilePeopleList from "./MobilePeopleList";
import { HealthReviewList } from "../healthTrack/HealthReview";
import MobileSheet from "./MobileSheet";
import { PersonHeader } from "./MobileMar";
import { useRecordChartView } from "../useRecordChartView";
import type { WorkspaceIndividual } from "./types";
import type { ChartPerson } from "../../navigation/routes";

/**
 * Mobile Health home — Medications first (the door to the MAR), then the
 * day-to-day trackers (vitals, weight, intake, elimination, blood
 * glucose, skin, seizures, menses) as a
 * phone-first view over the SAME health-entry store the chart reads.
 * Rows state facts in words (logged today / last logged), never a
 * due-or-missed judgment: these are observational logs. Quick-log
 * sheets reuse the chart's field definitions (kindFields) and the
 * shared draft validation, and save through the same API methods, so
 * demo and hosted behave identically. Permissions mirror the chart:
 * health.record records; view-only roles (auditors) get no log actions.
 *
 * Medications live UNDER Health on mobile (founder directive,
 * 2026-10-31): this surface is their only mobile door. The Medications
 * section — an entry on the Health home and a row in each person's
 * view — renders only for roles passing canSeeMeds, and opens the one
 * MAR (passes, med orders, med counts); recording inside the MAR
 * follows the MAR's own med permissions. Never a second MAR here.
 */
/**
 * The Medications section entry — the one door from Health into the
 * MAR. Callers render it only for roles passing canSeeMeds: on the
 * Health home above the people picker, and in each person's view
 * alongside their tracker statuses.
 */
function MedicationsEntry({ onOpen, band = false }: { onOpen: () => void; band?: boolean }) {
  return (
    <button
      type="button"
      className={band ? "msh-row msh-meds-door" : "msh-row msh-door-row"}
      onClick={onOpen}
    >
      <span className="msh-door-icon" aria-hidden="true">
        <Pill size={20} />
      </span>
      <span className="msh-row-main">
        <strong>Medications</strong>
        <small>Pass meds and record doses in the MAR</small>
      </span>
      <ChevronRight className="msh-chevron" size={18} aria-hidden="true" />
    </button>
  );
}

/** One door row in the "More for <name>" sheet. */
function DoorRow({
  icon,
  title,
  detail,
  onOpen,
}: {
  icon: React.ReactNode;
  title: string;
  detail: string;
  onOpen: () => void;
}) {
  return (
    <button type="button" className="msh-row msh-door-row" onClick={onOpen}>
      <span className="msh-door-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="msh-row-main">
        <strong>{title}</strong>
        <small>{detail}</small>
      </span>
      <ChevronRight className="msh-chevron" size={18} aria-hidden="true" />
    </button>
  );
}

export default function MobileHealth({
  api,
  session,
  people,
  onOpenChart,
  onOpenMedications,
  onBack,
  backLabel,
  onEntrySaved,
  onOpenSpending,
  onOpenCarePlans,
  onOpenConsents,
  onOpenLifeEvents,
  onOpenSupplyForecast,
  onOpenControlledCounts,
}: {
  api: ComplyraApi;
  session: SessionUser;
  people: WorkspaceIndividual[];
  onOpenChart: (person: ChartPerson) => void;
  onOpenMedications: () => void;
  /**
   * Embedding door (the Quick log chooser): when set, the people picker
   * carries a back button to the host flow. The Health TILE mounts this
   * view without it — the shell's own subheader is the way back there.
   */
  onBack?: () => void;
  backLabel?: string;
  /** Embedding door: told after every successful save (drives the host's status refresh). */
  onEntrySaved?: () => void;
  /**
   * Opens the person's mobile Personal Spending view (the quick-entry
   * money screen). Optional so other hosts keep the health view alone;
   * shown only to roles that may view personal spending (#152).
   */
  onOpenSpending?: (person: WorkspaceIndividual) => void;
  /**
   * Chart-section doors (Phase 4): the person's Care Plans, Consents,
   * and Life Events mobile views. Optional like onOpenSpending — hosts
   * that only need the health trackers (the Quick log embedding) omit
   * them and the rows never render. Each row also follows its desktop
   * chart gate (canViewCare / canSeeConsents; life events ride the
   * chart read access this view already requires).
   */
  onOpenCarePlans?: (person: WorkspaceIndividual) => void;
  onOpenConsents?: (person: WorkspaceIndividual) => void;
  onOpenLifeEvents?: (person: WorkspaceIndividual) => void;
  /**
   * Supply forecast door (mobile remainders, 2026-12-21): medications live
   * under Health on the phone, so the pills-on-hand forecast opens from
   * here, right under the MAR door. The host passes it only when the
   * desktop page gate (pageVisible "Supply forecast") lets the person in.
   */
  onOpenSupplyForecast?: () => void;
  /** Same rule, for the shift-change count. */
  onOpenControlledCounts?: () => void;
}) {
  const todayIso = centralTodayIso();
  const [personId, setPersonId] = useState<string | null>(null);
  const [entries, setEntries] = useState<HealthTrackEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [logKind, setLogKind] = useState<HealthTrackKind | null>(null);
  // T493: every save says so in words, on the screen the sheet returns to.
  const [savedNotice, setSavedNotice] = useState("");
  const [spendingBalance, setSpendingBalance] = useState<number | null>(
    null,
  );

  const person = people.find((row) => row.id === personId) ?? null;
  const visible = canViewHealthTrack(session);
  useRecordChartView(api, person?.id ?? "", visible);
  const medsVisible = canSeeMeds(session.roleKey);
  const canRecord = session.permissions["health.record"] === true;
  const spendingVisible = canViewPersonalSpending(session.roleKey);

  const spentElsewhere = useSavesElsewhere("spending");
  // The person's current personal-funds balance, for the spending row
  // below. Best-effort: a failed load just shows the plain row.
  useEffect(() => {
    if (!personId || !spendingVisible || !onOpenSpending) {
      setSpendingBalance(null);
      return;
    }
    let cancelled = false;
    api
      .listPersonalSpendingEntries(personId)
      .then((rows) => {
        if (!cancelled) {
          setSpendingBalance(computePersonalBalanceCents(rows));
        }
      })
      .catch(() => {
        if (!cancelled) setSpendingBalance(null);
      });
    return () => {
      cancelled = true;
    };
  }, [api, personId, spendingVisible, onOpenSpending, spentElsewhere]);

  const reads = useNewestRead();
  const load = useCallback(async (quiet = false) => {
    if (!personId || !visible) return;
    const newest = reads.start();
    try {
      const rows = await api.listHealthTrackEntries({ individualId: personId });
      if (!newest()) return;
      setEntries(rows);
      setError("");
    } catch (err) {
      if (quiet || !newest()) return;
      setError(
        err instanceof Error ? err.message : "Could not load health records.",
      );
    }
    setLoaded(true);
  }, [api, personId, visible, reads]);

  useEffect(() => {
    void load();
    return reads.drop;
  }, [load, reads]);
  useOnSavedElsewhere((kind) => {
    if (kind === "health") void load(true);
  });

  const hasDoors =
    (spendingVisible && Boolean(onOpenSpending)) ||
    (Boolean(onOpenCarePlans) && canViewCare(session.roleKey)) ||
    (Boolean(onOpenConsents) && canSeeConsents(session.roleKey)) ||
    Boolean(onOpenLifeEvents);

  const statuses = useMemo(
    () => healthHomeStatuses(entries, todayIso),
    [entries, todayIso],
  );

  if (!visible) {
    return <p className="msh-empty">Health records are not part of your role.</p>;
  }

  if (!person) {
    return (
      <div>
        {onBack && (
          <button type="button" className="msh-text-button" onClick={onBack}>
            ‹ {backLabel ?? "Back"}
          </button>
        )}
        {medsVisible && <MedicationsEntry band onOpen={onOpenMedications} />}
        {medsVisible && onOpenControlledCounts && (
          <DoorRow
            icon={<ClipboardList size={20} />}
            title="Controlled counts"
            detail="Two people count at every shift change"
            onOpen={onOpenControlledCounts}
          />
        )}
        {medsVisible && onOpenSupplyForecast && (
          <DoorRow
            icon={<PackageSearch size={20} />}
            title="Supply forecast"
            detail="Pills on hand and what needs reordering"
            onOpen={onOpenSupplyForecast}
          />
        )}
        <HealthReviewList className="is-phone" api={api} session={session} people={people} />
        <h3 className="msh-health-heading">Individuals</h3>
        <p className="msh-section-note">
          Pick the Individual whose health you are logging or checking.
        </p>
        <MobilePeopleList
          people={people}
          onPick={(row) => {
            setPersonId(row.id);
            setLoaded(false);
          }}
        />
      </div>
    );
  }

  return (
    <div>
      <button
        type="button"
        className="msh-text-button"
        onClick={() => {
          setPersonId(null);
          setEntries([]);
          setLogKind(null);
          setSavedNotice("");
        }}
      >
        ‹ All Individuals
      </button>
      <PersonHeader person={person} onOpenChart={onOpenChart} />

      {/* Medications come first on a person's Health page, ahead of every
          log (founder direction, 2026-12-01). */}
      {medsVisible && <MedicationsEntry band onOpen={onOpenMedications} />}

      <HealthReviewList
        key={person.id}
        className="is-phone"
        api={api}
        session={session}
        individualId={person.id}
        people={people}
        onReviewed={() => void load(true)}
        refreshKey={entries}
      />

      <div className="msh-health-head">
        <h3 className="msh-health-heading">Today&rsquo;s health</h3>
        <span className="msh-health-date">{formatIsoDay(todayIso)}</span>
      </div>
      {error && (
        <p className="msh-alert" role="alert">
          {error}
        </p>
      )}
      <p className="msh-saved" role="status" aria-live="polite">
        {savedNotice && (
          <>
            <CheckCircle2 size={16} aria-hidden="true" /> {savedNotice}
          </>
        )}
      </p>
      {!loaded ? (
        <p className="msh-empty">Loading health records…</p>
      ) : (
        <>
          <p className="msh-health-summary">{healthTodaySummary(statuses)}</p>
          <ul className="msh-track-sheet" aria-label="Health trackers">
            {statuses.map((status) => {
              const main = (
                <>
                  <span className="msh-track-dot" aria-hidden="true" />
                  <span className="msh-row-main">
                    <strong>{status.label}</strong>
                    <small className="msh-track-when">{status.when}</small>
                    {status.detail && (
                      <small className="msh-track-detail">{status.detail}</small>
                    )}
                  </span>
                  {canRecord && (
                    <span className="msh-track-log" aria-hidden="true">
                      <Plus size={15} /> Log
                    </span>
                  )}
                </>
              );
              return (
                <li key={status.kind}>
                  {canRecord ? (
                    <button
                      type="button"
                      className={`msh-row msh-track-row is-${status.state}`}
                      aria-label={`Log ${status.label} for ${person.name}. ${status.text}`}
                      onClick={() => {
                        setSavedNotice("");
                        setLogKind(status.kind);
                      }}
                    >
                      {main}
                    </button>
                  ) : (
                    <div className={`msh-row static msh-track-row is-${status.state}`}>
                      {main}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {hasDoors && (
          <>
          <h3 className="msh-health-heading msh-health-more">More for {person.name}</h3>
          <div className="msh-door-sheet">
            {spendingVisible && onOpenSpending && (
              <DoorRow
                icon={<Wallet size={20} />}
                title="Personal spending"
                detail={
                  spendingBalance !== null
                    ? `Personal funds balance: ${formatCents(spendingBalance)}`
                    : `${person.name}'s own money — spends, deposits, and balance`
                }
                onOpen={() => onOpenSpending(person)}
              />
            )}
            {onOpenCarePlans && canViewCare(session.roleKey) && (
              <DoorRow
                icon={<FileHeart size={20} />}
                title="Care plans"
                detail="Care plans and health screenings"
                onOpen={() => onOpenCarePlans(person)}
              />
            )}
            {onOpenConsents && canSeeConsents(session.roleKey) && (
              <DoorRow
                icon={<FileSignature size={20} />}
                title="Consents"
                detail="Consent register and packets"
                onOpen={() => onOpenConsents(person)}
              />
            )}
            {onOpenLifeEvents && (
              <DoorRow
                icon={<HeartPulse size={20} />}
                title="Life events"
                detail="Significant moments in this person’s life"
                onOpen={() => onOpenLifeEvents(person)}
              />
            )}
          </div>
          </>
          )}
          {!canRecord && (
            <p className="msh-section-note">
              Read-only — your role can review health records but not record
              new ones.
            </p>
          )}
        </>
      )}

      {logKind && (
        <HealthLogSheet
          api={api}
          person={person}
          kind={logKind}
          todayIso={todayIso}
          onClose={() => setLogKind(null)}
          onSaved={(saved) => {
            setLogKind(null);
            const time = saved.details.timeOfDay?.trim();
            setSavedNotice(
              `Saved: ${healthKindLabel(saved.kind)} for ${person.name} — ${saved.title}, ${formatIsoDay(saved.occurredOn)}${
                time ? ` at ${formatHealthTime(time)}` : ""
              }.`,
            );
            void load();
            onEntrySaved?.();
          }}
        />
      )}
    </div>
  );
}

/**
 * Bottom-sheet quick log for one tracker kind. Fields, labels, options,
 * and conditional visibility come from the chart's shared definitions;
 * validation is the shared draft validator the API also enforces, so a
 * sheet can never save something the chart would refuse.
 */
function HealthLogSheet({
  api,
  person,
  kind,
  todayIso,
  onClose,
  onSaved,
}: {
  api: ComplyraApi;
  person: WorkspaceIndividual;
  kind: HealthTrackKind;
  todayIso: string;
  onClose: () => void;
  onSaved: (saved: HealthTrackEntry) => void;
}) {
  const [occurredOn, setOccurredOn] = useState(todayIso);
  const [details, setDetails] = useState<Record<string, string>>(() =>
    initialHealthDetails(kind),
  );
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const fields = HEALTH_KIND_FIELDS[kind].filter(
    (field) => !field.when || field.when(details),
  );
  const label = HEALTH_DATE_LABELS[kind];

  const save = async () => {
    const draft = {
      kind,
      occurredOn,
      details: shownHealthDetails(kind, details),
      flaggedAbnormal: false,
      note,
    };
    const errors = validateHealthTrackDraft(draft);
    if (errors.length > 0) {
      setError(errors[0]);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const saved = await api.addHealthTrackEntry(person.id, draft);
      onSaved(saved);
    } catch (err) {
      setError(
        `Not saved. ${err instanceof Error ? err.message : "Something went wrong — try again."}`,
      );
      setBusy(false);
    }
  };

  return (
    <MobileSheet
      title={
        <>
          Log {healthKindLabel(kind).toLowerCase()} — {person.name}
        </>
      }
      backdropLabel="Close log form"
      className="msh-health-sheet"
      onClose={onClose}
    >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy) void save();
          }}
        >
          <label className="msh-field">
            <span>{label}</span>
            <input
              type="date"
              value={occurredOn}
              onChange={(event) => setOccurredOn(event.target.value)}
              required
            />
          </label>
          {fields.map((field) =>
            field.type === "select" ? (
              <label key={field.key} className="msh-field">
                <span>{field.label}</span>
                <AppSelect
                  value={details[field.key] ?? ""}
                  onChange={(next) =>
                    setDetails({ ...details, [field.key]: next })
                  }
                  options={[
                    { value: "", label: "—" },
                    ...(field.options ?? []).map((option) => ({
                      value: option,
                      label: healthOptionLabel(option),
                    })),
                  ]}
                />
              </label>
            ) : (
              <label key={field.key} className="msh-field">
                <span>{field.label}</span>
                <input
                  type={
                    field.type === "date"
                      ? "date"
                      : field.type === "time"
                        ? "time"
                        : "text"
                  }
                  value={details[field.key] ?? ""}
                  onChange={(event) =>
                    setDetails({ ...details, [field.key]: event.target.value })
                  }
                />
              </label>
            ),
          )}
          <label className="msh-field">
            <span>Note</span>
            <input
              type="text"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          {error && (
            <p className="msh-alert" role="alert">
              {error}
            </p>
          )}
          <div className="msh-form-actions">
            <button
              type="button"
              className="msh-button secondary"
              onClick={onClose}
            >
              Cancel
            </button>
            <button type="submit" className="msh-button primary" disabled={busy}>
              {busy ? "Saving…" : "Save entry"}
            </button>
          </div>
        </form>
    </MobileSheet>
  );
}
