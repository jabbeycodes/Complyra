import { useEffect, useState, type ReactNode } from "react";
import {
  BriefcaseBusiness, CircleAlert, CircleCheck, FileText, FileUp, LifeBuoy,
  LoaderCircle, Lock, PenLine, ShieldCheck, UserRound, type LucideIcon,
} from "lucide-react";
import SignaturePad from "../signatures/SignaturePad";
import { ComplyRerWordmark } from "../../brand/ComplyrerBrand";
import {
  collectUploads, DEAD_LINK_HELP, DEAD_LINK_MESSAGE, I9_CHOICE_COPY, INCOMPLETE_LINK_HELP, INCOMPLETE_LINK_MESSAGE, I9_MISSING_MESSAGE, I9_UPLOAD_KEYS, i9ChoiceLabels, intakeFields, INVITED_NOTE, invitedValues, uploadGroups,
  uploadMessages, UPLOAD_ACCEPT, UPLOAD_RULES, type Answers, type FieldKey, type I9Choice, type PublicIntake,
} from "./intake";
import "./candidateIntake.css";

type IntakeField = typeof intakeFields[number];

const firstUploadKey = intakeFields.find((field) => "upload" in field)?.key;

// Plain-language server messages the applicant can act on; anything else gets the generic line.
const applicantMessages = new Set<string>([...Object.values(uploadMessages), I9_MISSING_MESSAGE]);

/* Presentational grouping only. Each section opens at the field named here
 * and runs until the next section's first field, so the rendered order is
 * always exactly the order of `intakeFields`. */
const sectionStarts: Partial<Record<FieldKey, { title: string; icon: LucideIcon }>> = {
  name: { title: "Personal details", icon: UserRound },
  position: { title: "Experience and availability", icon: BriefcaseBusiness },
  emergency_name: { title: "Emergency contacts and references", icon: LifeBuoy },
  resume: { title: "Documents", icon: FileUp },
  consent: { title: "Consent and signature", icon: PenLine },
};

const intakeSections = intakeFields.reduce<{ title: string; icon: LucideIcon; fields: IntakeField[] }[]>(
  (sections, field) => {
    const start = sectionStarts[field.key];
    if (start || !sections.length) sections.push({ title: start?.title ?? "", icon: start?.icon ?? UserRound, fields: [] });
    sections[sections.length - 1].fields.push(field);
    return sections;
  },
  [],
);

function ModeTag({ required }: { required: boolean }) {
  return <span className={required ? "applicant-tag applicant-tag-required" : "applicant-tag"}>{required ? "Required" : "Optional"}</span>;
}

function StatusPanel({ tone, role, children }: { tone: "good" | "missing" | "quiet"; role: "alert" | "status"; children: ReactNode }) {
  const Icon = tone === "good" ? CircleCheck : tone === "missing" ? CircleAlert : LoaderCircle;
  return (
    <div className={`applicant-status applicant-status-${tone} cr-open`} role={role}>
      <Icon size={20} aria-hidden="true" className={tone === "quiet" ? "applicant-spin" : undefined} />
      <p>{children}</p>
    </div>
  );
}

async function requestIntake(token: string, answers?: Answers) {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Candidate intake is unavailable.");
  const response = await fetch(`${url}/rest/v1/rpc/candidate_intake_public`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: key },
    body: JSON.stringify({ p_token: token, p_answers: answers }),
    cache: "no-store",
    referrerPolicy: "no-referrer",
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    const message = typeof failure?.message === "string" ? failure.message : "";
    throw new Error(applicantMessages.has(message) ? message : "Check the required fields and try again.");
  }
  const data = await response.json();
  if (!data) throw new Error(DEAD_LINK_MESSAGE);
  return data;
}

/** What to do next when the link itself is the problem. */
const linkHelp: Record<string, string> = {
  [DEAD_LINK_MESSAGE]: DEAD_LINK_HELP,
  [INCOMPLETE_LINK_MESSAGE]: INCOMPLETE_LINK_HELP,
};

/**
 * The public page behind every candidate link. `token` is empty when the
 * address is a candidate link whose token is missing or cut short: the page
 * says so and asks the server nothing (T13).
 */
