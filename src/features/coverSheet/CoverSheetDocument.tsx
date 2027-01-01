import { useEffect, useState, type ReactNode } from "react";
import {
  CheckCircle2, CircleDashed, CircleDot, Eye, EyeOff, FileSignature, Lock, LockOpen, ShieldCheck, UserRound,
  UsersRound, type LucideIcon,
} from "lucide-react";
import {
  COVER_SHEET_STATES, COVER_SHEET_STATE_LABELS, EMPLOYMENT_TYPES, coverSheetStateIndex, employmentTypeLabel,
  formatRevealedValue, money, shortDate, type CoverSheetDocument as Doc, type CoverSheetManagerOption,
  type CoverSheetRevealField, type CoverSheetState,
} from "./coverSheet";
import { personLabel } from "../../components/personLabel";
import { roleLabel } from "../../data/status";

/** Two managers with one name also show their role. */
function managerLabel(manager: CoverSheetManagerOption, managers: readonly CoverSheetManagerOption[]): string {
  const row = (m: CoverSheetManagerOption) => ({ id: m.id, name: m.name ?? "Unnamed manager", role: roleLabel(m.roleKey) });
  return personLabel(row(manager), managers.map(row));
}

export type CoverSheetAudience = "hr" | "manager" | "candidate";
export type CoverSheetDraft = Record<string, string>;

/** Status is always icon + text. */
export function CoverSheetStateChip({ state }: { state: CoverSheetState }) {
  const Icon: LucideIcon = state === "complete" ? CheckCircle2 : state === "created" ? CircleDashed : CircleDot;
  return (
    <span className={`cover-chip cover-chip-${state}`}>
      <Icon size={16} aria-hidden="true" /> {COVER_SHEET_STATE_LABELS[state]}
    </span>
  );
}

/** The five steps, each marked done / current / ahead in words as well as icons. */
export function CoverSheetLadder({ state }: { state: CoverSheetState }) {
  const at = coverSheetStateIndex(state);
  return (
    <ol className="cover-ladder" aria-label="Cover sheet progress">
      {COVER_SHEET_STATES.map((step, index) => {
        const status = index < at || state === "complete" ? "done" : index === at ? "current" : "ahead";
        const Icon = status === "done" ? CheckCircle2 : status === "current" ? CircleDot : CircleDashed;
        return (
          <li key={step} className={`cover-ladder-step cover-ladder-${status}`}>
            <Icon size={18} aria-hidden="true" />
            <span>{COVER_SHEET_STATE_LABELS[step]}</span>
            <span className="cover-sr">{status === "done" ? " (done)" : status === "current" ? " (current step)" : " (not yet)"}</span>
          </li>
        );
      })}
    </ol>
  );
}

function SectionStatus({ locked, open, waiting }: { locked: boolean; open: boolean; waiting: string }) {
  if (locked) return <span className="cover-section-status cover-locked"><Lock size={16} aria-hidden="true" /> Submitted and locked</span>;
  if (open) return <span className="cover-section-status cover-open"><LockOpen size={16} aria-hidden="true" /> Open for {waiting}</span>;
  return <span className="cover-section-status cover-waiting"><CircleDashed size={16} aria-hidden="true" /> Not started</span>;
}

function Value({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="cover-value">
      <dt>{label}</dt>
      <dd>{value || <span className="cover-empty">Not entered</span>}{hint && <span className="cover-hint"> {hint}</span>}</dd>
    </div>
  );
}

function Field({
  label, name, draft, onDraft, type = "text", multiline, maxLength, list, required = true,
}: {
  label: string; name: string; draft: CoverSheetDraft; onDraft: (key: string, value: string) => void;
  type?: string; multiline?: boolean; maxLength?: number; list?: string; required?: boolean;
}) {
  const id = `cover-${name}`;
  return (
    <div className="cover-field">
      <label htmlFor={id}>{label}{required && <span className="cover-required"> Required</span>}</label>
      {multiline
        ? <textarea id={id} value={draft[name] ?? ""} maxLength={maxLength} rows={3}
            onChange={(event) => onDraft(name, event.target.value)} />
        : <input id={id} type={type} value={draft[name] ?? ""} maxLength={maxLength} list={list}
            step={type === "number" ? "0.01" : undefined} min={type === "number" ? "0.01" : undefined}
            inputMode={type === "number" ? "decimal" : undefined}
            onChange={(event) => onDraft(name, event.target.value)} />}
    </div>
  );
}

