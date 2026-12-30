/**
 * The fillable consultation packet for one appointment. Staff, or the
 * provider's office on the staff member's device, fill in the visit:
 * reason, findings, orders and changes, medication changes, follow-up,
 * and the provider's signature and date. It saves to the appointment (a
 * draft can be finished later), and signing it:
 *   1. records the sign-off (final — the database refuses later edits),
 *   2. builds the packet PDF with the answers filled in, and
 *   3. stores that PDF on the Individual's chart and completes the
 *      appointment, the same way an uploaded scan does today.
 * The filled packet can be printed or downloaded at any point.
 *
 * How the provider signs (drawn / typed) and whether findings are required
 * are the agency's rules (Operator console · Rules · Health).
 */
import { useEffect, useMemo, useState } from "react";
import { Download, FilePenLine, Printer } from "lucide-react";
import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import { useData } from "../../data/DataProvider";
import { visitAheadText, visitIsAhead, type Appointment } from "../../data/appointments";
import {
  blankConsultationFields,
  consultationFieldsOf,
  signingGaps,
  type ConsultationForm,
  type ConsultationFormFields,
  type ConsultationFormStatus,
} from "../../data/consultationForms";
import { centralTodayIso } from "../../data/menuRecords";
import { printableDoneMessage, runPrintable } from "../../data/openFile";
import { useOperatingRules } from "../employeeHub/useOvertimeLines";
import SignaturePad from "../signatures/SignaturePad";
import { formatHealthDateTime } from "../../data/appointments";
import "../../components/printDownload.css";
import "./consultationForm.css";

export interface ConsultationPanelProps {
  appointment: Appointment;
  individualName: string;
  canFill: boolean;
  /** Build the packet PDF (filled when `visit` is given) as a File. */
  buildPacketFile: (appointment: Appointment, visit: ConsultationForm | null) => Promise<File>;
  /** Store the filled packet on the chart and complete the appointment. */
  onComplete: (appointment: Appointment, file: File, comments: string) => Promise<void>;
  onClose: () => void;
}

type FieldKey = "reasonForVisit" | "findings" | "ordersAndChanges" | "medicationChanges" | "comments";

const TEXT_FIELDS: { key: FieldKey; label: string; hint: string; rows: number }[] = [
  { key: "reasonForVisit", label: "Reason for visit", hint: "Why the Individual was seen.", rows: 2 },
  { key: "findings", label: "Findings / recommendations", hint: "What the provider found and recommends.", rows: 4 },
  { key: "ordersAndChanges", label: "Orders and changes", hint: "New orders, labs, therapies, diet or activity changes.", rows: 3 },
  { key: "medicationChanges", label: "Medication changes", hint: "Started, stopped, or changed — name, strength, and directions.", rows: 3 },
  { key: "comments", label: "Comments / notes", hint: "Anything else staff should know.", rows: 2 },
];

