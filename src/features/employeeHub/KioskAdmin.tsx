/**
 * Kiosk admin — pairing tokens and clock sign-in for the kiosk time clock.
 * Rendered on the manager "Kiosk" tab; sections are gated individually:
 *  - Pairing tokens (per site): timeclock.manage_kiosk_credentials (D64
 *    ripple: HR + administrator by default, grantable per person; the
 *    database refuses every other seat, private.guard_hr_kiosk_token)
 *  - Kiosk clock sign-in (T262: employee number + SSN last 4, derived from
 *    the staff record — no PINs): the HR seat (ClockSignInCard)
 *  - Remote punching grants: hub.manage_pay_settings
 *
 * Types are Worker 1's HrKioskToken, which matches the kiosk migration;
 * Worker 3's exact method names are consumed through adaptKioskStore (see
 * kioskContracts.ts). Raw tokens are shown exactly ONCE in a copy box and
 * never stored client-side — the UI warns that they can't be recovered.
 *
 * `initialTokens` / `initialSignIn` seed the first render (tests / SSR).
 */
import { publicAppOrigin } from "../../mobile/native";
import { useEffect, useMemo, useState } from "react";
import { Ban, Check, Copy, KeyRound, Plus, RefreshCw } from "lucide-react";
import { Empty } from "../../components";
import { AppSelect } from "../../components/AppSelect";
import { hasPermission } from "../../data/permissions";
import type { ClockSignInStatus } from "../../data/hr";
import type { HrStore } from "../../data/hrStore";
import type { SessionUser } from "../../data/types";
import {
  adaptKioskStore,
  isKioskStoreAvailable,
  type KioskToken,
} from "./kioskContracts";
import { ClockSignInCard, canManageClockSignIn } from "./ClockSignInCard";
import { RemotePunchAdmin } from "./RemotePunchAdmin";
import type { HubSite, HubStaffEntry } from "./EmployeeHubPage";

function errMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function fmtDateTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : `${d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })} · ${d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
}

function kioskUrlFor(rawToken: string): string {
  const origin = typeof window !== "undefined" ? publicAppOrigin() : "";
  return `${origin}/#/clock/k/${rawToken}`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the legacy path
  }
  return false;
}

/**
 * Show-once reveal box for a raw kiosk token: the secret, the full kiosk
 * URL when it's a token, copy buttons, and the "write it down now"
 * warning. Exported for tests.
 */
export function KioskTokenReveal({
  title,
  secret,
  secretLabel,
  kioskUrl,
  warning,
  onDismiss,
}: {
  title: string;
  secret: string;
  secretLabel: string;
  kioskUrl?: string;
  warning: string;
  onDismiss: () => void;
}) {
  const [copied, setCopied] = useState("");
  const copy = async (what: "secret" | "url", text: string) => {
    if (await copyText(text)) {
      setCopied(what);
      setTimeout(() => setCopied(""), 2000);
    }
  };
  return (
    <div className="hub-inline-form" role="alert" style={{ marginBottom: 16 }}>
      <h3>{title}</h3>
      <p className="hub-sub">{warning}</p>
      <label>
        {secretLabel}
        <span className="hub-token-box" style={{ display: "block", marginTop: 6 }}>
          {secret}
        </span>
      </label>
      <div className="hub-form-actions">
        <button className="hub-btn" onClick={() => copy("secret", secret)}>
          <Copy size={16} /> {copied === "secret" ? "Copied!" : "Copy"}
        </button>
      </div>
      {kioskUrl && (
        <>
          <label style={{ marginTop: 8 }}>
            Kiosk URL — bookmark this on the house laptop
            <span className="hub-token-box" style={{ display: "block", marginTop: 6 }}>
              {kioskUrl}
            </span>
          </label>
          <div className="hub-form-actions">
            <button className="hub-btn" onClick={() => copy("url", kioskUrl)}>
              <Copy size={16} /> {copied === "url" ? "Copied!" : "Copy URL"}
            </button>
          </div>
        </>
      )}
      <div className="hub-form-actions">
        <button className="hub-btn primary" onClick={onDismiss}>
          <Check size={16} /> I've saved it — hide this
        </button>
      </div>
    </div>
  );
}

