import { plainText } from "../../data/plainText";
import { AppointmentReminderFields } from "./AppointmentReminders";
import { AppointmentOverlapWarning } from "./AppointmentOverlapWarning";
import { confirmDialog } from "../../components/ConfirmDialog";
import { findAppointmentOverlaps, overlapsToConfirm, saveCheckingOverlap, type AppointmentOverlaps } from "../../data/appointmentSafeguards";
import { Fragment, useMemo, useState } from "react";
import { Check, ChevronLeft, ChevronRight, MapPin, Plus } from "lucide-react";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import { PageHeading } from "../../components";
import Disclosure from "../../components/Disclosure";
import { SuggestionInput } from "../../components/SuggestionInput";
import { TimeField } from "../../components/TimeField";
import type { PrintOutcome } from "../../data/openFile";
import { useData } from "../../data/DataProvider";
import {
  APPOINTMENT_TIMEZONES,
  DEFAULT_APPOINTMENT_TIMEZONE,
  WEEKDAY_LABELS,
  appointmentRangeText,
  canCompleteAppointments,
  canManageAppointments,
  canSeeAppointments,
  caseloadAppointmentsFromWorkspace,
  filterCaseloadAppointments,
  formatAppointmentDate,
  formatClock,
  hasActiveCaseloadFilters,
  monthCells,
  monthLabel,
  monthStart,
  shiftMonth,
  thirtyDayRange,
  uniqueProgramNames,
  type Appointment,
  type AppointmentDraft,
  type AppointmentStatus,
  type CaseloadAppointment,
} from "../../data/appointments";
import { centralTodayIso } from "../../data/menuRecords";
import {
  AppointmentActions,
  AppointmentStatusPill,
  editButtonId,
} from "./appointmentUi";
import OrderForm, { useReturnFocus } from "../medicationOrders/OrderForm";
import { generateConsultationPacket } from "./generateConsultationPacket";
import type { ConsultationForm } from "../../data/consultationForms";
import type { ChartPerson } from "../../navigation/routes";
import "./appointments.css";
import { personLabel, pickedPerson, type LabelPerson } from "../../components/personLabel";

const ADD_APPOINTMENT_ID = "appointments-add";

