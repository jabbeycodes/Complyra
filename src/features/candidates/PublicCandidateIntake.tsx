import { useEffect, useState } from "react";
import SignaturePad from "../signatures/SignaturePad";
import { collectUploads, intakeFields, uploadGroups, UPLOAD_ACCEPT, type Answers, type FieldKey, type PublicIntake } from "./intake";
import "./candidateIntake.css";

const firstUploadKey = intakeFields.find((field) => "upload" in field)?.key;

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
          {intakeFields.some((field) => "upload" in field && ["required", "optional"].includes(intake.fields[field.key] ?? "hidden")) &&
            <p className="candidate-upload-rules">Upload PDF, JPG, or PNG files, up to 10 MB each and 30 MB in total.</p>}
          {intakeFields.map((field) => {
            if ("upload" in field) {
              if (field.key !== firstUploadKey) return null;
              return uploadGroups.map((group) => {
                const shown = group.keys.filter((key) => visible(key));
                if (!shown.length) return null;
                return <fieldset key={group.id} className="candidate-upload-group">
                  <legend>{group.heading}</legend>
                  {shown.map((key) => uploadInput(key))}
                </fieldset>;
              });
            }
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
