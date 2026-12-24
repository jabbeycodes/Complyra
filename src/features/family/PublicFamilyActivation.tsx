/**
 * PHASE 8 — a family member opens the one-time link staff gave them and
 * chooses their own password. Same discipline as employee activation: the
 * link is single-use and expires; no password is ever chosen by staff or
 * sent in plain text.
 *
 * QA run 2 (2026-12-07): the page now answers every link on OPEN —
 *   • a link whose code is cut short says so (it used to fall through to the
 *     staff sign-in page with no word of explanation);
 *   • a used, expired or turned-off link stops at an explanation (F8-3) —
 *     the server checks it without using it up;
 *   • only a link that can still be used shows the password form.
 */
import { useEffect, useState } from "react";
import { LocalApi } from "../../data/localApi";
import { FAMILY_TOKEN_LENGTH } from "../../data/familyAccess";
import PasswordField from "../../components/PasswordField";
import "./family.css";

export const LINK_INCOMPLETE =
  "This link is not complete — part of it is missing, so it may have been cut off when it was copied. Ask the agency to send you the whole link again.";
export const LINK_UNAVAILABLE =
  "This link has expired, was already used, or was turned off. Ask the agency for a new link.";

type LinkState = "checking" | "ready" | "incomplete" | "unavailable";

function viewerAccessEndpoint() {
  const url = import.meta.env?.VITE_SUPABASE_URL;
  const key = import.meta.env?.VITE_SUPABASE_ANON_KEY;
  return url && key ? { url: `${url}/functions/v1/viewer-access`, key } : null;
}

const demoAllowed = () => import.meta.env?.VITE_DEMO_MODE === "1" || !import.meta.env?.PROD;

/**
 * Can this link still be used? Only a definite "no" from the server (410)
 * dead-ends the page. Anything uncertain — offline, a server error, or an
 * older server without the check — shows the form, whose submit the server
 * checks again in full.
 */
export async function checkFamilyLink(token: string): Promise<"ready" | "unavailable"> {
  const endpoint = viewerAccessEndpoint();
  try {
    if (endpoint) {
      const response = await fetch(endpoint.url, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: endpoint.key },
        referrerPolicy: "no-referrer",
        cache: "no-store",
        body: JSON.stringify({ action: "check", token }),
      });
      return response.status === 410 ? "unavailable" : "ready";
    }
    if (demoAllowed()) return (await new LocalApi().checkDemoViewerLink(token)) ? "ready" : "unavailable";
  } catch {
    // Uncertain: fall through to the form.
  }
  return "ready";
}

export default function PublicFamilyActivation({
  token,
  checkLink = checkFamilyLink,
}: {
  token: string;
  /** Test seam: the open-time link check (defaults to the viewer-access function). */
  checkLink?: (token: string) => Promise<"ready" | "unavailable">;
}) {
  const complete = new RegExp(`^[0-9a-f]{${FAMILY_TOKEN_LENGTH}}$`).test(token);
  const [linkState, setLinkState] = useState<LinkState>(complete ? "checking" : "incomplete");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ agencyCode: string; username: string } | null>(null);

  useEffect(() => {
    if (!complete) return;
    let live = true;
    void checkLink(token).then((state) => {
      if (live) setLinkState(state);
    });
    return () => {
      live = false;
    };
  }, [checkLink, complete, token]);

  return (
    <main className="family-view family-activate">
      <div className="family-sections">
        <section className="family-card" aria-labelledby="family-activate-heading">
          <h1 id="family-activate-heading" className="family-activate-title">Set up your family access</h1>
          {done ? (
            <div role="status">
              <p>Your account is ready. To sign in, use:</p>
              <dl className="family-facts">
                <div className="family-fact"><dt>Provider code</dt><dd>{done.agencyCode}</dd></div>
                <div className="family-fact"><dt>Username</dt><dd>{done.username}</dd></div>
                <div className="family-fact"><dt>Password</dt><dd>The one you just chose</dd></div>
              </dl>
              <a className="button primary family-activate-go" href={window.location.pathname}>Go to sign in</a>
            </div>
          ) : linkState === "incomplete" || linkState === "unavailable" ? (
            <div role="alert" className="family-activate-dead-end">
              <p className="family-error">{linkState === "incomplete" ? LINK_INCOMPLETE : LINK_UNAVAILABLE}</p>
              <p>
                If you already set a password, you can sign in with the provider code and username the agency
                gave you.
              </p>
              <a className="button family-activate-go" href={window.location.pathname}>Go to sign in</a>
            </div>
          ) : linkState === "checking" ? (
            <p role="status">Checking your link…</p>
          ) : (
            <form
              className="family-activate-form"
              onSubmit={async (event) => {
                event.preventDefault();
                if (password !== confirmation) {
                  setError("The two passwords do not match.");
                  return;
                }
                setBusy(true);
                setError("");
                try {
                  const endpoint = viewerAccessEndpoint();
                  let result: { agencyCode: string; username: string };
                  if (endpoint) {
                    const response = await fetch(endpoint.url, {
                      method: "POST",
                      headers: { "Content-Type": "application/json", apikey: endpoint.key },
                      referrerPolicy: "no-referrer",
                      cache: "no-store",
                      body: JSON.stringify({ action: "activate", token, password }),
                    });
                    const data = await response.json();
                    if (response.status === 410) {
                      setLinkState("unavailable");
                      return;
                    }
                    if (!response.ok || !data.activated) throw new Error(data.error ?? "We could not set up your account.");
                    result = { agencyCode: data.agencyCode, username: data.username };
                  } else if (demoAllowed()) {
                    result = await new LocalApi().activateDemoViewer(token, password);
                  } else {
                    throw new Error("Account setup is unavailable.");
                  }
                  setPassword("");
                  setConfirmation("");
                  setDone(result);
                  window.history.replaceState(null, "", window.location.pathname + window.location.search);
                } catch (failure) {
                  setError(failure instanceof Error ? failure.message : "We could not set up your account.");
                } finally {
                  setBusy(false);
                }
              }}
            >
              <p>
                Choose a password to see the record you were given access to. Use at least 12
                characters. You will be able to read the record; you will not be able to change it.
              </p>
              <PasswordField label="Choose a password" value={password} onChange={setPassword}
                minLength={12} autoComplete="new-password" required />
              <PasswordField label="Type the password again" value={confirmation} onChange={setConfirmation}
                minLength={12} autoComplete="new-password" required />
              {error && <p role="alert" className="family-error">{error}</p>}
              <button className="button primary family-activate-go" disabled={busy}>
                {busy ? "Setting up…" : "Set up my access"}
              </button>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}
