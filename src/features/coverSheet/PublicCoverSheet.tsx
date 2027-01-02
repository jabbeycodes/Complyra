import { useEffect, useState, type ReactNode } from "react";
import { CircleAlert, CircleCheck, LoaderCircle, ShieldCheck } from "lucide-react";
import SignaturePad from "../signatures/SignaturePad";
import { ComplyRerWordmark } from "../../brand/ComplyrerBrand";
import { US_STATES } from "../../data/usStates";
import CoverSheetDocumentView from "./CoverSheetDocument";
import { isPlausibleSsn, shortDate, type CoverSheetDocument } from "./coverSheet";
import "../candidates/candidateIntake.css";
import "./coverSheet.css";

// Messages the candidate can act on; anything else gets the generic line.
const CANDIDATE_MESSAGES = new Set([
  "This cover sheet is not ready for your signature yet. HR and the hiring manager finish their sections first.",
  "Confirm that you read the disclosure and authorize the background check.",
  "Complete your legal name, address, city, state and ZIP, and driver's license state.",
  "Keep each entry shorter.",
  "Enter the driver's license state as two letters, for example MO.",
  "Enter your full nine-digit Social Security number.",
  "Enter your date of birth.",
  "Enter your driver's license number, including every letter.",
  "Draw your signature.",
]);

async function callPublic(token: string, action: "open" | "sign", payload?: object) {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("The cover sheet is unavailable.");
  const response = await fetch(`${url}/rest/v1/rpc/cover_sheet_public`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: key },
    body: JSON.stringify({ p_token: token, p_action: action, p_payload: payload ?? {} }),
    cache: "no-store",
    referrerPolicy: "no-referrer",
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    const message = typeof failure?.message === "string" ? failure.message.replaceAll("’", "'") : "";
    throw new Error(CANDIDATE_MESSAGES.has(message) ? message : "Check every field and try again.");
  }
  const data = await response.json();
  if (!data) throw new Error("This link has expired, was revoked, or has already been used. Ask HR for a new link.");
  return data;
}

function Status({ tone, children }: { tone: "good" | "missing" | "quiet"; children: ReactNode }) {
  const Icon = tone === "good" ? CircleCheck : tone === "missing" ? CircleAlert : LoaderCircle;
  return (
    <div className={`applicant-status applicant-status-${tone}`} role={tone === "missing" ? "alert" : "status"}>
      <Icon size={20} aria-hidden="true" className={tone === "quiet" ? "applicant-spin" : undefined} />
      <p>{children}</p>
    </div>
  );
}

function Input({ name, label, required = true, hint, ...rest }: {
  name: string; label: string; required?: boolean; hint?: string;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="applicant-field">
      <span className="applicant-label-row">
        <span className="applicant-label-text">{label}</span>
        <span className={required ? "applicant-tag applicant-tag-required" : "applicant-tag"}>{required ? "Required" : "Optional"}</span>
      </span>
      <input name={name} required={required} {...rest} />
      {hint && <span className="applicant-hint">{hint}</span>}
    </label>
  );
}

/**
 * The candidate's page (#/cover-sheet/<token>): the whole document, read-only
 * except Section 3, with the full disclosure above the drawn signature. The
 * link is per-candidate, expiring, revocable and single use; the database
 * accepts Section 3 keys only.
 */
