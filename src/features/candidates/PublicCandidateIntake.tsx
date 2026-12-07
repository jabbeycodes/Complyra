import { useEffect, useState } from "react";
import { Lock } from "lucide-react";
import SignaturePad from "../signatures/SignaturePad";
import {
  collectUploads, DEAD_LINK_HELP, DEAD_LINK_MESSAGE, I9_CHOICE_COPY, intakeHeading, I9_MISSING_MESSAGE, I9_UPLOAD_KEYS, i9ChoiceLabels, intakeFields, INVITED_NOTE, invitedValues, uploadGroups,
  uploadMessages, UPLOAD_ACCEPT, UPLOAD_RULES, type Answers, type FieldKey, type I9Choice, type PublicIntake,
} from "./intake";
import "./candidateIntake.css";

const firstUploadKey = intakeFields.find((field) => "upload" in field)?.key;

// Plain-language server messages the applicant can act on; anything else gets the generic line.
const applicantMessages = new Set<string>([...Object.values(uploadMessages), I9_MISSING_MESSAGE]);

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

/**
 * The public page behind every candidate link. `token` is empty when the
 * address is a candidate link whose token is missing or truncated: that is
 * a dead link, shown as the same dead end as an expired or revoked one.
 */
export default function PublicCandidateIntake({ token }: { token: string }) {
  const [intake, setIntake] = useState<PublicIntake | null>(null);
  const [error, setError] = useState(token ? "" : DEAD_LINK_MESSAGE);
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
  const uploadInput = (key: FieldKey) => {
    const field = intakeFields.find((item) => item.key === key)!;
    const required = intake?.fields[key] === "required";
    const multi = "multi" in field;
    return <label key={key}>
      {field.label}{required ? " (required)" : ""}
      {multi && <span className="candidate-upload-hint">You can choose up to 10 files.</span>}
      <input name={key} type="file" accept={UPLOAD_ACCEPT} multiple={multi} required={required} />
    </label>;
  };

  // Form I-9: the employee chooses the documents; the slots follow the choice.
  const i9Mode = visible("i9_documents");
  const i9Section = () => {
    const required = intake?.fields.i9_documents === "required";
    const slot = (key: FieldKey, label: string) => <label key={key}>
      {label}
      <input name={key} type="file" accept={UPLOAD_ACCEPT} />
    </label>;
    return <fieldset key="i9" className="candidate-upload-group candidate-i9">
      <legend>Form I-9 documents{required ? " (required)" : ""}</legend>
      <p id="candidate-i9-copy">{I9_CHOICE_COPY}</p>
      <div role="radiogroup" aria-describedby="candidate-i9-copy" aria-label="Documents you will present">
        {(Object.keys(i9ChoiceLabels) as I9Choice[]).map((choice) => <label key={choice} className="candidate-intake-check">
          <input type="radio" name="i9_documents" value={choice} required={required}
            checked={i9Choice === choice} onChange={() => setI9Choice(choice)} /> {i9ChoiceLabels[choice]}
        </label>)}
      </div>
      {i9Choice === "list_a" && slot("i9_list_a", "List A document")}
      {i9Choice === "list_b_c" && <>
        {slot("identity_document", "List B document (photo identity)")}
        {slot("social_security_document", "List C document")}
      </>}
    </fieldset>;
  };

  const heading = intakeHeading(intake);
  // A named page (packet or document request) shows the agency under the name.
  const namedFor = intake && (intake.followUp ? intake.candidateName : intake.invitedName);
  // The record HR made after the interview is the source of truth for these;
  // the server stores the recorded values whatever the form sends.
  const locked = intake ? invitedValues(intake) : {};
  const firstLocked = intakeFields.find((field) => locked[field.key] !== undefined && visible(field.key))?.key;
  return (
    <main className="candidate-intake candidate-intake-public">
      {logo && <img className="candidate-agency-logo" src={logo} alt="" />}
      <h1>{heading}</h1>
      {namedFor && !submitted && <p className="candidate-invited-agency">{intake?.agency}</p>}
      {error && <p role="alert">{error}</p>}
      {error === DEAD_LINK_MESSAGE && <p className="candidate-upload-hint">{DEAD_LINK_HELP}</p>}
      {submitted ? <p role="status">{intake?.followUp ? "Your documents were submitted." : "Your application was submitted."} This link is now closed.</p> : intake ? (
        <form onSubmit={async (event) => {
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
          {!intake.followUp && <p>Enter only the requested information. Keep Social Security and government ID numbers out of this form.</p>}
          {(i9Mode || intakeFields.some((field) => "upload" in field && visible(field.key))) &&
            <p className="candidate-upload-rules">{UPLOAD_RULES}</p>}
          {intakeFields.map((field) => {
            if ("upload" in field) {
              if (field.key !== firstUploadKey) return null;
              return uploadGroups.map((group) => {
                // In I-9 mode the List A/B/C slots live only in the choice section.
                const shown = group.keys.filter((key) => visible(key)
                  && !(i9Mode && (I9_UPLOAD_KEYS as readonly string[]).includes(key)));
                const withI9 = group.id === "identity" && i9Mode;
                if (!shown.length && !withI9) return null;
                return <fieldset key={group.id} className="candidate-upload-group">
                  <legend>{group.heading}</legend>
                  {withI9 && i9Section()}
                  {shown.map((key) => uploadInput(key))}
                </fieldset>;
              });
            }
            if (field.key === "i9_documents") return null;
            const mode = intake.fields[field.key];
            if (!mode || mode === "hidden") return null;
            const required = mode === "required";
            const lockedValue = locked[field.key];
            if (lockedValue !== undefined) return <div key={field.key} className="candidate-locked-field">
              <label>
                <span className="candidate-locked-label"><Lock size={16} aria-hidden="true" /> {field.label}</span>
                <input type={"type" in field ? field.type : "text"} value={lockedValue} disabled readOnly
                  aria-describedby="candidate-invited-note" />
              </label>
              {field.key === firstLocked && <p id="candidate-invited-note" className="candidate-upload-hint">{INVITED_NOTE}</p>}
            </div>;
            if (field.key === "consent") return <div key={field.key}>
              <p style={{ whiteSpace: "pre-wrap" }}>{intake.consentText}</p>
              <label className="candidate-intake-check">
                <input type="checkbox" name={field.key} value="accepted" required={required} /> I agree to the consent above.
              </label>
            </div>;
            if (field.key === "declaration") {
              return <label key={field.key} className="candidate-intake-check">
                <input type="checkbox" name={field.key} value="accepted" required={required} /> {field.label}
              </label>;
            }
            if (field.key === "signature") return <fieldset key={field.key}>
              <legend>{field.label}{required ? " (required)" : ""}</legend>
              <SignaturePad onChange={setSignature} />
            </fieldset>;
            return <label key={field.key}>
              {field.label}{required ? " (required)" : ""}
              {"multiline" in field
                ? <textarea name={field.key} required={required} maxLength={4000} rows={3} />
                : <input name={field.key} type={"type" in field ? field.type : "text"} required={required}
                    maxLength={field.key === "email" ? 254 : 4000} />}
            </label>;
          })}
          <button disabled={busy}>{busy ? "Submitting…" : intake.followUp ? "Submit documents" : "Submit application"}</button>
        </form>
      ) : !error && <p role="status">Opening application…</p>}
    </main>
  );
}
