import { AppointmentReminderFields } from "./appointments/AppointmentReminders";
import { AppointmentOverlapWarning } from "./appointments/AppointmentOverlapWarning";
import type { PrintOutcome } from "../data/openFile";
import type { AppointmentOverlaps } from "../data/appointmentSafeguards";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CalendarPlus, Link2, Pencil, Plus } from "lucide-react";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import {
  APPOINTMENT_TIMEZONES,
  DEFAULT_APPOINTMENT_TIMEZONE,
  formatAppointmentDate,
  formatAppointmentWhen,
  isAppointmentRemoved,
  type Appointment,
  type AppointmentDraft,
} from "../data/appointments";
import { centralTodayIso } from "../data/menuRecords";
import { TimeField } from "../components/TimeField";
import OrderForm, { useReturnFocus } from "./medicationOrders/OrderForm";
import {
  followUpBookingChoices,
  type AppointmentFollowUp,
  type ConsultationForm,
} from "../data/consultationForms";
import {
  ALLERGY_SEVERITIES,
  allergiesUnchanged,
  allergyEditorRows,
  normalizeAllergies,
  type Allergy,
  type AllergiesStamp,
  type IndividualProfile,
} from "../data/planStack";
import {
  AppointmentActions,
  AppointmentStatusPill,
  editButtonId,
  WhoWhen,
} from "./appointments/appointmentUi";

const NEW_APPOINTMENT_ID = "health-new-appointment";

