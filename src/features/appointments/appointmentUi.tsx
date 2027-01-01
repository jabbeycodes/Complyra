import { useState } from "react";
import { CalendarClock, CalendarDays, Download, FilePenLine, Pencil, Printer, Trash2, TriangleAlert, Upload } from "lucide-react";
import ConsultationFormPanel from "./ConsultationFormPanel";
import { AppointmentReminderLine } from "./AppointmentReminders";
import type { ConsultationForm } from "../../data/consultationForms";
import { confirmDialog } from "../../components/ConfirmDialog";
import { printableDoneMessage, type PrintOutcome } from "../../data/openFile";
import "../../components/printDownload.css";
import {
  appointmentStatus,
  appointmentStatusLabel,
  completedBeforeVisit,
  formatAppointmentWhen,
  formatCompletedBy,
  formatLoggedBy,
  formatRemovedBy,
  formatUpdatedBy,
  isAppointmentRemoved,
  visitAheadText,
  visitIsAhead,
  type Appointment,
} from "../../data/appointments";

export function WhoWhen({
  stamp,
}: {
  stamp: {
    createdByName: string;
    createdAt: string;
    updatedByName: string;
    updatedAt: string;
    deletedByName?: string;
    deletedAt?: string | null;
    completedByName?: string;
    completedAt?: string | null;
  };
}) {
  return (
    <>
      {stamp.createdByName && stamp.createdAt ? (
        <p className="health-stamp">{formatLoggedBy(stamp.createdByName, stamp.createdAt)}</p>
      ) : null}
      {stamp.updatedByName &&
      stamp.updatedAt &&
      stamp.updatedAt !== stamp.createdAt &&
      stamp.updatedAt !== stamp.completedAt ? (
        <p className="health-stamp">{formatUpdatedBy(stamp.updatedByName, stamp.updatedAt)}</p>
      ) : null}
      {stamp.completedAt && stamp.completedByName ? (
        <p className="health-stamp">{formatCompletedBy(stamp.completedByName, stamp.completedAt)}</p>
      ) : null}
      {stamp.deletedAt && stamp.deletedByName ? (
        <p className="health-stamp">{formatRemovedBy(stamp.deletedByName, stamp.deletedAt)}</p>
      ) : null}
    </>
  );
}

export function AppointmentStatusPill({ appointment }: { appointment: Appointment }) {
  const removed = isAppointmentRemoved(appointment);
  const status = appointmentStatus(appointment);
  // T845: completed before its own date is a record to check, not a finished visit.
  const early = !removed && completedBeforeVisit(appointment);
  const label = removed ? "Removed" : early ? "Completed early" : appointmentStatusLabel(status);
  const tone = removed ? "overdue" : status === "completed" && !early ? "current" : "due_soon";
  const Icon = early ? TriangleAlert : CalendarDays;
  return (
    <span className={`kind-pill renewal ${tone}`}>
      <Icon size={12} aria-hidden="true" /> {label}
    </span>
  );
}

/** The visit's Edit button, where focus goes back when its form closes. */
export const editButtonId = (appointmentId: string) => `appointment-edit-${appointmentId}`;