/** A revealed value goes back to masked on its own after this long. */
export const REVEAL_HIDE_AFTER_MS = 60_000;

const REVEAL_NAMES: Record<CoverSheetRevealField, string> = {
  ssn: "Social Security number",
  dob: "date of birth",
  dl_number: "driver’s license number",
};

/**
 * T425 / D58 — a protected value, masked, with the eye control when the
 * viewer may reveal. Presentational: `revealed` is the full value or null.
 * The full value is rendered ONLY on screen (`cover-reveal-screen`); the
 * masked value is what prints (`cover-reveal-print`) — the print stylesheet
 * swaps them, so even a browser print of a revealed screen stays masked.
 */
export function ProtectedValueView({
  field, masked, revealed, prefix, canReveal, pending = false, error = "", onToggle = () => undefined,
}: {
  field: CoverSheetRevealField;
  masked: string | null | undefined;
  revealed: string | null;
  prefix?: string | null;
  canReveal: boolean;
  pending?: boolean;
  error?: string;
  onToggle?: () => void;
}) {
  const maskedText = [prefix, masked].filter(Boolean).join(" ");
  if (!masked) return <span className="cover-empty">Not entered</span>;
  if (!canReveal) return <>{maskedText}</>;
  const shown = revealed !== null;
  const name = REVEAL_NAMES[field];
  return (
    <span className="cover-reveal">
      {shown ? (
        <>
          <span className="cover-reveal-screen" aria-live="polite">
            {[prefix, formatRevealedValue(field, revealed)].filter(Boolean).join(" ")}
          </span>
          <span className="cover-reveal-print" aria-hidden="true">{maskedText}</span>
        </>
      ) : (
        <span>{maskedText}</span>
      )}
      <button type="button" className="cover-reveal-toggle" aria-pressed={shown} disabled={pending}
        aria-label={shown ? `Hide the full ${name}` : `Show the full ${name} (logged)`}
        title={shown ? `Hide the full ${name}` : `Show the full ${name}. Every reveal is logged.`}
        onClick={onToggle}>
        {shown ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
      </button>
      {error && <span className="cover-reveal-error" role="alert">{error}</span>}
    </span>
  );
}

/** The stateful eye control: asks the data layer for ONE value, holds it only in memory, re-masks. */
function ProtectedValue({ field, masked, prefix, onReveal }: {
  field: CoverSheetRevealField;
  masked: string | null | undefined;
  prefix?: string | null;
  onReveal?: (field: CoverSheetRevealField) => Promise<string | null>;
}) {
  const [revealed, setRevealed] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (revealed === null) return;
    const timer = setTimeout(() => setRevealed(null), REVEAL_HIDE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [revealed]);
  async function toggle() {
    if (revealed !== null) {
      setRevealed(null);
      return;
    }
    if (!onReveal) return;
    setPending(true);
    setError("");
    try {
      const value = await onReveal(field);
      setRevealed(value);
      if (value === null) setError("Nothing on file to reveal.");
    } catch (failure) {
      // The data layer's own message (permission / availability); never a value.
      setError(failure instanceof Error ? failure.message : "Could not reveal this value.");
    } finally {
      setPending(false);
    }
  }
  return (
    <ProtectedValueView field={field} masked={masked} prefix={prefix} revealed={revealed}
      canReveal={Boolean(onReveal)} pending={pending} error={error} onToggle={() => void toggle()} />
  );
}

export interface CoverSheetDocumentProps {
  doc: Doc;
  audience: CoverSheetAudience;
  /** The section this viewer may edit right now (the data layer decides; the UI follows). */
  editing?: 1 | 2 | null;
  draft?: CoverSheetDraft;
  onDraft?: (key: string, value: string) => void;
  managers?: CoverSheetManagerOption[];
  locationSuggestions?: string[];
  /** HR's start-date control, shown in every state (the start-date exception). */
  startDateSlot?: ReactNode;
  /** Rendered inside Section 3 (the candidate's form, HR's link controls). */
  section3Slot?: ReactNode;
  /** Rendered under each section heading for HR (reopen controls). */
  sectionActions?: (section: 1 | 2 | 3) => ReactNode;
  /**
   * T425 / D58: passed ONLY for a viewer holding hr.reveal_cover_sheet_values
   * (any seat — T451: the permission, not the HR role, is the authority).
   * Renders the eye control on each masked protected value; the callback asks
   * the data layer (public.cover_sheet_reveal) for one value. Revealed values
   * live in this view's memory only — never in `doc`, so the printable, which
   * renders from `doc`, stays masked.
   */
  onReveal?: (field: CoverSheetRevealField) => Promise<string | null>;
}

/**
 * The whole document, as one sheet with three sections. Every party sees all
 * three; only the section passed in `editing` renders inputs. Section 3's
 * protected values render masked for HR (and for a hiring manager who holds
 * hr.reveal_cover_sheet_values — T451) and as "Protected — HR only" for
 * everyone else.
 */
export default function CoverSheetDocumentView({
  doc, audience, editing = null, draft = {}, onDraft = () => undefined, managers = [], locationSuggestions = [],
  startDateSlot, section3Slot, sectionActions, onReveal,
}: CoverSheetDocumentProps) {
  const s1 = doc.section1;
  const s2 = doc.section2;
  const s3 = doc.section3;
  // T451: masked values (and so the eye control) render for HR, and for a
  // hiring manager ONLY when the data layer sent them — it does that solely
  // for a current holder of hr.reveal_cover_sheet_values (role default or an
  // active per-person grant). The candidate never gets the control.
  const valuesShown = audience === "hr" || (audience === "manager" && s3.protected === false);
  const protectedText = valuesShown ? null : "Protected — HR only";
  const reveal = valuesShown ? onReveal : undefined;
  return (
    <article className="cover-doc" aria-label="Applicant cover sheet and background authorization">
      <header className="cover-doc-head">
        <div>
          <p className="cover-eyebrow">{doc.agencyName}</p>
          <h2>Applicant cover sheet &amp; background authorization</h2>
          <p className="cover-sub">{doc.candidateName}{doc.position ? ` · ${doc.position}` : ""}</p>
        </div>
        <CoverSheetStateChip state={doc.state} />
      </header>
      <CoverSheetLadder state={doc.state} />

      <section className="cover-section" aria-labelledby="cover-s1">
        <div className="cover-section-head">
          <h3 id="cover-s1"><span className="cover-section-icon"><UsersRound size={18} aria-hidden="true" /></span>Section 1 · HR prefill</h3>
          <SectionStatus locked={s1.locked} open={doc.state === "created"} waiting="HR" />
        </div>
        {sectionActions?.(1)}
        {editing === 1 ? (
          <div className="cover-grid">
            <Field label="Rate of pay ($)" name="rateOfPay" type="number" draft={draft} onDraft={onDraft} />
            <Field label="Work location (house name or day program)" name="workLocation" draft={draft} onDraft={onDraft}
              maxLength={200} list="cover-location-suggestions" />
            <datalist id="cover-location-suggestions">
              {locationSuggestions.map((name) => <option key={name} value={name} />)}
            </datalist>
            <Field label="Schedule details (days and hours, e.g. M-F 4PM-12AM)" name="scheduleDetails" draft={draft}
              onDraft={onDraft} multiline maxLength={500} />
            <fieldset className="cover-field cover-choices">
              <legend>Employment type<span className="cover-required"> Required</span></legend>
              {EMPLOYMENT_TYPES.map((t) => (
                <label key={t.value} className="cover-choice">
                  <input type="radio" name="cover-employment" value={t.value} checked={draft.employmentType === t.value}
                    onChange={() => onDraft("employmentType", t.value)} />
                  <span>{t.label}</span>
                </label>
              ))}
            </fieldset>
            <Field label="Start date" name="startDate" type="date" draft={draft} onDraft={onDraft} />
            <div className="cover-field">
              <label htmlFor="cover-managerId">Hiring manager (completes Section 2)<span className="cover-required"> Required</span></label>
              <select id="cover-managerId" value={draft.managerId ?? ""} onChange={(event) => onDraft("managerId", event.target.value)}>
                <option value="">Choose a house manager or program manager</option>
                {managers.map((m) => <option key={m.id} value={m.id}>{managerLabel(m, managers)}</option>)}
              </select>
            </div>
          </div>
        ) : (
          <dl className="cover-values">
            <Value label="Rate of pay" value={s1.rateOfPay !== null && s1.rateOfPay !== "" ? `$${money(s1.rateOfPay)}` : ""} />
            <Value label="Work location" value={s1.workLocation} />
            <Value label="Schedule details" value={s1.scheduleDetails} />
            <Value label="Employment type" value={employmentTypeLabel(s1.employmentType)} />
            <Value label="Start date" value={shortDate(s1.startDate)}
              hint={audience === "candidate" ? "HR will contact you for scheduling." : undefined} />
            <Value label="Hiring manager" value={s1.managerName} />
          </dl>
        )}
        {startDateSlot}
      </section>

      <section className="cover-section" aria-labelledby="cover-s2">
        <div className="cover-section-head">
          <h3 id="cover-s2"><span className="cover-section-icon"><UserRound size={18} aria-hidden="true" /></span>Section 2 · Hiring manager</h3>
          <SectionStatus locked={s2.locked} open={doc.state === "hr_prefilled"} waiting="the hiring manager" />
        </div>
        {sectionActions?.(2)}
        {editing === 2 ? (
          <div className="cover-grid">
            <Field label="Hiring DPM / House Manager name" name="hiringManagerName" draft={draft} onDraft={onDraft} maxLength={200} />
            <Field label="Interview date" name="interviewDate" type="date" draft={draft} onDraft={onDraft} />
            <p className="cover-attest">Applicant met with individuals supported at the location and on the date below.</p>
            <Field label="Met individuals supported at" name="metIndividualsAt" draft={draft} onDraft={onDraft} maxLength={200} />
            <Field label="On" name="metIndividualsOn" type="date" draft={draft} onDraft={onDraft} />
          </div>
        ) : (
          <dl className="cover-values">
            <Value label="Hiring DPM / House Manager" value={s2.hiringManagerName} />
            <Value label="Interview date" value={shortDate(s2.interviewDate)} />
            <Value label="Applicant met with individuals supported"
              value={s2.metIndividualsAt ? `at ${s2.metIndividualsAt}${s2.metIndividualsOn ? ` on ${shortDate(s2.metIndividualsOn)}` : ""}` : ""} />
          </dl>
        )}
      </section>

      <section className="cover-section" aria-labelledby="cover-s3">
        <div className="cover-section-head">
          <h3 id="cover-s3"><span className="cover-section-icon"><FileSignature size={18} aria-hidden="true" /></span>Section 3 · Background check disclosure and authorization</h3>
          <SectionStatus locked={s3.locked} open={doc.state === "manager_completed"} waiting="the candidate" />
        </div>
        {sectionActions?.(3)}
        <details className="cover-disclosure" open={audience === "candidate" && !s3.signed}>
          <summary>{doc.disclosure.title} <span className="cover-hint">({doc.disclosure.versionLabel})</span></summary>
          {doc.disclosure.paragraphs.map((p, i) => <p key={i}>{p}</p>)}
        </details>
        {section3Slot}
        {(s3.signed || audience !== "candidate") && (
          <dl className="cover-values">
            <Value label="Legal name" value={[s3.firstName, s3.middleName, s3.lastName].filter(Boolean).join(" ")} />
            <Value label="Maiden / other names" value={s3.otherNames} />
            {audience !== "manager" && <Value label="Address" value={[s3.address, s3.cityStateZip].filter(Boolean).join(", ")} />}
            <Value label="Social Security number" value={protectedText ?? (s3.ssnMasked &&
              <ProtectedValue key={`${doc.id}-ssn`} field="ssn" masked={s3.ssnMasked} onReveal={reveal} />)} />
            <Value label="Date of birth" value={protectedText ?? (s3.dobMasked &&
              <ProtectedValue key={`${doc.id}-dob`} field="dob" masked={s3.dobMasked} onReveal={reveal} />)} />
            <Value label="Driver’s license" value={protectedText ?? (s3.dlNumberMasked
              ? <ProtectedValue key={`${doc.id}-dl`} field="dl_number" masked={s3.dlNumberMasked} prefix={s3.dlState}
                  onReveal={reveal} />
              : s3.dlState)} />
            <Value label="Signature"
              value={s3.signed
                ? <span className="cover-signed"><ShieldCheck size={16} aria-hidden="true" /> Signed {shortDate(s3.signedOn)}
                  {audience === "hr" && s3.sealValid === true ? " · seal verified" : ""}
                  {audience === "hr" && s3.sealValid === false ? " · seal does not match the stored record" : ""}</span>
                : ""} />
          </dl>
        )}
        {audience === "hr" && s3.signaturePng && (
          <img className="cover-signature" src={s3.signaturePng} alt="Candidate signature" />
        )}
      </section>
    </article>
  );
}