export default function HealthCard({
  individualName,
  defaultVisitAddress,
  appointments,
  followUps,
  profile,
  canManage,
  canComplete,
  onCreate,
  onUpdate,
  onDelete,
  onGenerate,
  onComplete,
  onOpenConsultation,
  onSaveAllergies,
  buildPacketFile,
  overlapsFor,
  startOnAppointments = false,
}: {
  individualName: string;
  defaultVisitAddress: string;
  appointments: Appointment[];
  /**
   * Follow-ups recorded on this Individual's visits. The card lists the open
   * ones; a booked one (bookedAppointmentId) names its booking.
   */
  followUps: FollowUpList;
  profile: IndividualProfile;
  canManage: boolean;
  canComplete: boolean;
  /** Resolves false when nothing was saved; the form then stays open. */
  onCreate: (draft: AppointmentDraft) => Promise<boolean>;
  onUpdate: (id: string, draft: AppointmentDraft) => Promise<boolean>;
  /** T687: the visits this draft would clash with. */
  overlapsFor: (id: string | null, draft: AppointmentDraft) => AppointmentOverlaps;
  /** T688: open on Appointments (an appointment notice was followed here). */
  startOnAppointments?: boolean;
  onDelete: (id: string) => Promise<void>;
  onGenerate: (appointment: Appointment, mode: "download" | "print") => Promise<PrintOutcome>;
  onComplete: (appointment: Appointment, file: File, comments: string) => Promise<void>;
  onOpenConsultation: (fileId: string) => Promise<void>;
  /** Resolves false when nothing was saved; the editor then stays open. */
  onSaveAllergies: (allergies: Allergy[]) => Promise<boolean>;
  buildPacketFile?: (appointment: Appointment, visit: ConsultationForm | null) => Promise<File>;
}) {
  const [tab, setTab] = useState<"overview" | "appointments">(startOnAppointments ? "appointments" : "overview");
  useEffect(() => {
    if (startOnAppointments) setTab("appointments");
  }, [startOnAppointments]);
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  // What New appointment opens with: blank, or a follow-up's booking.
  const [newDraft, setNewDraft] = useState<AppointmentDraft>(() => blankDraft(defaultVisitAddress));
  const [editingAllergies, setEditingAllergies] = useState(false);
  // Save, Cancel and Escape all go back to the button that opened the form.
  const returnFocus = useReturnFocus(false);
  const closeForm = (openerId: string) => {
    returnFocus(openerId, NEW_APPOINTMENT_ID);
    setEditingId(null);
  };
  const followUpRows = Array.isArray(followUps) ? followUps : [];
  /** "Follow-up for the Neurology clinic visit (November 1, 2026)". */
  const followUpLabel = (formId: string | null | undefined) => {
    if (!formId) return null;
    const source = followUpRows.find((row) => row.id === formId);
    return source
      ? `Follow-up for the ${source.consultant} visit (${formatAppointmentDate(source.visitOn)})`
      : "Follow-up booking";
  };
  // X6: Book follow-up opens New appointment with the visit's consultant and
  // the follow-up date, linked to the form; saving it closes the follow-up.
  const bookFollowUp = (followUp: AppointmentFollowUp) => {
    const visit = appointments.find((row) => row.id === followUp.appointmentId);
    setNewDraft({
      ...blankDraft(visit?.visitAddress || defaultVisitAddress),
      startsOn: followUp.followUpOn,
      startTime: visit?.startTime ?? "09:00",
      endTime: visit?.endTime ?? "10:00",
      timezone: visit?.timezone ?? DEFAULT_APPOINTMENT_TIMEZONE,
      consultant: followUp.consultant,
      specialty: followUp.specialty,
      reason: followUp.details ? `Follow-up: ${followUp.details}`.slice(0, 500) : "Follow-up visit",
      followUpForFormId: followUp.id,
    });
    setEditingId("new");
    setTab("appointments");
  };

  return (
    <section className="chart-widget health-widget" aria-labelledby="health-heading">
      <h2 id="health-heading">Health</h2>
      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as "overview" | "appointments")}
      >
      <TabsList className="tabs health-tabs" aria-label="Health sections">
        <TabsTab
          id="health-tab-overview"
          value="overview"
          className={({ selected }) => (selected ? "selected" : "")}
        >
          Overview
        </TabsTab>
        <TabsTab
          id="health-tab-appointments"
          value="appointments"
          className={({ selected }) => (selected ? "selected" : "")}
        >
          Appointments
        </TabsTab>
      </TabsList>

      <TabsPanel id="health-panel-overview" value="overview">
          <p className="stack-help">
            Allergies for {individualName} live on this Overview. Consultation
            packets read them from the live chart.
          </p>
          <AllergiesBlock
            allergies={profile.allergies}
            stamp={profile.allergiesStamp}
            canEdit={canManage}
            editing={editingAllergies}
            onEdit={() => setEditingAllergies(true)}
            onCancel={() => setEditingAllergies(false)}
            onSave={async (allergies) => {
              if (await onSaveAllergies(allergies)) setEditingAllergies(false);
            }}
          />
          <FollowUpsBlock
            followUps={followUps}
            appointments={appointments}
            canManage={canManage}
            onBook={bookFollowUp}
            onLink={(followUp, appointment) =>
              onUpdate(appointment.id, { ...toDraft(appointment), followUpForFormId: followUp.id })
            }
          />
      </TabsPanel>

      <TabsPanel id="health-panel-appointments" value="appointments">
      <p className="stack-help">
        Appointments for {individualName} only. Fill in the consultation packet
        at the visit and sign it to save it to the chart, or print a blank one
        and upload the signed scan after.
      </p>
      <div className="chart-actions">
        {canManage && (
          <button
            id={NEW_APPOINTMENT_ID}
            className="button primary"
            type="button"
            onClick={() => {
              setNewDraft(blankDraft(defaultVisitAddress));
              setEditingId("new");
            }}
          >
            <Plus size={16} /> New appointment
          </button>
        )}
      </div>
      {editingId === "new" && (
        <AppointmentForm
          // A booking for another follow-up, or a blank visit, is a new form:
          // it must not keep the last one's fields or its follow-up link.
          key={newDraft.followUpForFormId ?? "blank"}
          title="New appointment"
          followUpTitle="Book follow-up"
          initial={newDraft}
          followUpLabel={followUpLabel}
          overlapsFor={(draft) => overlapsFor(null, draft)}
          onCancel={() => closeForm(NEW_APPOINTMENT_ID)}
          onSave={async (draft) => {
            if (await onCreate(draft)) closeForm(NEW_APPOINTMENT_ID);
          }}
        />
      )}
      {appointments.length === 0 && editingId !== "new" && (
        <p>No appointments for this Individual yet.</p>
      )}
      {appointments.map((row) => {
        const removed = isAppointmentRemoved(row);
        return (
          <article
            key={row.id}
            className={`obligation-card appointment-card${removed ? " appointment-removed" : ""}`}
          >
            <header>
              <AppointmentStatusPill appointment={row} />
              <h3>{row.consultant}</h3>
            </header>
            <p>{formatAppointmentWhen(row)}</p>
            {row.specialty ? <p>{row.specialty}</p> : null}
            {row.reason ? <p>{row.reason}</p> : null}
            {row.followUpForFormId ? (
              <p className="appointment-follow-up-for">{followUpLabel(row.followUpForFormId)}</p>
            ) : null}
            {editingId === row.id ? (
              <AppointmentForm
                title="Edit appointment"
                initial={toDraft(row)}
                followUpLabel={followUpLabel}
                overlapsFor={(draft) => overlapsFor(row.id, draft)}
                onCancel={() => closeForm(editButtonId(row.id))}
                onSave={async (draft) => {
                  if (await onUpdate(row.id, draft)) closeForm(editButtonId(row.id));
                }}
              />
            ) : (
              <AppointmentActions
                appointment={row}
                canManage={canManage}
                canComplete={canComplete}
                onGenerate={onGenerate}
                onComplete={onComplete}
                onOpenFile={onOpenConsultation}
                individualName={individualName}
                buildPacketFile={buildPacketFile}
                onEdit={() => setEditingId(row.id)}
                onDelete={() => onDelete(row.id)}
              />
            )}
          </article>
        );
      })}
      </TabsPanel>
      </Tabs>
    </section>
  );
}