export function AppointmentActions({
  appointment,
  canManage,
  canComplete,
  onGenerate,
  onComplete,
  onOpenFile,
  onEdit,
  onDelete,
  individualName = "",
  buildPacketFile,
}: {
  appointment: Appointment;
  canManage: boolean;
  canComplete: boolean;
  individualName?: string;
  /** When given, the packet can be filled in the app (fillable packet). */
  buildPacketFile?: (appointment: Appointment, visit: ConsultationForm | null) => Promise<File>;
  onGenerate: (appointment: Appointment, mode: "download" | "print") => Promise<PrintOutcome>;
  onComplete: (appointment: Appointment, file: File, comments: string) => Promise<void>;
  onOpenFile: (fileId: string) => Promise<void>;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const removed = isAppointmentRemoved(appointment);
  const completed = Boolean(appointment.completedAt);
  // T797: a visit is completed from its own day on, never before it.
  const ahead = !removed && !completed && canComplete && visitIsAhead(appointment);
  const aheadId = `appointment-ahead-${appointment.id}`;
  const [completing, setCompleting] = useState(false);
  const [filling, setFilling] = useState(false);
  const [generating, setGenerating] = useState<"download" | "print" | null>(null);

  const [generated, setGenerated] = useState("");
  const [generateError, setGenerateError] = useState("");

  // X10: generating used to give no sign of life: success was silent and a
  // failure landed in a banner at the top of the page, out of view. Say what
  // happened beside the buttons, in the words every printable uses.
  async function generate(mode: "download" | "print") {
    if (generating) return;
    setGenerating(mode);
    setGenerated("");
    setGenerateError("");
    try {
      setGenerated(printableDoneMessage(mode, await onGenerate(appointment, mode)));
    } catch (err) {
      setGenerateError(
        err instanceof Error && err.message ? err.message : "The consultation packet could not be made. Try again.",
      );
    } finally {
      setGenerating(null);
    }
  }

  return (
    <>
      {!removed && !completed && <AppointmentReminderLine reminders={appointment.reminders} />}
      {appointment.visitComments ? <p>{appointment.visitComments}</p> : null}
      <WhoWhen stamp={appointment} />
      {!removed && completedBeforeVisit(appointment) && (
        <p className="appointment-day-note is-warning">
          <TriangleAlert size={16} aria-hidden="true" /> Completed before the visit date. Check the date.
        </p>
      )}
      {ahead && !filling && (
        <p className="appointment-day-note" id={aheadId}>
          <CalendarClock size={16} aria-hidden="true" /> {visitAheadText(appointment)}
        </p>
      )}
      {filling && buildPacketFile && !removed ? (
        <ConsultationFormPanel
          appointment={appointment}
          individualName={individualName}
          canFill={canComplete}
          buildPacketFile={buildPacketFile}
          onComplete={onComplete}
          onClose={() => setFilling(false)}
        />
      ) : completing && !removed && !completed && !ahead ? (
        <CompleteForm
          onCancel={() => setCompleting(false)}
          onSave={async (file, comments) => {
            await onComplete(appointment, file, comments);
            setCompleting(false);
          }}
        />
      ) : (
        <div className="chart-actions">
          {!removed && (
            <>
              <button
                className="button"
                type="button"
                disabled={generating !== null}
                aria-busy={generating === "download"}
                onClick={() => void generate("download")}
              >
                <Download size={16} />{" "}
                {generating === "download" ? "Generating packet…" : "Generate consultation packet"}
              </button>
              <button
                className="button"
                type="button"
                disabled={generating !== null}
                aria-busy={generating === "print"}
                onClick={() => void generate("print")}
              >
                <Printer size={16} /> {generating === "print" ? "Generating packet…" : "Print packet"}
              </button>
              {generated && <span className="print-download-note" role="status">{generated}</span>}
              {generateError && <span className="print-download-note" role="alert">{generateError}</span>}
            </>
          )}
          {!removed && buildPacketFile && (
            <button
              className={completed ? "button" : "button primary"}
              type="button"
              onClick={() => setFilling(true)}
            >
              <FilePenLine size={16} /> {completed ? "Open filled packet" : "Fill in packet"}
            </button>
          )}
          {!removed && completed && appointment.consultationFileId ? (
            <button
              className="button"
              type="button"
              onClick={() => onOpenFile(appointment.consultationFileId!)}
            >
              <Download size={16} /> Open consultation form
            </button>
          ) : null}
          {!removed && !completed && canComplete && (
            <button
              className={buildPacketFile ? "button" : "button primary"}
              type="button"
              disabled={ahead}
              aria-describedby={ahead ? aheadId : undefined}
              onClick={() => setCompleting(true)}
            >
              <Upload size={16} /> Upload consultation form
            </button>
          )}
          {canManage && !removed && onEdit && (
            <button id={editButtonId(appointment.id)} className="button" type="button" onClick={onEdit}>
              <Pencil size={16} /> Edit
            </button>
          )}
          {canManage && !removed && onDelete && (
            <button
              className="button"
              type="button"
              onClick={async () => {
                if (
                  await confirmDialog({
                    title: "Remove this appointment?",
                    body: "It stays on the chart as removed.",
                  })
                ) {
                  onDelete();
                }
              }}
            >
              <Trash2 size={16} /> Remove
            </button>
          )}
        </div>
      )}
    </>
  );
}

function CompleteForm({
  onSave,
  onCancel,
}: {
  onSave: (file: File, comments: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [comments, setComments] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <form
      className="renewal-upload appointment-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!file) return;
        setBusy(true);
        try {
          await onSave(file, comments);
        } finally {
          setBusy(false);
        }
      }}
    >
      <strong>After the visit</strong>
      <p className="stack-help">
        Uploading the consultation form marks this appointment completed.
      </p>
      <label htmlFor="consultation-form-file">
        Consultation form
        <input
          id="consultation-form-file"
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
          required
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      </label>
      <label htmlFor="consultation-comments">
        Comments
        <textarea
          id="consultation-comments"
          value={comments}
          onChange={(e) => setComments(e.target.value)}
          placeholder="Optional notes from the visit"
          rows={3}
        />
      </label>
      <div className="chart-actions phone-form-actions clear-of-nav">
        <button className="button primary" type="submit" disabled={busy || !file}>
          Upload and complete
        </button>
        <button className="button" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