export default function AppointmentsPage({
  onOpenPerson,
}: {
  onOpenPerson: (person: ChartPerson) => void;
}) {
  const { api, session, workspace, refresh } = useData();
  const [error, setError] = useState("");
  const today = centralTodayIso();
  const range = thirtyDayRange(today);
  const [individualQuery, setIndividualQuery] = useState("");
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const [status, setStatus] = useState<AppointmentStatus | "all">("all");
  const [siteId, setSiteId] = useState("");
  const [programName, setProgramName] = useState("");
  const [createdBy, setCreatedBy] = useState("");
  const [month, setMonth] = useState(monthStart(today));
  // null = the agenda of every visit in range (page audit 2026-12-01: the
  // page used to open on today's empty day while the range held visits).
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [filtersOpenByDefault] = useState(
    () => typeof window === "undefined" || !window.matchMedia?.("(max-width: 760px)").matches,
  );
  const [addingAppointment, setAddingAppointment] = useState(false);
  // Bumped on every calendar day click so an open New appointment form
  // takes the clicked day as its Date, even when it is the same day.
  const [dayPickCount, setDayPickCount] = useState(0);
  // T589: edit and remove right on the list, with a plain saved message.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  // Save, Cancel and Escape all go back to the button that opened the form.
  const returnFocus = useReturnFocus(false);
  const closeAdd = () => {
    returnFocus(ADD_APPOINTMENT_ID);
    setAddingAppointment(false);
  };
  const closeEdit = (id: string) => {
    returnFocus(editButtonId(id), ADD_APPOINTMENT_ID);
    setEditingId(null);
  };

  // A picked line is one person, by ID; anything else typed searches names.
  const individualChoices = useMemo(() => {
    const everyone = workspace?.individuals ?? [];
    return everyone
      .map((person) => ({ id: person.id, name: person.name, label: personLabel(person, everyone) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [workspace]);
  const who = useMemo(() => {
    const { text, id } = pickedPerson(individualChoices, individualQuery);
    return id ? { individualId: id } : { name: text || undefined };
  }, [individualChoices, individualQuery]);
  const caseload = useMemo(
    () =>
      workspace
        ? caseloadAppointmentsFromWorkspace(
            workspace.planStacks,
            workspace.individuals,
            workspace.sites,
          )
        : [],
    [workspace],
  );
  // Every filter except the From–To window. A picked calendar day is its
  // own date window: a day outside From–To (a muted day, or any day of a
  // later month) must still list and count its visits, not read empty.
  const anyDate = useMemo(
    () =>
      filterCaseloadAppointments(caseload, {
        ...who,
        status,
        siteId: siteId || undefined,
        programName: programName || undefined,
        createdBy: createdBy || undefined,
      }),
    [caseload, who, status, siteId, programName, createdBy],
  );
  const filtered = useMemo(
    // The shared filter reads a cleared From or To as no limit on that side.
    () => filterCaseloadAppointments(anyDate, { from, to }),
    [anyDate, from, to],
  );
  const otherFilters = { ...who, status, siteId, programName, createdBy };
  const filtersActive = hasActiveCaseloadFilters({ ...otherFilters, from, to }, range);
  // A picked day ignores From–To, so an empty one must not blame that range.
  const listFiltersActive = selectedDay
    ? hasActiveCaseloadFilters(otherFilters, range)
    : filtersActive;
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of anyDate) {
      map.set(row.startsOn, (map.get(row.startsOn) ?? 0) + 1);
    }
    return map;
  }, [anyDate]);

  if (!session || !workspace || !canSeeAppointments(session.roleKey)) return null;

  const dayRows = selectedDay
    ? anyDate.filter((row) => row.startsOn === selectedDay)
    : [...filtered].sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  // A visit being edited stays on the page whatever day or filter is picked
  // next: leaving the list would unmount its form and lose what was typed.
  const editingRow = caseload.find((row) => row.id === editingId);
  const listedRows = editingRow && !dayRows.includes(editingRow) ? [editingRow, ...dayRows] : dayRows;
  const cells = monthCells(month);
  const inRange = new Set(filtered);
  const markedOutside = anyDate.filter((row) => monthStart(row.startsOn) === month && !inRange.has(row)).length;
  const canComplete = canCompleteAppointments(session.roleKey);
  const canAdd = canManageAppointments(session.roleKey);
  const sites = workspace.sites;
  const programs = uniqueProgramNames(sites);
  const individuals = [...workspace.individuals].sort((a, b) => a.name.localeCompare(b.name));
  function clearFilters() {
    setStatus("all");
    setProgramName("");
    setIndividualQuery("");
    setSiteId("");
    setFrom(range.from);
    setTo(range.to);
    setCreatedBy("");
  }
  const staffOptions = [...new Map(
    caseload
      .filter((row) => row.createdBy && row.createdByName)
      .map((row) => {
        const member = workspace.staff.find((s) => s.id === row.createdBy);
        return [row.createdBy, member ? personLabel(member, workspace.staff) : plainText(row.createdByName)] as const;
      }),
  )].sort((a, b) => a[1].localeCompare(b[1]));
  // Secondary filters live in a collapsed "More filters" disclosure so the
  // toolbar shows Status + date range up front instead of a tall wall of
  // controls (#110 Cut C). Surface a count so a collapsed active filter is
  // never invisible.
  const secondaryFilterCount =
    (programName ? 1 : 0) +
    (individualQuery ? 1 : 0) +
    (siteId ? 1 : 0) +
    (createdBy ? 1 : 0);
  const activeSession = session;
  const activeWorkspace = workspace;

  /** An action that resolves false was called off: nothing saved, nothing said. */
  async function run(action: () => Promise<void | boolean>, savedText?: string): Promise<boolean> {
    setError("");
    setNotice("");
    try {
      if ((await action()) === false) return false;
      // T589: say it saved the moment the write lands; the list refresh
      // follows without holding the message hostage.
      if (savedText) setNotice(savedText);
      await refresh();
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    }
  }
  const overlapsFor = (id: string | null, individualId: string, draft: AppointmentDraft) =>
    findAppointmentOverlaps(
      {
        ...draft,
        id,
        individualId,
        siteId: activeWorkspace.individuals.find((person) => person.id === individualId)?.siteId ?? "",
      },
      caseload,
    );
  const savedLine = (individualId: string, draft: AppointmentDraft, verb: string) => {
    const who = activeWorkspace.individuals.find((row) => row.id === individualId)?.name ?? "the Individual";
    const where = draft.visitAddress?.trim() ? ` at ${draft.visitAddress.trim()}` : "";
    return `${verb}: ${draft.consultant} with ${who}, ${formatAppointmentDate(draft.startsOn)} ${formatClock(draft.startTime)}–${formatClock(draft.endTime)}${where}.`;
  };

  async function buildPacketFile(appointment: Appointment, visit: ConsultationForm | null) {
    const person = activeWorkspace.individuals.find((row) => row.id === appointment.individualId);
    const stack = activeWorkspace.planStacks.find((row) => row.individualId === appointment.individualId);
    const profile = stack?.profile ?? person?.profile;
    if (!person || !profile) throw new Error("Individual not found.");
    const file = await generateConsultationPacket({
      recordGenerated: (id) => api.recordConsultationPacketGenerated(id),
      session: activeSession,
      workspace: activeWorkspace,
      person,
      profile,
      appointment,
      medications: stack?.medications ?? [],
      mode: "file",
      visit,
    });
    if (!file) throw new Error("Could not build the packet.");
    return file;
  }

  // Errors propagate: the Generate button reports them beside itself (X10).
  async function generate(appointment: Appointment, mode: "download" | "print") {
    const person = activeWorkspace.individuals.find((row) => row.id === appointment.individualId);
    const stack = activeWorkspace.planStacks.find((row) => row.individualId === appointment.individualId);
    const profile = stack?.profile ?? person?.profile;
    if (!person || !profile) throw new Error("Individual not found.");
    return generateConsultationPacket({
      recordGenerated: (id) => api.recordConsultationPacketGenerated(id),
      session: activeSession,
      workspace: activeWorkspace,
      person,
      profile,
      appointment,
      medications: stack?.medications ?? [],
      mode,
    });
  }

  return (
    <div className="appointments-page">
      <PageHeading
        title="Appointments"
        description="Caseload visits for the next 30 days. Generate a packet before the visit; upload the consultation form to complete it."
      />
      {error && <p className="form-error">{error}</p>}

      <Disclosure
        className="appointments-filters-disclosure"
        label="Filters"
        defaultOpen={filtersOpenByDefault}
        summary={`${formatAppointmentDate(from)} – ${formatAppointmentDate(to)}${status === "all" ? "" : ` · ${status}`}${secondaryFilterCount ? ` · ${secondaryFilterCount} more` : ""}`}
      >
      <section className="panel appointments-filters" aria-label="Appointment filters">
        <div className="appointments-filters-primary">
          <div className="appointments-filter-group">
            <span>Status</span>
            <ToggleGroup
              className="appointments-status-chips"
              aria-label="Filter by status"
              value={status === "all" ? [] : [status]}
              onValueChange={(next) =>
                setStatus((next[0] as AppointmentStatus | undefined) ?? "all")
              }
            >
              <Toggle className="appointments-status-chip" value="scheduled">
                Scheduled
              </Toggle>
              <Toggle className="appointments-status-chip" value="completed">
                Completed
              </Toggle>
            </ToggleGroup>
          </div>
          <label>
            From
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
          </label>
          <label>
            To
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
          </label>
          {filtersActive ? (
            <button className="button appointments-clear-filters" type="button" onClick={clearFilters}>
              Clear filters
            </button>
          ) : null}
        </div>
        <Disclosure
          className="appointments-more-filters"
          label="More filters"
          summary={
            secondaryFilterCount
              ? `${secondaryFilterCount} active`
              : "Program · Individual · Site · Staff"
          }
        >
          <div className="appointments-filters-secondary">
            <label>
              Program
              <select
                value={programName}
                onChange={(e) => setProgramName(e.target.value)}
                aria-label="Filter by program"
              >
                <option value="">All programs</option>
                {programs.map((program) => (
                  <option key={program} value={program}>
                    {program}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Individual
              <SuggestionInput
                type="search"
                value={individualQuery}
                onChange={(next) => setIndividualQuery(pickedPerson(individualChoices, next).text)}
                placeholder="All Individuals"
                ariaLabel="Filter by individual"
                suggestions={individualChoices.map((person) => person.label)}
                autoComplete="off"
              />
            </label>
            {sites.length > 1 ? (
              <label>
                Site
                <select
                  value={siteId}
                  onChange={(e) => setSiteId(e.target.value)}
                  aria-label="Filter by site"
                >
                  <option value="">All sites</option>
                  {sites.map((site) => (
                    <option key={site.id} value={site.id}>
                      {site.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {staffOptions.length > 0 ? (
              <label>
                Staff
                <select
                  value={createdBy}
                  onChange={(e) => setCreatedBy(e.target.value)}
                  aria-label="Filter by staff"
                >
                  <option value="">All staff</option>
                  {staffOptions.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
        </Disclosure>
      </section>
      </Disclosure>

      <div className="appointments-layout">
      <section className="panel appointments-calendar" aria-label="Appointment calendar">
        <header className="appointments-calendar-nav">
          <button
            className="button"
            type="button"
            aria-label="Previous month"
            onClick={() => setMonth(shiftMonth(month, -1))}
          >
            <ChevronLeft size={16} />
          </button>
          <h2>{monthLabel(month)}</h2>
          <button
            className="button"
            type="button"
            aria-label="Next month"
            onClick={() => setMonth(shiftMonth(month, 1))}
          >
            <ChevronRight size={16} />
          </button>
        </header>
        <div className="appointments-weekdays">
          {WEEKDAY_LABELS.map((label) => (
            <span key={label}>{label}</span>
          ))}
        </div>
        <div className="appointments-grid" role="grid" aria-label={monthLabel(month)}>
          {cells.map((cell, index) => {
            if (!cell.date) {
              return <div key={`empty-${index}`} className="appointments-cell empty" />;
            }
            const count = counts.get(cell.date) ?? 0;
            const inWindow = (!from || cell.date >= from) && (!to || cell.date <= to);
            const selected = cell.date === selectedDay;
            const isToday = cell.date === today;
            return (
              <button
                key={cell.date}
                type="button"
                role="gridcell"
                className={`appointments-cell${selected ? " selected" : ""}${inWindow ? "" : " muted"}${isToday ? " today" : ""}`}
                aria-label={`${formatAppointmentDate(cell.date)}, ${count} appointment${count === 1 ? "" : "s"}`}
                aria-pressed={selected}
                onClick={() => {
                  // Apply the day: select it, and hand it to an open New
                  // appointment form as its Date (closing the form here
                  // used to discard the entry instead of applying the day).
                  setSelectedDay(cell.date!);
                  setDayPickCount((count) => count + 1);
                }}
              >
                <span>{Number(cell.date.slice(8))}</span>
                {count > 0 && <em>{count}</em>}
              </button>
            );
          })}
        </div>
        <p className="stack-help">
          {/* T560: one string, so the words can never run together. */}
          {`${appointmentRangeText(filtered.length, markedOutside, monthLabel(month))} Pick a day to see only its visits.`}
        </p>
      </section>

      <section className="panel appointments-day" aria-labelledby="appointments-day-heading">
        <div className="appointments-day-head">
          <h2 id="appointments-day-heading">
            {selectedDay ? formatAppointmentDate(selectedDay) : status === "completed" ? "Completed visits" : "Upcoming visits"}
          </h2>
          {selectedDay ? (
            <button className="button ghost" type="button" onClick={() => setSelectedDay(null)}>
              {status === "completed" ? "Show all completed" : "Show all upcoming"}
            </button>
          ) : (
            <span className="appointments-day-sub">
              {formatAppointmentDate(from)} – {formatAppointmentDate(to)}
            </span>
          )}
        </div>
        {canAdd && !addingAppointment && (
          <div className="chart-actions">
            <button
              id={ADD_APPOINTMENT_ID}
              className="button primary"
              type="button"
              onClick={() => setAddingAppointment(true)}
            >
              <Plus size={16} /> Add appointment
            </button>
          </div>
        )}
        {canAdd && addingAppointment && (
          <AddAppointmentForm
            individuals={individuals}
            defaultDate={selectedDay ?? today}
            pickedDay={selectedDay}
            dayPickCount={dayPickCount}
            overlapsFor={(individualId, draft) => overlapsFor(null, individualId, draft)}
            onCancel={closeAdd}
            onSave={async (individualId, draft) => {
              const ok = await run(
                () =>
                  saveCheckingOverlap({
                    overlaps: overlapsFor(null, individualId, draft),
                    confirm: confirmDialog,
                    save: (overlapConfirmed) => api.createAppointment({ individualId, ...draft, overlapConfirmed }),
                  }),
                savedLine(individualId, draft, "Saved"),
              );
              if (ok) closeAdd();
            }}
          />
        )}
        {notice && (
          <p className="appointment-saved" role="status">
            <Check size={18} aria-hidden="true" /> {notice}
          </p>
        )}
        {dayRows.length === 0 && (
          <p>
            {listFiltersActive
              ? "No appointments match these filters."
              : selectedDay
                ? "No caseload appointments on this day."
                : "No caseload appointments in this range."}
          </p>
        )}
        {listedRows.map((row, index) => (
            <Fragment key={row.id}>
            {!selectedDay && row.startsOn !== listedRows[index - 1]?.startsOn && (
              <h3 className="appointments-agenda-date">{formatAppointmentDate(row.startsOn)}</h3>
            )}
            {editingId === row.id ? (
              <AddAppointmentForm
                individuals={individuals}
                defaultDate={row.startsOn}
                overlapsFor={(individualId, draft) => overlapsFor(row.id, individualId, draft)}
                initial={{
                  individualId: row.individualId,
                  draft: {
                    startsOn: row.startsOn,
                    startTime: row.startTime,
                    endTime: row.endTime,
                    timezone: row.timezone,
                    consultant: row.consultant,
                    specialty: row.specialty ?? "",
                    reason: row.reason ?? "",
                    visitAddress: row.visitAddress ?? "",
                    reminders: row.reminders,
                  },
                }}
                onCancel={() => closeEdit(row.id)}
                onSave={async (_individualId, draft) => {
                  const ok = await run(
                    () =>
                      saveCheckingOverlap({
                        overlaps: overlapsToConfirm(row, draft, overlapsFor(row.id, row.individualId, draft)),
                        confirm: confirmDialog,
                        save: (overlapConfirmed) => api.updateAppointment(row.id, { ...draft, overlapConfirmed }),
                      }),
                    savedLine(row.individualId, draft, "Changes saved"),
                  );
                  if (ok) closeEdit(row.id);
                }}
              />
            ) : (
            <DayAppointmentCard
              row={row}
              showDate={false}
              canComplete={canComplete}
              canManage={canAdd}
              onEdit={() => {
                setNotice("");
                setEditingId(row.id);
              }}
              onDelete={() =>
                void run(() => api.deleteAppointment(row.id), `Removed: ${row.consultant} with ${row.individualName}. It stays on the chart as removed.`)
              }
              onOpenPerson={onOpenPerson}
              onGenerate={(appointment, mode) => generate(appointment, mode)}
              buildPacketFile={buildPacketFile}
              onComplete={async (appointment, file, comments) => {
                await run(
                  () =>
                    api.completeAppointment({
                      appointmentId: appointment.id,
                      file,
                      comments,
                    }),
                  "Consultation form saved.",
                );
              }}
              onOpenFile={async (fileId) => {
                await run(async () => {
                  const { openPrintable, printableWithin } = await import("../../data/openFile");
                  const file = await printableWithin(() => api.getChartFile({ type: "consultation", id: fileId }));
                  if (!file) throw new Error("That file is not stored yet.");
                  await openPrintable(file.name, file.blob, "download");
                });
              }}
            />
            )}
            </Fragment>
        ))}
      </section>
      </div>
    </div>
  );
}

function DayAppointmentCard({
  row,
  canComplete,
  canManage = false,
  onEdit,
  onDelete,
  onOpenPerson,
  onGenerate,
  onComplete,
  onOpenFile,
  buildPacketFile,
  showDate = true,
}: {
  row: CaseloadAppointment;
  /** False under an agenda date heading, where the date would repeat. */
  showDate?: boolean;
  buildPacketFile: (appointment: Appointment, visit: ConsultationForm | null) => Promise<File>;
  canComplete: boolean;
  /** T589: edit and remove on the list itself. */
  canManage?: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
  onOpenPerson: (person: ChartPerson) => void;
  onGenerate: (appointment: Appointment, mode: "download" | "print") => Promise<PrintOutcome>;
  onComplete: (appointment: Appointment, file: File, comments: string) => Promise<void>;
  onOpenFile: (fileId: string) => Promise<void>;
}) {
  return (
    <article className="obligation-card appointment-card is-agenda">
      <header>
        <p className="appointment-time" title={row.timezone}>
          {showDate ? `${formatAppointmentDate(row.startsOn)} · ` : ""}
          {formatClock(row.startTime)}–{formatClock(row.endTime)}
        </p>
        <AppointmentStatusPill appointment={row} />
      </header>
      <h3>
        {row.consultant}
        {row.specialty ? <span className="appointment-specialty"> · {row.specialty}</span> : null}
      </h3>
      <p className="appointment-who">
        <button className="link-button" type="button" onClick={() => onOpenPerson(row)}>
          {row.individualName}
        </button>
        {` · ${row.siteName}`}
        {row.reason ? ` · ${row.reason}` : ""}
      </p>
      {row.visitAddress ? (
        <p className="appointment-address">
          <MapPin size={16} aria-hidden="true" /> Visit at {row.visitAddress}
        </p>
      ) : null}
      <AppointmentActions
        appointment={row}
        canManage={canManage}
        onEdit={onEdit}
        onDelete={onDelete}
        canComplete={canComplete}
        onGenerate={onGenerate}
        onComplete={onComplete}
        onOpenFile={onOpenFile}
        individualName={row.individualName}
        buildPacketFile={buildPacketFile}
      />
    </article>
  );
}

function AddAppointmentForm({
  individuals,
  defaultDate,
  pickedDay,
  dayPickCount,
  initial,
  overlapsFor,
  onCancel,
  onSave,
}: {
  individuals: LabelPerson[];
  defaultDate: string;
  /** The calendar's selected day; applied as the Date on each new pick. */
  pickedDay?: string | null;
  /** Changes on every calendar day click (create form only). */
  dayPickCount?: number;
  overlapsFor: (individualId: string, draft: AppointmentDraft) => AppointmentOverlaps;
  /** T589: editing an existing visit — the Individual is fixed. */
  initial?: { individualId: string; draft: AppointmentDraft };
  onCancel: () => void;
  onSave: (individualId: string, draft: AppointmentDraft) => Promise<void>;
}) {
  const editing = Boolean(initial);
  const [individualId, setIndividualId] = useState(initial?.individualId ?? "");
  // The address is exactly what the scheduler typed: nothing fills or
  // replaces it on save (T589 address override).
  const [draft, setDraft] = useState<AppointmentDraft>(
    initial?.draft ?? {
      startsOn: defaultDate,
      startTime: "09:00",
      endTime: "10:00",
      timezone: DEFAULT_APPOINTMENT_TIMEZONE,
      consultant: "",
      specialty: "",
      reason: "",
      visitAddress: "",
    },
  );
  // A calendar day clicked while this form is open becomes its Date.
  const [appliedPick, setAppliedPick] = useState(dayPickCount);
  if (appliedPick !== dayPickCount) {
    setAppliedPick(dayPickCount);
    if (pickedDay) setDraft((current) => ({ ...current, startsOn: pickedDay }));
  }
  const [busy, setBusy] = useState(false);
  // What it opened with, so Escape asks only when something was entered.
  const [opened] = useState(() => JSON.stringify([individualId, draft]));
  const zones = APPOINTMENT_TIMEZONES.includes(
    draft.timezone as (typeof APPOINTMENT_TIMEZONES)[number],
  )
    ? APPOINTMENT_TIMEZONES
    : ([draft.timezone, ...APPOINTMENT_TIMEZONES] as string[]);

  return (
    <OrderForm
      busy={busy}
      unsaved={JSON.stringify([individualId, draft]) !== opened}
      onClose={onCancel}
      className="renewal-upload appointment-form"
      onSubmit={async () => {
        if (!individualId) return;
        setBusy(true);
        try {
          await onSave(individualId, draft);
        } finally {
          setBusy(false);
        }
      }}
    >
      <strong>{editing ? "Change appointment" : "New appointment"}</strong>
      <label>
        Individual
        <select
          value={individualId}
          onChange={(e) => setIndividualId(e.target.value)}
          required
          disabled={editing}
        >
          <option value="">Choose an Individual</option>
          {individuals.map((person) => (
            <option key={person.id} value={person.id}>
              {personLabel(person, individuals)}
            </option>
          ))}
        </select>
      </label>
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
      <AppointmentOverlapWarning overlaps={overlapsFor(individualId, draft)} />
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
          placeholder="Optional"
        />
      </label>
      <AppointmentReminderFields
        value={draft.reminders}
        onChange={(reminders) => setDraft({ ...draft, reminders })}
      />
      <div className="chart-actions phone-form-actions clear-of-nav">
        <button className="button primary" type="submit" disabled={busy || !individualId} aria-busy={busy}>
          {busy ? "Saving…" : editing ? "Save changes" : "Save appointment"}
        </button>
        <button className="button" type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </OrderForm>
  );
}
