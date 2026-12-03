import { useEffect, useRef, useState } from "react";
import { ImageUp } from "lucide-react";
import { ComplyRerWordmark } from "../brand/ComplyrerBrand";
import { LOGO_ACCEPT, validateLogoFile } from "../data/branding";
import { useData } from "../data/DataProvider";
import "./logoStep.css";

/** First sign-in of a new agency's administrator: add the logo, or skip. */
export default function AgencyLogoStep({ onDone }: { onDone: () => void }) {
  const { api, session, refresh, signOut } = useData();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!file) return setPreview("");
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function choose(next: File | undefined) {
    if (!next) return;
    setError("");
    try {
      validateLogoFile(next);
      setFile(next);
    } catch (err) {
      setFile(null);
      setError((err as Error).message);
    }
  }

  async function save() {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      await api.uploadAgencyLogo(file);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
      return;
    }
    // Saved. A failed reload must not hold the administrator here.
    await refresh().catch(() => {});
    onDone();
  }

  return (
    <div className="login-shell">
      <div className="login-card">
        <div className="login-brand">
          <ComplyRerWordmark size={36} />
        </div>
        <h1>Add your agency logo</h1>
        <p>
          It appears in the app and on the documents {session?.agencyName}{" "}
          prints. You can change it later in Settings.
        </p>
        <div className="logo-step-preview">
          {preview ? (
            <img
              src={preview}
              alt="Logo preview"
              onError={() => {
                setFile(null);
                setError("That file could not be opened as an image. Choose another.");
              }}
            />
          ) : (
            <span>PNG or JPEG, under 1.5 MB</span>
          )}
        </div>
        <input
          ref={input}
          type="file"
          accept={LOGO_ACCEPT.join(",")}
          aria-label="Choose agency logo"
          hidden
          onChange={(e) => {
            choose(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
        <div className="logo-step-actions">
          <button
            className={`button full ${file ? "" : "primary"}`}
            type="button"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            <ImageUp size={17} aria-hidden="true" /> {file ? "Choose a different logo" : "Choose logo"}
          </button>
          {file && (
            <button className="button primary full" type="button" disabled={busy} onClick={() => void save()}>
              {busy ? "Saving…" : "Save logo and continue"}
            </button>
          )}
          <button className="button full" type="button" disabled={busy} onClick={onDone}>
            Skip for now
          </button>
        </div>
        <div className="login-demo">
          <button type="button" disabled={busy} onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}