export default function PublicCandidateIntake({ token }: { token: string }) {
  const [intake, setIntake] = useState<PublicIntake | null>(null);
  const [error, setError] = useState(token ? "" : INCOMPLETE_LINK_MESSAGE);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [signature, setSignature] = useState<string | null>(null);
  const [logo, setLogo] = useState<string | null>(null);
  const [i9Choice, setI9Choice] = useState<I9Choice | null>(null);

  useEffect(() => {
    if (!token) return;
    let mounted = true;
    requestIntake(token).then(
      (data) => { if (mounted) setIntake(data); },
      (failure: Error) => { if (mounted) setError(failure.message); },
    );
    return () => { mounted = false; };
  }, [token]);

  useEffect(() => {
    if (!intake) return;
    const url = import.meta.env.VITE_SUPABASE_URL;
    const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
    if (!url || !key) return;
    const controller = new AbortController();
    fetch(`${url}/functions/v1/candidate-branding`, {
      method: "POST", headers: { "Content-Type": "application/json", apikey: key },
      referrerPolicy: "no-referrer", body: JSON.stringify({ token }), signal: controller.signal,
    }).then((response) => response.ok ? response.json() : null)
      .then((data) => {
        if (typeof data?.logo === "string" && /^data:image\/(png|jpeg);base64,/.test(data.logo)) setLogo(data.logo);
      }).catch(() => undefined);
    return () => controller.abort();
  }, [intake, token]);

  const visible = (key: FieldKey) => ["required", "optional"].includes(intake?.fields[key] ?? "hidden");

  /** One upload row: file icon, label, Required/Optional tag, the dashed file well. */
  const uploadInput = (key: FieldKey) => {
    const field = intakeFields.find((item) => item.key === key)!;
    const required = intake?.fields[key] === "required";
    const multi = "multi" in field;
    return <label key={key} className="applicant-field applicant-upload">
      <span className="applicant-label-row">
        <FileText size={18} aria-hidden="true" className="applicant-label-icon" />
        <span className="applicant-label-text">{field.label}</span>
        <ModeTag required={required} />
      </span>
      {multi && <span className="applicant-hint">You can choose up to 10 files.</span>}
      <input name={key} type="file" accept={UPLOAD_ACCEPT} multiple={multi} required={required} />
    </label>;
  };

  // Form I-9: the employee chooses the documents; the slots follow the choice.
  const i9Mode = visible("i9_documents");
  const i9Section = () => {
    const required = intake?.fields.i9_documents === "required";
    const slot = (key: FieldKey, label: string) => <label key={key} className="applicant-field applicant-upload">
      <span className="applicant-label-row">
        <FileText size={18} aria-hidden="true" className="applicant-label-icon" />
        <span className="applicant-label-text">{label}</span>
      </span>
      <input name={key} type="file" accept={UPLOAD_ACCEPT} />
    </label>;
    return <fieldset key="i9" className="applicant-upload-group applicant-i9">
      <legend className="applicant-label-row">
        <span className="applicant-label-text">Form I-9 documents</span>
        <ModeTag required={required} />
      </legend>
      <p id="candidate-i9-copy" className="applicant-hint">{I9_CHOICE_COPY}</p>
      <div role="radiogroup" aria-describedby="candidate-i9-copy" aria-label="Documents you will present" className="applicant-choices">
        {(Object.keys(i9ChoiceLabels) as I9Choice[]).map((choice) => <label key={choice} className="applicant-check">
          <input type="radio" name="i9_documents" value={choice} required={required}
            checked={i9Choice === choice} onChange={() => setI9Choice(choice)} />
          <span className="applicant-check-text">{i9ChoiceLabels[choice]}</span>
        </label>)}
      </div>
      {i9Choice === "list_a" && slot("i9_list_a", "List A document")}
      {i9Choice === "list_b_c" && <>
        {slot("identity_document", "List B document (photo identity)")}
        {slot("social_security_document", "List C document")}
      </>}
    </fieldset>;
  };

  const heading = intake
    ? intake.followUp ? `Send documents to ${intake.agency}`
      : intake.invitedName ? `Application packet for ${intake.invitedName}` : `Apply to ${intake.agency}`
    : "Candidate application";
  // The record HR made after the interview is the source of truth for these;
  // the server stores the recorded values whatever the form sends.
  const locked = intake ? invitedValues(intake) : {};
  const firstLocked = intakeFields.find((field) => locked[field.key] !== undefined && visible(field.key))?.key;
  const showPrivacyNote = intake ? !intake.followUp : false;
  const showUploadNote = intake ? i9Mode || intakeFields.some((field) => "upload" in field && visible(field.key)) : false;

  /** Same per-field rules as before the redesign; returns nothing for a hidden field. */
  function renderField(field: IntakeField): ReactNode {
    if (!intake) return null;
    if ("upload" in field) {
      if (field.key !== firstUploadKey) return null;
      return uploadGroups.map((group) => {
        // In I-9 mode the List A/B/C slots live only in the choice section.
        const shown = group.keys.filter((key) => visible(key)
          && !(i9Mode && (I9_UPLOAD_KEYS as readonly string[]).includes(key)));
        const withI9 = group.id === "identity" && i9Mode;
        if (!shown.length && !withI9) return null;
        return <fieldset key={group.id} className="applicant-upload-group">
          <legend>{group.heading}</legend>
          {withI9 && i9Section()}
          {shown.map((key) => uploadInput(key))}
        </fieldset>;
      }).filter(Boolean);
    }
    if (field.key === "i9_documents") return null;
    const mode = intake.fields[field.key];
    if (!mode || mode === "hidden") return null;
    const required = mode === "required";
    const lockedValue = locked[field.key];
    if (lockedValue !== undefined) return <div key={field.key} className="applicant-field applicant-locked">
      <label className="applicant-field">
        <span className="applicant-label-row">
          <Lock size={16} aria-hidden="true" className="applicant-label-icon" />
          <span className="applicant-label-text">{field.label}</span>
        </span>
        <input type={"type" in field ? field.type : "text"} value={lockedValue} disabled readOnly
          aria-describedby="candidate-invited-note" />
      </label>
      {field.key === firstLocked && <p id="candidate-invited-note" className="applicant-hint">{INVITED_NOTE}</p>}
    </div>;
    if (field.key === "consent") return <div key={field.key} className="applicant-consent">
      {intake.consentText && <p className="applicant-consent-text">{intake.consentText}</p>}
      <label className="applicant-check">
        <input type="checkbox" name={field.key} value="accepted" required={required} />
        <span className="applicant-check-text">I agree to the consent above.</span>
        <ModeTag required={required} />
      </label>
    </div>;
    if (field.key === "declaration") {
      return <label key={field.key} className="applicant-check">
        <input type="checkbox" name={field.key} value="accepted" required={required} />
        <span className="applicant-check-text">{field.label}</span>
        <ModeTag required={required} />
      </label>;
    }
    if (field.key === "signature") return <fieldset key={field.key} className="applicant-signature">
      <legend className="applicant-label-row">
        <span className="applicant-label-text">{field.label}</span>
        <ModeTag required={required} />
      </legend>
      <SignaturePad onChange={setSignature} />
    </fieldset>;
    return <label key={field.key} className="applicant-field">
      <span className="applicant-label-row">
        <span className="applicant-label-text">{field.label}</span>
        <ModeTag required={required} />
      </span>
      {"multiline" in field
        ? <textarea name={field.key} required={required} maxLength={4000} rows={3} />
        : <input name={field.key} type={"type" in field ? field.type : "text"} required={required}
            maxLength={field.key === "email" ? 254 : 4000} />}
    </label>;
  }

  const problem = <>
    <StatusPanel tone="missing" role="alert">{error}</StatusPanel>
    {linkHelp[error] && <p className="applicant-hint">{linkHelp[error]}</p>}
  </>;

  return (
    <main className="applicant-page">
      <article className="applicant-sheet cr-open">
        <header className="applicant-band">
          {logo && <span className="applicant-logo"><img src={logo} alt="" /></span>}
          <h1>{heading}</h1>
          {intake?.invitedName && !intake.followUp && !submitted && <p className="applicant-band-agency">{intake.agency}</p>}
        </header>
        <div className="applicant-body">
          {error && !(intake && !submitted) && problem}
          {submitted ? <StatusPanel tone="good" role="status">
            {intake?.followUp ? "Your documents were submitted." : "Your application was submitted."} This link is now closed.
          </StatusPanel> : intake ? (
            <form className="applicant-form" onSubmit={async (event) => {
              event.preventDefault();
              const form = event.currentTarget;
              if (intake.fields.signature === "required" && !signature) {
                setError("Draw your declaration signature before submitting.");
                return;
              }
              setBusy(true);
              setError("");
              try {
                const answers = await collectUploads(new FormData(form));
                if (signature) answers.signature = signature;
                await requestIntake(token, answers);
                setSubmitted(true);
                window.history.replaceState(null, "", window.location.pathname + window.location.search);
              } catch (failure) {
                setError(failure instanceof Error ? failure.message : "Could not submit your application.");
              } finally {
                setBusy(false);
              }
            }}>
              {(showPrivacyNote || showUploadNote) && <section className="applicant-notes" aria-labelledby="applicant-notes-title">
                <h2 id="applicant-notes-title">Before you start</h2>
                <ul>
                  {showPrivacyNote && <li>
                    <ShieldCheck size={20} aria-hidden="true" />
                    <p>Enter only the requested information. Keep Social Security and government ID numbers out of this form.</p>
                  </li>}
                  {showUploadNote && <li>
                    <FileText size={20} aria-hidden="true" />
                    <p>{UPLOAD_RULES}</p>
                  </li>}
                </ul>
              </section>}
              {intakeSections.map((section) => {
                const fields = section.fields.flatMap((field) => {
                  const node = renderField(field);
                  if (Array.isArray(node)) return node;
                  return node ? [node] : [];
                });
                if (!fields.length) return null;
                const Icon = section.icon;
                const titleId = `applicant-section-${section.fields[0].key}`;
                return <section key={section.title} className="applicant-section" aria-labelledby={titleId}>
                  <h2 id={titleId}>
                    <span className="applicant-section-icon"><Icon size={18} aria-hidden="true" /></span>
                    {section.title}
                  </h2>
                  <div className="applicant-fields">{fields}</div>
                </section>;
              })}
              <div className="applicant-actions">
                {error && problem}
                <button type="submit" className="button primary full applicant-submit" disabled={busy}>
                  {busy ? "Submitting…" : intake.followUp ? "Submit documents" : "Submit application"}
                </button>
              </div>
            </form>
          ) : !error && <StatusPanel tone="quiet" role="status">Opening application…</StatusPanel>}
        </div>
      </article>
      <footer className="applicant-footer">
        <ComplyRerWordmark size={22} />
      </footer>
    </main>
  );
}