export function KioskAdmin({
  session,
  store,
  sites,
  staffList,
  initialTokens,
  initialSignIn,
}: {
  session: SessionUser;
  store: HrStore;
  sites: HubSite[];
  staffList: HubStaffEntry[];
  initialTokens?: KioskToken[];
  /** Seeds the clock sign-in card's first render (tests / SSR). */
  initialSignIn?: ClockSignInStatus[];
}) {
  const canTokens = hasPermission(session, "timeclock.manage_kiosk_credentials");
  const canRemote = hasPermission(session, "hub.manage_pay_settings");
  const canSignIn = canManageClockSignIn(session);
  const kiosk = useMemo(() => adaptKioskStore(store), [store]);
  const available = isKioskStoreAvailable(store);

  const [tokens, setTokens] = useState<KioskToken[]>(initialTokens ?? []);
  const [loading, setLoading] = useState(!initialTokens && available);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const [tokenSiteId, setTokenSiteId] = useState(sites[0]?.id ?? "");
  const [tokenLabel, setTokenLabel] = useState("");
  const [revealedToken, setRevealedToken] = useState<{ label: string; rawToken: string } | null>(null);

  const siteName = (siteId: string): string =>
    sites.find((s) => s.id === siteId)?.name ?? "Unknown site";

  const load = () => {
    if (!available) return;
    setLoading(true);
    setError("");
    (canTokens ? kiosk.listKioskTokens().catch(() => [] as KioskToken[]) : Promise.resolve([] as KioskToken[]))
      .then((t) => {
        setTokens(t);
        setLoading(false);
      })
      .catch((err) => {
        setError(errMessage(err, "Could not load kiosk settings."));
        setLoading(false);
      });
  };

  useEffect(load, [kiosk, available, canTokens]);

  const generateToken = async () => {
    if (!tokenSiteId) {
      setError("Pick the site this kiosk belongs to.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { rawToken } = await kiosk.generateKioskToken(tokenSiteId, tokenLabel.trim());
      setRevealedToken({ label: tokenLabel.trim() || siteName(tokenSiteId), rawToken });
      setTokenLabel("");
      load();
    } catch (err) {
      setError(errMessage(err, "Could not generate the token."));
    } finally {
      setBusy(false);
    }
  };

  const rotateToken = async (token: KioskToken) => {
    setBusy(true);
    setError("");
    try {
      const { rawToken } = await kiosk.rotateKioskToken(token.id);
      setRevealedToken({ label: token.label ?? siteName(token.siteId), rawToken });
      load();
    } catch (err) {
      setError(errMessage(err, "Could not rotate the token."));
    } finally {
      setBusy(false);
    }
  };

  const revokeToken = async (token: KioskToken) => {
    setBusy(true);
    setError("");
    try {
      await kiosk.revokeKioskToken(token.id);
      load();
    } catch (err) {
      setError(errMessage(err, "Could not revoke the token."));
    } finally {
      setBusy(false);
    }
  };

  if (!available && !initialTokens) {
    return (
      <section className="hub-card" aria-label="Kiosk admin">
        <h2>Kiosk</h2>
        <p className="hub-sub">
          The kiosk time clock is still being set up — pairing tokens and
          clock sign-in will be managed here once it's live.
        </p>
      </section>
    );
  }

  return (
    <section className="hub-card" aria-label="Kiosk admin">
      <h2>Kiosk</h2>
      <p className="hub-sub">
        Pair the house time-clock kiosks. Staff sign in with their employee
        number and the last 4 of their Social Security number — there are no
        PINs to hand out.
      </p>
      {error && <div className="hub-error" role="alert">{error}</div>}
      {loading ? (
        <p>Loading kiosk settings…</p>
      ) : (
        <>
          {canTokens && (
            <div style={{ marginBottom: 28 }}>
              <h3 style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <KeyRound size={18} aria-hidden="true" /> Pairing tokens
              </h3>
              <p className="hub-sub">
                One token per kiosk device. Anyone with the token URL can open
                that site's clock — rotate it if a device is lost.
              </p>
              {revealedToken && (
                <KioskTokenReveal
                  title={`New token for “${revealedToken.label}”`}
                  secret={revealedToken.rawToken}
                  secretLabel="Pairing token — shown once"
                  kioskUrl={kioskUrlFor(revealedToken.rawToken)}
                  warning="Copy the token and bookmark the URL on the house laptop now. It won't be shown again — if it's lost, rotate the token below."
                  onDismiss={() => setRevealedToken(null)}
                />
              )}
              <div className="hub-inline-form" style={{ marginBottom: 16 }}>
                <h3>Generate a token</h3>
                <div className="hub-form">
                  <label>
                    Site
                    <AppSelect
                      value={tokenSiteId}
                      onChange={setTokenSiteId}
                      options={sites.map((s) => ({ value: s.id, label: s.name }))}
                    />
                  </label>
                  <label>
                    Label
                    <input
                      value={tokenLabel}
                      onChange={(e) => setTokenLabel(e.target.value)}
                      placeholder="Maple House front desk"
                    />
                  </label>
                </div>
                <div className="hub-form-actions">
                  <button className="hub-btn primary" disabled={busy} onClick={generateToken}>
                    <Plus size={16} /> Generate token
                  </button>
                </div>
              </div>
              {tokens.length === 0 ? (
                <Empty title="No kiosk tokens" text="Generate the first token above to pair a kiosk." mark="quiet" />
              ) : (
                <ul className="hub-list">
                  {tokens.map((t) => (
                    <li className="hub-list-item" key={t.id}>
                      <div className="hub-item-main">
                        <span className="hub-item-title">
                          {t.label ?? "Untitled token"} · {siteName(t.siteId)}
                        </span>
                        <span className="hub-item-sub">
                          Created {fmtDateTime(t.createdAt)}
                          {t.lastUsedAt ? ` · last used ${fmtDateTime(t.lastUsedAt)}` : " · never used"}
                        </span>
                      </div>
                      <div className="hub-row">
                        {t.revokedAt || !t.active ? (
                          <span className="hub-status denied">Revoked</span>
                        ) : (
                          <>
                            <span className="hub-status approved">Active</span>
                            <button className="hub-btn" disabled={busy} onClick={() => rotateToken(t)} title="Issue a new token; the old one stops working">
                              <RefreshCw size={16} /> Rotate
                            </button>
                            <button className="hub-btn danger" disabled={busy} onClick={() => revokeToken(t)}>
                              <Ban size={16} /> Revoke
                            </button>
                          </>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {canSignIn && (
            <div style={{ marginBottom: 28 }}>
              <ClockSignInCard store={store} staffList={staffList} initialStatuses={initialSignIn} />
            </div>
          )}
          {canRemote && (
            <div style={{ marginTop: 28 }}>
              <RemotePunchAdmin
                session={session}
                store={store}
                staffList={staffList}
              />
            </div>
          )}
        </>
      )}
    </section>
  );
}