/** The list, or why there is none: an unread list is never shown as empty. */
type FollowUpList = AppointmentFollowUp[] | "loading" | "failed";

/**
 * Follow-ups from signed consultation forms, until staff book one: Book
 * follow-up opens New appointment linked to it, or a visit already on the
 * calendar with that consultant can be linked. Nothing else closes one.
 */
function FollowUpsBlock({
  followUps,
  appointments,
  canManage,
  onBook,
  onLink,
}: {
  followUps: FollowUpList;
  appointments: Appointment[];
  canManage: boolean;
  onBook: (followUp: AppointmentFollowUp) => void;
  onLink: (followUp: AppointmentFollowUp, appointment: Appointment) => Promise<boolean>;
}) {
  const today = centralTodayIso();
  const open = Array.isArray(followUps) ? followUps.filter((row) => !row.bookedAppointmentId) : [];
  const overdue = open.some((row) => row.followUpOn < today);
  return (
    <article className="obligation-card follow-up-card">
      <header>
        <span className={`kind-pill renewal ${overdue ? "overdue" : "current"}`}>
          {overdue ? <><AlertTriangle size={12} aria-hidden="true" /> Overdue</> : "Follow-ups"}
        </span>
        <h3>Follow-ups</h3>
      </header>
      {followUps === "loading" ? (
        <p>Loading follow-ups…</p>
      ) : followUps === "failed" ? (
        <p role="alert">Follow-ups could not be loaded. Reload the chart to try again.</p>
      ) : open.length === 0 ? (
        <p>No follow-ups waiting to be booked.</p>
      ) : (
        <ul className="allergy-list follow-up-list">
          {open.map((row) => (
            <li key={row.id}>
              <strong>{row.consultant}</strong>
              {` — by ${formatAppointmentDate(row.followUpOn)}`}
              {row.followUpOn < today ? " (overdue)" : ""}
              {row.details ? ` · ${row.details}` : ""}
              {` · from the ${formatAppointmentDate(row.visitOn)} visit`}
              {canManage ? (
                <FollowUpBooking
                  followUp={row}
                  choices={followUpBookingChoices(row, appointments)}
                  onBook={() => onBook(row)}
                  onLink={(appointment) => onLink(row, appointment)}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

function FollowUpBooking({
  followUp,
  choices,
  onBook,
  onLink,
}: {
  followUp: AppointmentFollowUp;
  choices: Appointment[];
  onBook: () => void;
  onLink: (appointment: Appointment) => Promise<boolean>;
}) {
  const [picked, setPicked] = useState("");
  const [busy, setBusy] = useState(false);
  const choice = choices.find((row) => row.id === picked);
  return (
    <div className="chart-actions follow-up-actions">
      <button
        className="button"
        type="button"
        onClick={onBook}
        aria-label={`Book follow-up with ${followUp.consultant}`}
      >
        <CalendarPlus size={16} aria-hidden="true" /> Book follow-up
      </button>
      {choices.length > 0 ? (
        <>
          <label>
            Or link a booked visit
            <select value={picked} onChange={(e) => setPicked(e.target.value)}>
              <option value="">Choose a visit</option>
              {choices.map((row) => (
                <option key={row.id} value={row.id}>
                  {formatAppointmentWhen(row)}
                </option>
              ))}
            </select>
          </label>
          <button
            className="button"
            type="button"
            disabled={!choice || busy}
            onClick={async () => {
              if (!choice) return;
              setBusy(true);
              try {
                if (await onLink(choice)) setPicked("");
              } finally {
                setBusy(false);
              }
            }}
          >
            <Link2 size={16} aria-hidden="true" /> Link visit
          </button>
        </>
      ) : null}
    </div>
  );
}

function AllergiesBlock({
  allergies,
  stamp,
  canEdit,
  editing,
  onEdit,
  onCancel,
  onSave,
}: {
  allergies: Allergy[];
  stamp: AllergiesStamp | null;
  canEdit: boolean;
  editing: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onSave: (allergies: Allergy[]) => Promise<void>;
}) {
  return (
    <article className="obligation-card allergy-card">
      <header>
        <span className="kind-pill renewal current">Allergies</span>
        <h3>Allergies</h3>
      </header>
      {editing ? (
        <AllergyForm
          initial={allergies}
          onCancel={onCancel}
          onSave={onSave}
        />
      ) : (
        <>
          {allergies.length === 0 ? (
            <p>No allergies on file for this Individual.</p>
          ) : (
            <ul className="allergy-list">
              {allergies.map((row) => (
                <li key={`${row.allergen}-${row.status}`}>
                  <strong>{row.allergen}</strong>
                  {` (${[row.status, row.severity].filter(Boolean).join(", ")})`}
                  {row.reaction ? ` — ${row.reaction}` : ""}
                </li>
              ))}
            </ul>
          )}
          {stamp ? <WhoWhen stamp={stamp} /> : null}
          {canEdit && (
            <div className="chart-actions">
              <button className="button" type="button" onClick={onEdit}>
                <Pencil size={16} /> Edit allergies
              </button>
            </div>
          )}
        </>
      )}
    </article>
  );
}

/**
 * The allergy editor. T167: it opens with EXACTLY the recorded allergies —
 * no pre-seeded row when none are on file (a blank Active row with an
 * example allergen as its placeholder read as a real "Tree nuts" allergy
 * the chart never recorded). Each row needs an allergen, so a half-filled
 * row is never silently dropped, and saving with no change writes nothing
 * (no stamp bump, no audit entry) — it just closes the editor.
 */
export function AllergyForm({
  initial,
  onSave,
  onCancel,
}: {
  initial: Allergy[];
  onSave: (allergies: Allergy[]) => Promise<void>;
  onCancel: () => void;
}) {
  const [rows, setRows] = useState<Allergy[]>(() => allergyEditorRows(initial));
  const [busy, setBusy] = useState(false);
  // Another tab can save this list while the editor is open. Saving the older
  // rows would take that allergy off again, so it joins what is typed here; an
  // editor nobody typed in just shows the new list.
  const listed = useRef(initial);
  useEffect(() => {
    const before = listed.current;
    if (allergiesUnchanged(before, initial)) return;
    listed.current = initial;
    setRows((typed) => {
      if (typed.length === before.length && allergiesUnchanged(before, typed)) return allergyEditorRows(initial);
      const named = (list: Allergy[], row: Allergy) =>
        list.some((item) => item.allergen.trim().toLowerCase() === row.allergen.trim().toLowerCase());
      return [...typed, ...allergyEditorRows(initial).filter((row) => !named(before, row) && !named(typed, row))];
    });
  }, [initial]);

  return (
    <form
      className="renewal-upload appointment-form"
      aria-label="Edit allergies"
      onSubmit={async (e) => {
        e.preventDefault();
        if (allergiesUnchanged(normalizeAllergies(initial), normalizeAllergies(rows))) {
          onCancel();
          return;
        }
        setBusy(true);
        try {
          await onSave(rows);
        } finally {
          setBusy(false);
        }
      }}
    >
      {rows.length === 0 ? (
        <p>No allergies on file for this Individual. Use Add allergen to record one.</p>
      ) : null}
      {rows.map((row, index) => (
        <fieldset key={index} className="allergy-row">
          <label>
            Allergen
            <input
              value={row.allergen}
              onChange={(e) =>
                setRows(rows.map((item, i) => (i === index ? { ...item, allergen: e.target.value } : item)))
              }
              required
            />
          </label>
          <label>
            Reaction
            <input
              value={row.reaction}
              onChange={(e) =>
                setRows(rows.map((item, i) => (i === index ? { ...item, reaction: e.target.value } : item)))
              }
              placeholder="Optional"
            />
          </label>
          <label>
            Severity
            <select
              value={row.severity ?? ""}
              onChange={(e) => {
                const severity = ALLERGY_SEVERITIES.find((option) => option.value === e.target.value)?.value;
                setRows(rows.map((item, i) => (i === index ? { ...item, severity } : item)));
              }}
            >
              <option value="">Not recorded</option>
              {ALLERGY_SEVERITIES.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <label>
            Status
            <select
              value={row.status}
              onChange={(e) =>
                setRows(
                  rows.map((item, i) =>
                    i === index ? { ...item, status: e.target.value as Allergy["status"] } : item,
                  ),
                )
              }
            >
              <option value="active">Active</option>
              <option value="resolved">Resolved</option>
            </select>
          </label>
          <button
            className="button"
            type="button"
            onClick={() => setRows(rows.filter((_, i) => i !== index))}
          >
            Remove
          </button>
        </fieldset>
      ))}
      <div className="chart-actions">
        <button
          className="button"
          type="button"
          onClick={() => setRows([...rows, { allergen: "", reaction: "", status: "active" }])}
        >
          Add allergen
        </button>
        <button className="button primary" type="submit" disabled={busy}>
          Save allergies
        </button>
        <button className="button" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function blankDraft(visitAddress: string): AppointmentDraft {
  return {
    startsOn: centralTodayIso(),
    startTime: "09:00",
    endTime: "10:00",
    timezone: DEFAULT_APPOINTMENT_TIMEZONE,
    consultant: "",
    specialty: "",
    reason: "",
    visitAddress,
  };
}

function toDraft(row: Appointment): AppointmentDraft {
  return {
    startsOn: row.startsOn,
    startTime: row.startTime,
    endTime: row.endTime,
    timezone: row.timezone,
    consultant: row.consultant,
    specialty: row.specialty,
    reason: row.reason,
    visitAddress: row.visitAddress,
    reminders: row.reminders,
    followUpForFormId: row.followUpForFormId ?? null,
  };
}

function AppointmentForm({
  title,
  followUpTitle = title,
  initial,
  overlapsFor,
  followUpLabel,
  onSave,
  onCancel,
}: {
  overlapsFor: (draft: AppointmentDraft) => AppointmentOverlaps;
  /** X6: names the follow-up a linked visit books. */
  followUpLabel: (formId: string | null | undefined) => string | null;
  title: string;
  /** The heading while the visit is linked to a follow-up. */
  followUpTitle?: string;
  initial: AppointmentDraft;
  onSave: (draft: AppointmentDraft) => Promise<void>;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  // What it opened with, so Escape asks only when something was entered.
  const [opened] = useState(() => JSON.stringify(draft));
  const zones = APPOINTMENT_TIMEZONES.includes(
    draft.timezone as (typeof APPOINTMENT_TIMEZONES)[number],
  )
    ? APPOINTMENT_TIMEZONES
    : ([draft.timezone, ...APPOINTMENT_TIMEZONES] as string[]);

  return (
    <OrderForm
      busy={busy}
      unsaved={JSON.stringify(draft) !== opened}
      onClose={onCancel}
      className="renewal-upload appointment-form"
      onSubmit={async () => {
        setBusy(true);
        try {
          await onSave(draft);
        } finally {
          setBusy(false);
        }
      }}
    >
      <strong>{draft.followUpForFormId ? followUpTitle : title}</strong>
      {draft.followUpForFormId ? (
        <p className="appointment-follow-up-for">
          {followUpLabel(draft.followUpForFormId)}.{" "}
          <button
            className="button"
            type="button"
            onClick={() => setDraft({ ...draft, followUpForFormId: null })}
          >
            Not a follow-up
          </button>
        </p>
      ) : null}
      <label>
        Date
        <input
          type="date"
          value={draft.startsOn}
          onChange={(e) => setDraft({ ...draft, startsOn: e.target.value })}
          required
        />
      </label>
      <label>
        Start
        <TimeField
          ariaLabel="Start time"
          value={draft.startTime}
          onChange={(next) => setDraft((current) => ({ ...current, startTime: next }))}
          required
        />
      </label>
      <label>
        End
        <TimeField
          ariaLabel="End time"
          value={draft.endTime}
          onChange={(next) => setDraft((current) => ({ ...current, endTime: next }))}
          required
        />
      </label>
      <label>
        Timezone
        <select
          value={draft.timezone}
          onChange={(e) => setDraft({ ...draft, timezone: e.target.value })}
        >
          {zones.map((zone) => (
            <option key={zone} value={zone}>
              {zone}
            </option>
          ))}
        </select>
      </label>
      <AppointmentOverlapWarning overlaps={overlapsFor(draft)} />
      <label>
        Consultant
        <input
          value={draft.consultant}
          onChange={(e) => setDraft({ ...draft, consultant: e.target.value })}
          placeholder="Name of the clinician"
          required
        />
      </label>
      <label>
        Specialty
        <input
          value={draft.specialty}
          onChange={(e) => setDraft({ ...draft, specialty: e.target.value })}
          placeholder="Optional"
        />
      </label>
      <label>
        Reason
        <input
          value={draft.reason}
          onChange={(e) => setDraft({ ...draft, reason: e.target.value })}
          placeholder="Optional"
        />
      </label>
      <label>
        Address of visit
        <input
          value={draft.visitAddress}
          onChange={(e) => setDraft({ ...draft, visitAddress: e.target.value })}
          placeholder="Defaults to the Individual’s home address"
        />
      </label>
      <AppointmentReminderFields
        value={draft.reminders}
        onChange={(reminders) => setDraft({ ...draft, reminders })}
      />
      <div className="chart-actions">
        <button className="button primary" type="submit" disabled={busy}>
          Save appointment
        </button>
        <button className="button" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </OrderForm>
  );
}