export default function PublicCoverSheet({ token }: { token: string }) {
  const [doc, setDoc] = useState<CoverSheetDocument | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [signedOn, setSignedOn] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    callPublic(token, "open").then(
      (data) => { if (live) setDoc(data as CoverSheetDocument); },
      (failure: Error) => { if (live) setError(failure.message); },
    );
    return () => { live = false; };
  }, [token]);

  const s3 = doc?.section3;
  const form = doc && doc.canSign && !signedOn ? (
    <form className="applicant-form" onSubmit={async (event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const value = (key: string) => String(data.get(key) ?? "").trim();
      const ssn = value("ssn");
      if (ssn && !isPlausibleSsn(ssn)) { setError("Enter your full nine-digit Social Security number."); return; }
      if (!signature) { setError("Draw your signature."); return; }
      setBusy(true);
      setError("");
      try {
        const result = await callPublic(token, "sign", {
          lastName: value("lastName"), firstName: value("firstName"), middleName: value("middleName"),
          otherNames: value("otherNames"), address: value("address"), cityStateZip: value("cityStateZip"),
          ssn, dlState: value("dlState"), dlNumber: value("dlNumber"), dob: value("dob"),
          signature, accepted: data.get("accepted") === "on",
        });
        setSignedOn(result.signedOn ?? null);
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : "Could not sign the authorization.");
      } finally {
        setBusy(false);
      }
    }}>
      <p className="cover-protected-note"><ShieldCheck size={20} aria-hidden="true" />
        <span>Your Social Security number, date of birth and driver’s license number are stored encrypted. Only HR sees them, and only the last 4 digits are ever shown.</span></p>
      <div className="applicant-fields">
        <h4>Applicant information (all sections must be completed)</h4>
        <Input name="lastName" label="Last name" maxLength={100} autoComplete="family-name" defaultValue={s3?.lastName ?? ""} />
        <Input name="firstName" label="First name" maxLength={100} autoComplete="given-name" defaultValue={s3?.firstName ?? ""} />
        <Input name="middleName" label="Middle name" required={false} maxLength={100} autoComplete="additional-name" defaultValue={s3?.middleName ?? ""} />
        <Input name="otherNames" label="Maiden / other names (if applicable)" required={false} maxLength={300} defaultValue={s3?.otherNames ?? ""} />
        <Input name="address" label="Address" maxLength={300} autoComplete="street-address" defaultValue={s3?.address ?? ""} />
        <Input name="cityStateZip" label="City, state, ZIP" maxLength={200} defaultValue={s3?.cityStateZip ?? ""} />
        <Input name="ssn" label="Social Security number" required={!s3?.ssnOnFile} inputMode="numeric" autoComplete="off"
          maxLength={11} pattern="[0-9 -]{9,11}" hint={s3?.ssnOnFile ? "On file. Leave blank to keep it." : "Nine digits."} />
        <label className="applicant-field">
          <span className="applicant-label-row"><span className="applicant-label-text">Driver’s license state</span>
            <span className="applicant-tag applicant-tag-required">Required</span></span>
          <select name="dlState" required defaultValue={s3?.dlState ?? "MO"}>
            {US_STATES.map((st) => <option key={st.code} value={st.code}>{st.name} ({st.code})</option>)}
          </select>
        </label>
        <Input name="dlNumber" label="Driver’s license number (include all letters, e.g. S2110123456)" required={!s3?.dlNumberOnFile}
          autoComplete="off" maxLength={24} hint={s3?.dlNumberOnFile ? "On file. Leave blank to keep it." : undefined} />
        <Input name="dob" label="Date of birth" type="date" required={!s3?.dobOnFile} autoComplete="bday"
          hint={s3?.dobOnFile ? "On file. Leave blank to keep it." : undefined} />
      </div>
      <label className="applicant-check">
        <input type="checkbox" name="accepted" required />
        <span className="applicant-check-text">I have carefully read the Background Check Disclosure and Authorization above, and I authorize {doc.agencyName} to complete the necessary background checks for employment.</span>
      </label>
      <fieldset className="applicant-signature">
        <legend className="applicant-label-row"><span className="applicant-label-text">Signature</span>
          <span className="applicant-tag applicant-tag-required">Required</span></legend>
        <SignaturePad onChange={setSignature} />
        <p className="applicant-hint">Date of signature: today ({shortDate(new Date().toISOString())}), recorded when you sign.</p>
      </fieldset>
      <div className="applicant-actions">
        {error && <Status tone="missing">{error}</Status>}
        <button type="submit" className="button primary full applicant-submit" disabled={busy}>
          {busy ? "Signing…" : "Sign and submit authorization"}
        </button>
      </div>
    </form>
  ) : null;

  return (
    <main className="applicant-page">
      <article className="applicant-sheet">
        <header className="applicant-band">
          <h1>Applicant cover sheet &amp; background authorization</h1>
          {doc?.agencyName && <p className="applicant-band-agency">{doc.agencyName}</p>}
        </header>
        <div className="applicant-body">
          {signedOn ? (
            <Status tone="good">Signed {shortDate(signedOn)}. Your authorization is filed with HR, and this link is now closed. HR will contact you about orientation.</Status>
          ) : doc ? (
            <div className="cover-public-doc">
              {!doc.canSign && <Status tone="quiet">HR and the hiring manager are still completing their sections. You can read the whole document now; you can sign once they finish.</Status>}
              <CoverSheetDocumentView doc={doc} audience="candidate" section3Slot={form} />
              {error && !form && <Status tone="missing">{error}</Status>}
            </div>
          ) : error ? <Status tone="missing">{error}</Status> : <Status tone="quiet">Opening the cover sheet…</Status>}
        </div>
      </article>
      <footer className="applicant-footer"><ComplyRerWordmark size={22} /></footer>
    </main>
  );
}
