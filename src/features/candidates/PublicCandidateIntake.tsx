import { useEffect, useState, type ReactNode } from "react";
import {
  BriefcaseBusiness, CircleAlert, CircleCheck, FileText, FileUp, LifeBuoy,
  LoaderCircle, PenLine, ShieldCheck, UserRound, type LucideIcon,
} from "lucide-react";
import SignaturePad from "../signatures/SignaturePad";
import { ComplyRerWordmark } from "../../brand/ComplyrerBrand";
import { intakeFields, type Answers, type FieldKey, type FieldMode, type PublicIntake } from "./intake";
import "./candidateIntake.css";

type IntakeField = typeof intakeFields[number];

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
  if (!response.ok) throw new Error("Check the required fields and try again.");
  const data = await response.json();
  if (!data) throw new Error("This link has expired, was revoked, or has already been used.");
  return data;
}

async function applicationAnswers(form: HTMLFormElement): Promise<Answers> {
  const answers: Record<string, string> = {};
  let totalBytes = 0;
  for (const [key, value] of new FormData(form)) {
    if (typeof value === "string") {
      answers[key] = value;
      continue;
    }
    if (!value.name) continue;
    totalBytes += value.size;
    if (totalBytes > 2 * 1024 * 1024) throw new Error("Upload PDFs totaling 2 MB or less.");
    const bytes = new Uint8Array(await value.arrayBuffer());
    if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") {
      throw new Error("Upload documents in PDF format.");
    }
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 8192) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
    }
    answers[key] = btoa(binary);
  }
  return answers;
}

export default function PublicCandidateIntake({ token }: { token: string }) {
  const [intake, setIntake] = useState<PublicIntake | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [signature, setSignature] = useState<string | null>(null);
  const [logo, setLogo] = useState<string | null>(null);

  useEffect(() => {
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

  const heading = intake
    ? intake.followUp ? `Send documents to ${intake.agency}` : `Apply to ${intake.agency}`
    : "Candidate application";
  const visible = (key: FieldKey): FieldMode | null => {
    const mode = intake?.fields[key];
    return mode && mode !== "hidden" ? mode : null;
  };
  const showPrivacyNote = intake ? !intake.followUp : false;
  const showUploadNote = intake
    ? intakeFields.some((field) => "upload" in field && ["required", "optional"].includes(intake.fields[field.key] ?? "hidden"))
    : false;

  function renderField(field: IntakeField, mode: FieldMode) {
    const required = mode === "required";
    if (field.key === "consent") return <div key={field.key} className="applicant-consent">
      {intake?.consentText && <p className="applicant-consent-text">{intake.consentText}</p>}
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
    const upload = "upload" in field;
    return <label key={field.key} className={upload ? "applicant-field applicant-upload" : "applicant-field"}>
      <span className="applicant-label-row">
        {upload && <FileText size={18} aria-hidden="true" className="applicant-label-icon" />}
        <span className="applicant-label-text">{field.label}</span>
        {upload && <span className="applicant-tag">PDF</span>}
        <ModeTag required={required} />
      </span>
      {upload
        ? <input name={field.key} type="file" accept="application/pdf,.pdf" required={required} />
        : "multiline" in field
        ? <textarea name={field.key} required={required} maxLength={4000} rows={3} />
        : <input name={field.key} type={"type" in field ? field.type : "text"} required={required}
            maxLength={field.key === "email" ? 254 : 4000} />}
    </label>;
  }

  return (
    <main className="applicant-page">
      <article className="applicant-sheet cr-open">
        <header className="applicant-band">
          {logo && <span className="applicant-logo"><img src={logo} alt="" /></span>}
          <h1>{heading}</h1>
        </header>
        <div className="applicant-body">
          {error && !(intake && !submitted) && <StatusPanel tone="missing" role="alert">{error}</StatusPanel>}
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
                const answers = await applicationAnswers(form);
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
                    <p>Upload PDFs totaling 2 MB or less.</p>
                  </li>}
                </ul>
              </section>}
              {intakeSections.map((section) => {
                const fields = section.fields.flatMap((field) => {
                  const mode = visible(field.key);
                  return mode ? [renderField(field, mode)] : [];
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
                {error && <StatusPanel tone="missing" role="alert">{error}</StatusPanel>}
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