export default function ConsultationFormPanel({
  appointment,
  individualName,
  canFill,
  buildPacketFile,
  onComplete,
  onClose,
}: ConsultationPanelProps) {
  const { api, session, refresh } = useData();
  const rules = useOperatingRules(session);
  const [form, setForm] = useState<ConsultationForm | null>(null);
  const [fields, setFields] = useState<ConsultationFormFields>(() =>
    blankConsultationFields(appointment.reason),
  );
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [opening, setOpening] = useState(false);
  const [opened, setOpened] = useState("");
  const [openError, setOpenError] = useState("");

  useEffect(() => {
    let live = true;
    api
      .getConsultationForm(appointment.id)
      .then((saved) => {
        if (!live) return;
        setForm(saved);
        if (saved) setFields(consultationFieldsOf(saved));
        setLoaded(true);
      })
      .catch((err) => {
        if (!live) return;
        setError((err as Error).message);
        setLoaded(true);
      });
    return () => {
      live = false;
    };
  }, [api, appointment.id]);

  const signed = form?.status === "signed";
  const editable = canFill && !signed;
  // T797: signing completes the visit, so it waits for the visit's day.
  const ahead = editable && !appointment.completedAt && visitIsAhead(appointment);
  const aheadId = `consult-ahead-${appointment.id}`;
  const gaps = useMemo(() => signingGaps(fields, rules), [fields, rules]);
  const set = <K extends keyof ConsultationFormFields>(key: K, value: ConsultationFormFields[K]) =>
    setFields((prev) => ({ ...prev, [key]: value }));

  async function save(status: ConsultationFormStatus) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = await api.saveConsultationForm({
        ...fields,
        appointmentId: appointment.id,
        status,
      });
      setForm(saved);
      setFields(consultationFieldsOf(saved));
      if (status === "signed") {
        // The filled packet becomes the consultation form on the chart.
        if (!appointment.completedAt) {
          const file = await buildPacketFile(appointment, saved);
          await onComplete(
            appointment,
            file,
            saved.findings ? `Findings: ${saved.findings}`.slice(0, 500) : "",
          );
          setNotice("Signed. The filled packet is saved to the chart and the appointment is completed.");
        } else {
          // Nothing else reloads the workspace here: refresh so the chart
          // and the deadline timeline pick up a follow-up just recorded.
          await refresh?.().catch(() => undefined);
          setNotice("Signed and saved to the appointment.");
        }
      } else {
        setNotice("Draft saved. You can finish it later.");
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // X10: said beside the buttons, as on the appointment card; the form's own
  // lines are at the top of a long form, out of view from here.
  async function open(mode: "download" | "print") {
    setOpening(true);
    setOpened("");
    setOpenError("");
    try {
      const visit: ConsultationForm =
        form && signed
          ? form
          : ({ ...(form ?? {}), ...fields, status: "draft" } as ConsultationForm);
      const made = await runPrintable(mode, async () => {
        const file = await buildPacketFile(appointment, visit);
        return { name: file.name, blob: file };
      });
      if (made) setOpened(printableDoneMessage(mode, made.outcome));
    } catch (err) {
      setOpenError((err as Error).message);
    } finally {
      setOpening(false);
    }
  }

  return (
    <section
      className="consult-form"
      aria-labelledby={`consult-form-${appointment.id}`}
    >
      <header className="consult-form-head">
        <FilePenLine size={18} aria-hidden="true" />
        <div>
          <h4 id={`consult-form-${appointment.id}`}>Consultation packet — {individualName}</h4>
          <p className="stack-help">
            {appointment.consultant}
            {appointment.specialty ? ` · ${appointment.specialty}` : ""} ·{" "}
            {signed ? "Signed" : form ? "Draft" : "Not started"}
          </p>
        </div>
      </header>

      {!loaded && <p className="stack-help">Loading the form…</p>}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="consult-form-notice" role="status">
          {notice}
        </p>
      )}

      {loaded && (
        <form
          className="consult-form-body"
          onSubmit={(event) => {
            event.preventDefault();
            void save("signed");
          }}
        >
          {TEXT_FIELDS.map((field) => (
            <label key={field.key} className="consult-field">
              <span className="consult-label">
                {field.label}
                {field.key === "findings" && rules.consultationRequireFindings && !signed ? (
                  <em> · needed to sign</em>
                ) : null}
              </span>
              <span className="consult-hint">{field.hint}</span>
              <textarea
                rows={field.rows}
                value={fields[field.key]}
                readOnly={!editable}
                onChange={(event) => set(field.key, event.target.value)}
              />
            </label>
          ))}

          <fieldset className="consult-field consult-followup" disabled={!editable}>
            <legend className="consult-label">Follow-up required?</legend>
            <RadioGroup
              className="answer-segment"
              aria-label="Follow-up required"
              value={fields.followUpRequired === null ? null : fields.followUpRequired ? "yes" : "no"}
              disabled={!editable}
              onValueChange={(value) => {
                if (!value) return;
                set("followUpRequired", value === "yes");
                if (value === "no") set("followUpDate", null);
              }}
            >
              {(["yes", "no"] as const).map((value) => (
                <Radio
                  key={value}
                  value={value}
                  className={({ checked }) => (checked ? "answer-option selected" : "answer-option")}
                >
                  {value === "yes" ? "Yes" : "No"}
                </Radio>
              ))}
            </RadioGroup>
            {fields.followUpRequired && (
              <div className="consult-row">
                <label className="consult-field">
                  <span className="consult-label">Follow-up date</span>
                  <input
                    type="date"
                    value={fields.followUpDate ?? ""}
                    readOnly={!editable}
                    onChange={(event) => set("followUpDate", event.target.value || null)}
                  />
                </label>
                <label className="consult-field consult-grow">
                  <span className="consult-label">Follow-up details</span>
                  <input
                    value={fields.followUpDetails}
                    readOnly={!editable}
                    placeholder="Who, where, what to bring"
                    onChange={(event) => set("followUpDetails", event.target.value)}
                  />
                </label>
              </div>
            )}
          </fieldset>

          <fieldset className="consult-field consult-signoff" disabled={!editable}>
            <legend className="consult-label">Provider sign-off</legend>
            <div className="consult-row">
              <label className="consult-field consult-grow">
                <span className="consult-label">Provider name</span>
                <input
                  value={fields.providerName}
                  readOnly={!editable}
                  autoComplete="off"
                  placeholder={appointment.consultant}
                  onChange={(event) => set("providerName", event.target.value)}
                />
              </label>
              <label className="consult-field">
                <span className="consult-label">Date</span>
                <input
                  type="date"
                  value={fields.signedOn ?? ""}
                  readOnly={!editable}
                  onChange={(event) => set("signedOn", event.target.value || null)}
                />
              </label>
            </div>
            {signed && fields.providerSignature ? (
              <img
                className="consult-signature-image"
                src={fields.providerSignature}
                alt={`Signature of ${fields.providerName}`}
              />
            ) : null}
            {editable && rules.consultationSignature === "drawn" && (
              <div className="consult-pad">
                <SignaturePad
                  label="Provider signs here"
                  minHeight={130}
                  onChange={(dataUrl) => set("providerSignature", dataUrl)}
                />
              </div>
            )}
            {editable && rules.consultationSignature === "typed" && (
              <p className="stack-help">
                Your agency accepts the provider’s printed name as their signature.
              </p>
            )}
          </fieldset>

          {signed && form ? (
            <p className="health-stamp">
              Signed by {form.providerName} · sign-off recorded by {form.signedByName}
              {form.signedAt ? ` · ${formatHealthDateTime(form.signedAt)}` : ""}
            </p>
          ) : form ? (
            <p className="health-stamp">
              Started by {form.filledByName}
              {form.updatedAt ? ` · last saved ${formatHealthDateTime(form.updatedAt)}` : ""}
            </p>
          ) : null}

          {editable && gaps.length > 0 && (
            <p className="consult-gaps">Before signing, add: {gaps.join(", ")}.</p>
          )}

          {ahead && (
            <p className="consult-gaps" id={aheadId}>{visitAheadText(appointment)} You can save a draft now.</p>
          )}

          <div className="chart-actions consult-actions">
            {editable && (
              <>
                <button
                  className="button primary"
                  type="submit"
                  disabled={busy || ahead || gaps.length > 0}
                  aria-describedby={ahead ? aheadId : undefined}
                >
                  Sign and save to chart
                </button>
                <button
                  className="button"
                  type="button"
                  disabled={busy}
                  onClick={() => void save("draft")}
                >
                  Save draft
                </button>
              </>
            )}
            {editable && !fields.signedOn && (
              <button
                className="button"
                type="button"
                onClick={() => set("signedOn", centralTodayIso())}
              >
                Date it today
              </button>
            )}
            <button className="button" type="button" disabled={opening} onClick={() => void open("print")}>
              <Printer size={16} aria-hidden="true" /> Print filled
            </button>
            <button className="button" type="button" disabled={opening} onClick={() => void open("download")}>
              <Download size={16} aria-hidden="true" /> Download filled
            </button>
            {opened && <span className="print-download-note" role="status">{opened}</span>}
            {openError && <span className="print-download-note" role="alert">{openError}</span>}
            <button className="button" type="button" onClick={onClose}>
              Close
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
