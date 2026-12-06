import { useEffect, useState } from "react";
import SignaturePad from "../signatures/SignaturePad";
import { intakeFields, type Answers, type PublicIntake } from "./intake";
import "./candidateIntake.css";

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
  return (
    <main className="candidate-intake candidate-intake-public">
      {logo && <img className="candidate-agency-logo" src={logo} alt="" />}
      <h1>{heading}</h1>
      {error && <p role="alert">{error}</p>}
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
          {!intake.followUp && <p>Enter only the requested information. Keep Social Security and government ID numbers out of this form.</p>}
          {intakeFields.some((field) => "upload" in field && ["required", "optional"].includes(intake.fields[field.key] ?? "hidden")) &&
            <p>Upload PDFs totaling 2 MB or less.</p>}
          {intakeFields.map((field) => {
            const mode = intake.fields[field.key];
            if (!mode || mode === "hidden") return null;
            const required = mode === "required";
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
              {"upload" in field
                ? <input name={field.key} type="file" accept="application/pdf,.pdf" required={required} />
                : "multiline" in field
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
