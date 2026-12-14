/**
 * KioskClockPage.tsx — standalone punch-only time clock for a site kiosk.
 *
 * Route: #/clock/k/<token>. This page renders NOTHING from the rest of the
 * app: no nav, no sidebar, no links out. App.tsx early-returns to this page
 * when the hash matches, before the session-gated shell.
 *
 * Flow: token check -> employee number (keypad) -> last 4 of the SSN
 * (keypad) -> "is this you?" home with the staff photo -> action
 * (CLOCK IN / CLOCK OUT / BREAK / TRANSFER) -> per-action steps
 * (shift suggestion + EVV pick for clock-in, meal-break attestation for
 * clock-out) -> confirmation (auto-resets after 8s).
 *
 * T262: the credential is DERIVED from the staff record — employee number
 * (T261) + the last 4 of the Social Security number. The kiosk sends the
 * pair to verify_kiosk_credential and learns only yes/no: the expected last
 * 4 is never sent here, never rendered, never stored on the device, and the
 * typed digits are cleared the moment the check returns. A correct pair
 * returns a short-lived clock pass that every punch of this sign-in carries
 * (the server takes the staff member from the pass). The session — pass
 * included — clears on Done, after a confirmation, and after 90 seconds
 * without a touch on any signed-in step.
 *
 * Offline: signing in needs the server (nothing on the device can check the
 * pair). A punch whose submit fails with a NETWORK failure after a successful
 * sign-in is queued with its original time and its pass (kioskQueue) and
 * synced later; the server accepts it when its time sits inside that
 * sign-in's window. A punch the server REFUSES (already clocked in, sign-in
 * expired, ...) is never queued: the refusal is shown in plain words.
 *
 * A2 punch state: on every sign-in the kiosk first runs a sync pass, then
 * reads the person's SERVER-CONFIRMED punches (kiosk_punch_state, gated by
 * the token + clock pass) and lays any still-unconfirmed queued punches on
 * top (kioskReconcile). A server-confirmed clock-in always wins over a stale
 * local "not clocked in", so the worker is offered Clock Out, never a second
 * Clock In. A queued punch the server already holds leaves the queue without
 * being re-sent, and its "saved on this kiosk" note clears on screen.
 *
 * verification_method is stamped "kiosk_pin" server-side by the
 * submit_kiosk_punch RPC and the punch is flagged remote=false. There is no
 * webcam capture anywhere in the kiosk path.
 *
 * Store access goes through the KioskClient contract (./kioskClient). Tests
 * register a mock with setKioskClient; otherwise the page builds a real
 * client from the HrStore via ./kioskStoreAdapter.
 */

import { useCallback, useEffect, useState } from "react";
import "./kiosk.css";
import {
  KIOSK_SERVICE_TYPES,
  getRegisteredKioskClient,
  type KioskClient,
  type KioskIndividual,
  type KioskPunchInput,
  type KioskPunchKind,
  type KioskShiftStatus,
  type KioskShiftSuggestion,
  type KioskSite,
} from "./kioskClient";
import { createKioskClient } from "./kioskStoreAdapter";
import { enqueuePunch, listQueued, type QueuedPunch } from "./kioskQueue";
import { overlayPending, statusFromServer } from "./kioskReconcile";
import { useKioskSync } from "./useKioskSync";
import { isSupabaseConfigured } from "../../data";
import { recordKioskLateClockIn } from "../../data/localApi";

type Step =
  | "resolving"
  | "invalid"
  | "id"
  | "last4"
  | "home"
  | "today"
  | "action"
  | "clockin"
  | "attest"
  | "confirm";

interface Session {
  staffId: string;
  displayName: string;
  photoUrl: string | null;
  /** Clock pass for this sign-in; dropped with the session. */
  pass: string;
}

interface MealAttestation {
  mealBreakTaken: boolean;
  askedAt: string;
}

interface PunchIntent {
  kind: KioskPunchKind;
  attestation: MealAttestation | null;
}

interface ConfirmInfo {
  displayName: string;
  kindLabel: string;
  time: string;
  offline: boolean;
  /** Queue id of the punch when it was saved on this kiosk. */
  queueId: string | null;
}

const CONFIRM_RESET_MS = 8000;
/** Any signed-in step returns to the number pad after this long untouched. */
const SIGNED_IN_IDLE_MS = 90_000;
const SIGNED_IN_STEPS: readonly Step[] = ["home", "today", "action", "clockin", "attest"];

/** Plain kiosk copy for each refusal (T262). One message for both halves. */
export const KIOSK_CREDENTIAL_MESSAGES = {
  mismatch: "That employee number and last 4 don’t match our records.",
  missing:
    "Your staff record doesn’t have the last 4 of your Social Security number yet. Ask HR to add it, then you can clock in here.",
  locked: "Too many tries for this employee number. It’s locked for a bit.",
  offline:
    "This time clock can’t reach the server, so it can’t check your sign-in. Tell your manager the time you started or stopped so it can be added as a missed punch.",
} as const;

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? [parts[0][0], parts[parts.length - 1][0]] : [parts[0]?.[0] ?? "?"];
  return letters.join("").toUpperCase();
}

function looksOffline(err: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  const message = err instanceof Error ? err.message : String(err ?? "");
  return (
    err instanceof TypeError ||
    /failed to fetch|network|load failed|timed? ?out|aborted/i.test(message)
  );
}

/**
 * Plain words for a punch the server refused. Store errors may carry a
 * "Could not …:" prefix from the data layer; the kiosk shows only the reason.
 */
function punchRefusalMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const reason = raw.replace(/^Could not [^:]+:\s*/i, "").trim();
  return reason
    ? `That punch was not recorded. ${reason}`
    : "That punch was not recorded. Please try again or tell your manager.";
}
const PUNCH_KIND_LABELS: Record<KioskPunchKind, string> = {
  in: "Clocked in",
  out: "Clocked out",
  break_in: "Break started",
  break_out: "Break ended",
  transfer: "Transfer recorded",
};

function formatClockTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function formatCountdown(lockedUntil: string, now: number): string {
  const ms = new Date(lockedUntil).getTime() - now;
  if (ms <= 0) return "0:00";
  const totalSeconds = Math.ceil(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** Serialize the meal-break attestation for the punch's jsonb column. */
function serializeAttestation(attestation: MealAttestation): string {
  return JSON.stringify({
    meal_break_taken: attestation.mealBreakTaken,
    asked_at: attestation.askedAt,
  });
}

/* ------------------------- numeric keypad ------------------------------ */

function Keypad({
  onDigit,
  onBackspace,
  onClear,
  label,
}: {
  onDigit: (d: string) => void;
  onBackspace: () => void;
  onClear: () => void;
  label: string;
}) {
  return (
    <div className="kiosk-keypad" role="group" aria-label={label}>
      {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
        <button key={d} type="button" className="kiosk-key" onClick={() => onDigit(d)}>
          {d}
        </button>
      ))}
      <button type="button" className="kiosk-key kiosk-key-fn" onClick={onClear}>
        Clear
      </button>
      <button type="button" className="kiosk-key" onClick={() => onDigit("0")}>
        0
      </button>
      <button
        type="button"
        className="kiosk-key kiosk-key-fn"
        onClick={onBackspace}
        aria-label="Backspace"
      >
        ⌫
      </button>
    </div>
  );
}

/* ------------------------------ page ----------------------------------- */

export default function KioskClockPage({ token }: { token: string }) {
  const [step, setStep] = useState<Step>("resolving");
  const [client, setClient] = useState<KioskClient | null>(null);
  const [site, setSite] = useState<KioskSite | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [employeeNumber, setEmployeeNumber] = useState("");
  const [last4, setLast4] = useState("");
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [lockedUntil, setLockedUntil] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<KioskShiftStatus | null>(null);
  const [individuals, setIndividuals] = useState<KioskIndividual[]>([]);

  const [suggestion, setSuggestion] = useState<KioskShiftSuggestion | null>(null);
  const [customizing, setCustomizing] = useState(false);
  const [transferMode, setTransferMode] = useState(false);
  const [serviceType, setServiceType] = useState<string>("");
  const [individualId, setIndividualId] = useState<string>("");

  const [punchBusy, setPunchBusy] = useState(false);
  const [confirmInfo, setConfirmInfo] = useState<ConfirmInfo | null>(null);

  const { pendingCount, pending, syncNow, refreshCount } = useKioskSync(client);

  /* ---- token resolution + client bootstrap (mount / token change) ---- */
  useEffect(() => {
    let cancelled = false;
    setStep("resolving");
    setError(null);
    setSite(null);
    setClient(null);
    const boot = async () => {
      const registered = getRegisteredKioskClient();
      if (registered) {
        const resolved = await registered.resolveKioskToken(token);
        if (cancelled) return;
        setClient(registered);
        setSite(resolved);
        setStep("id");
        return;
      }
      const bootstrapped = await createKioskClient(token);
      if (cancelled) return;
      setClient(bootstrapped.client);
      setSite({
        siteId: bootstrapped.siteId,
        siteName: bootstrapped.siteName,
        agencyId: bootstrapped.agencyId,
      });
      setStep("id");
    };
    boot().catch(() => {
      if (!cancelled) setStep("invalid");
    });
    return () => {
      cancelled = true;
    };
  }, [token]);

  /* ---- lockout countdown ticker ---- */
  useEffect(() => {
    if (!lockedUntil) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [lockedUntil]);

  const resetToId = useCallback(() => {
    setEmployeeNumber("");
    setLast4("");
    setLockedUntil(null);
    setSession(null);
    setStatus(null);
    setSuggestion(null);
    setCustomizing(false);
    setTransferMode(false);
    setServiceType("");
    setIndividualId("");
    setConfirmInfo(null);
    setError(null);
    setStep("id");
  }, []);

  /* ---- confirmation auto-reset ---- */
  useEffect(() => {
    if (step !== "confirm") return;
    const timer = window.setTimeout(() => resetToId(), CONFIRM_RESET_MS);
    return () => window.clearTimeout(timer);
  }, [step, resetToId]);

  /* ---- signed-in idle reset ----
   * Every signed-in step holds an identified staff member (and their clock
   * pass) on a shared device, so it times out back to the number pad. Any
   * touch bumps the timer. */
  const [idleBump, setIdleBump] = useState(0);
  useEffect(() => {
    if (!SIGNED_IN_STEPS.includes(step)) return;
    const timer = window.setTimeout(() => resetToId(), SIGNED_IN_IDLE_MS);
    return () => window.clearTimeout(timer);
  }, [step, idleBump, resetToId]);

  /**
   * A2: the person's status = the SERVER-CONFIRMED state (token + clock pass)
   * with their still-unconfirmed queued punches laid on top. Falls back to
   * fetchKioskStatus for clients without the pass-gated read.
   */
  const loadStatus = useCallback(
    async (
      activeClient: KioskClient,
      who: Pick<Session, "staffId" | "pass">,
      siteId: string,
      shiftLabel: string | null,
    ) => {
      let base: KioskShiftStatus | null = null;
      if (activeClient.fetchKioskPunchState) {
        try {
          base = statusFromServer(
            await activeClient.fetchKioskPunchState(token, who.pass),
            shiftLabel,
          );
        } catch {
          base = null;
        }
      }
      if (!base) {
        const fallback = await activeClient.fetchKioskStatus(who.staffId, siteId);
        base = {
          ...fallback,
          scheduledShiftLabel: fallback.scheduledShiftLabel ?? shiftLabel,
        };
      }
      const queued: QueuedPunch[] = await listQueued().catch(() => []);
      const next = overlayPending(base, queued, who.staffId);
      setStatus(next);
      return next;
    },
    [token],
  );

  const loadIndividuals = useCallback(
    async (
      activeClient: KioskClient,
      siteId: string,
      extra: KioskShiftSuggestion | null,
    ) => {
      const people = await activeClient
        .fetchKioskIndividuals(siteId)
        .catch(() => [] as KioskIndividual[]);
      if (extra?.individualId && !people.some((p) => p.id === extra.individualId)) {
        people.push({
          id: extra.individualId,
          name: extra.individualName ?? extra.individualId,
        });
      }
      setIndividuals(people);
    },
    [],
  );

  /* ------------------------------- ID step ------------------------------ */

  const handleIdContinue = () => {
    if (!employeeNumber.trim()) {
      setError("Enter your employee number to continue.");
      return;
    }
    setError(null);
    setStep("last4");
  };

  /* ---------------------------- last-4 step ------------------------------ */

  const handleLast4Submit = async () => {
    if (verifyBusy || last4.length !== 4 || !site || !client) return;
    setVerifyBusy(true);
    setError(null);
    const typed = last4;
    // The typed digits leave the screen state immediately, whatever happens.
    setLast4("");
    try {
      const result = await client.verifyKioskCredential(token, employeeNumber.trim(), typed);
      if (result.ok) {
        const nextSession: Session = {
          staffId: result.staffId,
          displayName: result.displayName,
          photoUrl: result.photoUrl,
          pass: result.pass,
        };
        setSession(nextSession);
        setLockedUntil(null);
        const suggestionPromise = client
          .suggestKioskShift(result.staffId, site.siteId)
          .catch(() => null);
        // A2: reconcile before showing any state — flush/confirm the queue,
        // then read this person's server-confirmed punches.
        const [nextSuggestion] = await Promise.all([
          suggestionPromise,
          syncNow().catch(() => undefined),
        ]);
        await loadStatus(
          client,
          nextSession,
          site.siteId,
          nextSuggestion?.shiftLabel ?? null,
        );
        setSuggestion(nextSuggestion);
        void loadIndividuals(client, site.siteId, nextSuggestion);
        // Post-identity landing: the kiosk home with the staff photo (the
        // "is this you?" check) + Time Clock and a read-only today view. The
        // kiosk token is punch-scoped by design — it has no role and no app
        // session — so clinical tiles (MAR, ISP, notes) are NOT offered here.
        setStep("home");
      } else if (result.reason === "locked") {
        setLockedUntil(result.lockedUntil ?? null);
        setError(KIOSK_CREDENTIAL_MESSAGES.locked);
      } else if (result.reason === "bad_token") {
        setStep("invalid");
      } else if (result.reason === "credential_missing") {
        // No fallback: the credential cannot work until HR adds the last 4.
        setEmployeeNumber("");
        setStep("id");
        setError(KIOSK_CREDENTIAL_MESSAGES.missing);
      } else {
        const left = result.attemptsLeft;
        setError(
          typeof left === "number"
            ? `${KIOSK_CREDENTIAL_MESSAGES.mismatch} ${left} ${left === 1 ? "try" : "tries"} left before this number is locked.`
            : KIOSK_CREDENTIAL_MESSAGES.mismatch,
        );
      }
    } catch (err) {
      setError(
        looksOffline(err)
          ? KIOSK_CREDENTIAL_MESSAGES.offline
          : "Something went wrong. Check the connection and try again.",
      );
    } finally {
      setVerifyBusy(false);
    }
  };

  /* ---------------------------- action step ----------------------------- */

  const beginClockIn = () => {
    if (!session) return;
    setError(null);
    setCustomizing(false);
    setTransferMode(false);
    setServiceType(suggestion?.serviceType ?? "");
    setIndividualId(suggestion?.individualId ?? "");
    setStep("clockin");
  };

  const beginClockOut = () => {
    setError(null);
    setStep("attest");
  };

  const beginBreak = () => {
    if (!status) return;
    setError(null);
    void submitPunch({
      kind: status.onBreak ? "break_out" : "break_in",
      attestation: null,
    });
  };

  const beginTransfer = () => {
    if (!status?.clockedIn) return;
    setError(null);
    setCustomizing(true);
    setTransferMode(true);
    setServiceType("");
    setIndividualId("");
    setStep("clockin");
  };

  const confirmClockInDetails = () => {
    setError(null);
    void submitPunch({ kind: transferMode ? "transfer" : "in", attestation: null });
  };

  const handleAttestation = (mealBreakTaken: boolean) => {
    void submitPunch({
      kind: "out",
      attestation: { mealBreakTaken, askedAt: new Date().toISOString() },
    });
  };

  /* --------------------------- punch submit ----------------------------- */

  const submitPunch = async (nextIntent: PunchIntent) => {
    if (!session || !site || !client || punchBusy) return;
    setPunchBusy(true);
    const punchedAt = new Date().toISOString();
    const evvKinds: KioskPunchKind[] = ["in", "transfer"];
    const input: KioskPunchInput = {
      staffId: session.staffId,
      pass: session.pass,
      siteId: site.siteId,
      kind: nextIntent.kind,
      punchedAt,
      serviceType: evvKinds.includes(nextIntent.kind) && serviceType ? serviceType : null,
      individualId: evvKinds.includes(nextIntent.kind) && individualId ? individualId : null,
      // Verification ('kiosk_pin') and remote=false are stamped server-side
      // by the submit_kiosk_punch RPC — the token authenticates the device,
      // the clock pass the person.
      offline: false,
      attestation: nextIntent.attestation
        ? serializeAttestation(nextIntent.attestation)
        : null,
      note: nextIntent.kind === "transfer" ? "Service/individual transfer at kiosk" : null,
    };
    let offline = false;
    let queueId: string | null = null;
    try {
      await client.submitKioskPunch(token, input);
    } catch (err) {
      if (!looksOffline(err)) {
        // The server answered and refused (already clocked in, sign-in
        // expired, ...). Queuing it would show "saved on this kiosk" for a
        // punch that will never sync — say why instead, and re-read the
        // state so the buttons match the server.
        setError(punchRefusalMessage(err));
        setPunchBusy(false);
        setStep("action");
        try {
          await loadStatus(client, session, site.siteId, suggestion?.shiftLabel ?? null);
        } catch {
          // Keep the current state; the refusal is already on screen.
        }
        return;
      }
      try {
        queueId = await enqueuePunch(input, token);
        offline = true;
        // Show it as pending first, then try to deliver it right away: if
        // the punch did reach the server (only the answer was lost), the
        // pass confirms it and the note clears on screen.
        await refreshCount();
        void syncNow();
      } catch {
        // Queue unavailable too — the punch is still acknowledged on screen;
        // the failed submit is surfaced so staff can tell a manager.
        setError("Punch could not be sent or saved. Please tell your manager.");
      }
    }
    // The 5-minute kiosk grace only flags the punch. The point uses the
    // saved lateness minutes, and only after the punch itself is stored.
    // A queued offline punch does not add a point.
    if (nextIntent.kind === "in" && !offline && suggestion?.startsAt) {
      const late = {
        agencyId: site.agencyId,
        staffId: session.staffId,
        siteId: site.siteId,
        scheduledStart: suggestion.startsAt,
        punchedAt,
        sourceKey: `late_clock_in:kiosk:${session.staffId}:${punchedAt}`,
      };
      try {
        if (client.noteKioskLateClockIn) {
          await client.noteKioskLateClockIn(token, late);
        } else if (!isSupabaseConfigured()) {
          await recordKioskLateClockIn(late);
        }
      } catch {
        // The punch is already saved. A missed point must not undo it.
      }
    }
    setConfirmInfo({
      displayName: session.displayName,
      kindLabel: PUNCH_KIND_LABELS[nextIntent.kind],
      time: formatClockTime(punchedAt),
      offline,
      queueId,
    });
    setPunchBusy(false);
    setStep("confirm");
    // Refresh status for the next person at this kiosk.
    try {
      await loadStatus(client, session, site.siteId, suggestion?.shiftLabel ?? null);
    } catch {
      // Non-fatal; the confirmation already went through.
    }
  };

  /* ---- A2: keep the shown state in step with the queue ----
   * When a sync pass confirms or delivers a queued punch, the pending list
   * changes: the confirmation note flips from "saved on this kiosk" to
   * "sent", and a signed-in person's status is re-read — no reload, no
   * second sign-in. */
  const confirmStillQueued =
    confirmInfo?.queueId != null && pending.some((r) => r.id === confirmInfo.queueId);
  const pendingKey = pending.map((r) => r.id).join(",");
  useEffect(() => {
    if (!client || !site || !session || !SIGNED_IN_STEPS.includes(step)) return;
    void loadStatus(client, session, site.siteId, suggestion?.shiftLabel ?? null).catch(
      () => undefined,
    );
    // Only queue changes trigger this re-read (the session/step are read
    // as they are at that moment).
  }, [pendingKey]);

  /* -------------------------------- render ------------------------------ */

  const siteName = site?.siteName ?? "Time clock";

  return (
    <div className="kiosk" onPointerDown={() => setIdleBump((value) => value + 1)}>
      <div className="kiosk-wrap">
        <header className="kiosk-header">
          <div className="kiosk-brand">ComplyRer Time Clock</div>
          <h1 className="kiosk-site">{siteName}</h1>
        </header>

        {error && (
          <div className="kiosk-error" role="alert">
            {error}
          </div>
        )}

        {step === "resolving" && (
          <div className="kiosk-panel">
            <p className="kiosk-big">Checking this kiosk link…</p>
          </div>
        )}

        {step === "invalid" && (
          <div className="kiosk-panel">
            <p className="kiosk-big">This kiosk link isn’t valid.</p>
            <p className="kiosk-muted">
              Ask your manager for the current kiosk link for this house.
            </p>
          </div>
        )}

        {step === "id" && (
          <div className="kiosk-panel">
            <label className="kiosk-label" htmlFor="kiosk-employee-id">
              Employee number
            </label>
            <input
              id="kiosk-employee-id"
              className="kiosk-input"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={employeeNumber}
              onChange={(e) => setEmployeeNumber(e.target.value.replace(/\D/g, "").slice(0, 12))}
              onKeyDown={(e) => {
                // IME-safe Enter (modern-web-guidance: ime-safe-enter-submit):
                // an Enter that confirms an IME composition candidate must not
                // submit. React's synthetic event does not copy isComposing,
                // so read it from nativeEvent. keyCode 229 covers Safari's
                // out-of-order delivery.
                if (
                  e.key === "Enter" &&
                  !e.nativeEvent.isComposing &&
                  e.keyCode !== 229
                )
                  handleIdContinue();
              }}
              placeholder="Enter your employee number"
            />
            <Keypad
              label="Employee number keypad"
              onDigit={(d) => setEmployeeNumber((v) => (v + d).slice(0, 12))}
              onBackspace={() => setEmployeeNumber((v) => v.slice(0, -1))}
              onClear={() => setEmployeeNumber("")}
            />
            <button
              type="button"
              className="kiosk-btn kiosk-btn-primary"
              onClick={handleIdContinue}
              disabled={!employeeNumber.trim()}
            >
              Continue
            </button>
          </div>
        )}

        {step === "last4" && (
          <div className="kiosk-panel">
            <p className="kiosk-big">Last 4 of your Social Security number</p>
            <p className="kiosk-muted">Employee number {employeeNumber}</p>
            <div className="kiosk-pin-dots" aria-label={`${last4.length} of 4 digits entered`}>
              {[0, 1, 2, 3].map((i) => (
                <span key={i} className={i < last4.length ? "on" : ""} />
              ))}
            </div>
            {lockedUntil ? (
              <div className="kiosk-lockout" role="alert">
                <p className="kiosk-big">Locked</p>
                <p className="kiosk-muted">
                  Try again in {formatCountdown(lockedUntil, nowMs)}.
                </p>
                <button
                  type="button"
                  className="kiosk-btn kiosk-btn-ghost"
                  onClick={resetToId}
                >
                  Start over
                </button>
              </div>
            ) : (
              <>
                <Keypad
                  label="Last 4 keypad"
                  onDigit={(d) => setLast4((v) => (v + d).slice(0, 4))}
                  onBackspace={() => setLast4((v) => v.slice(0, -1))}
                  onClear={() => setLast4("")}
                />
                <button
                  type="button"
                  className="kiosk-btn kiosk-btn-primary"
                  onClick={() => void handleLast4Submit()}
                  disabled={last4.length !== 4 || verifyBusy}
                >
                  {verifyBusy ? "Checking…" : "Sign in"}
                </button>
                <button
                  type="button"
                  className="kiosk-btn kiosk-btn-ghost"
                  onClick={() => {
                    setLast4("");
                    setLockedUntil(null);
                    setError(null);
                    setStep("id");
                  }}
                >
                  Back
                </button>
              </>
            )}
          </div>
        )}

        {step === "home" && session && (
          <div className="kiosk-panel">
            <div className="kiosk-identity" data-testid="kiosk-identity">
              {session.photoUrl ? (
                <img
                  className="kiosk-photo"
                  src={session.photoUrl}
                  alt={`Photo of ${session.displayName}`}
                />
              ) : (
                <span className="kiosk-photo kiosk-photo-initials" role="img" aria-label={`No photo on file for ${session.displayName}`}>
                  {initialsOf(session.displayName)}
                </span>
              )}
              <p className="kiosk-big">Welcome, {session.displayName}</p>
              <p className="kiosk-muted">Not you? Tap “Done / switch user”.</p>
            </div>
            <p className="kiosk-muted">
              {siteName} ·{" "}
              {new Intl.DateTimeFormat("en-US", {
                timeZone: "America/Chicago",
                weekday: "long",
                month: "long",
                day: "numeric",
                hour: "numeric",
                minute: "2-digit",
                hour12: true,
              }).format(new Date())}{" "}
              Central
            </p>
            <div className="kiosk-tiles">
              <button
                type="button"
                className="kiosk-tile"
                onClick={() => setStep("action")}
              >
                <strong>Time Clock</strong>
                <span>Clock in, clock out, breaks and transfers</span>
              </button>
              <button
                type="button"
                className="kiosk-tile"
                onClick={() => setStep("today")}
              >
                <strong>Today at this home</strong>
                <span>Your shift status and who lives here</span>
              </button>
            </div>
            <p className="kiosk-muted">
              Medication passes, ISP data and shift notes live in the ComplyRer
              mobile view — sign in on your phone or this tablet's browser for
              those.
            </p>
            <button
              type="button"
              className="kiosk-btn kiosk-btn-ghost"
              onClick={resetToId}
            >
              Done / switch user
            </button>
          </div>
        )}

        {step === "today" && session && (
          <div className="kiosk-panel">
            <p className="kiosk-big">Today at {siteName}</p>
            <p className="kiosk-muted">
              {new Intl.DateTimeFormat("en-US", {
                timeZone: "America/Chicago",
                weekday: "long",
                month: "long",
                day: "numeric",
                hour: "numeric",
                minute: "2-digit",
                hour12: true,
              }).format(new Date())}{" "}
              Central
            </p>
            <div className="kiosk-status">
              <p>
                <strong>{session.displayName}</strong>
              </p>
              {status?.clockedIn ? (
                <p>
                  Clocked in since{" "}
                  <strong>{status.sinceIso ? formatClockTime(status.sinceIso) : "—"}</strong>
                  {status.onBreak && status.breakSinceIso && (
                    <> · on break since {formatClockTime(status.breakSinceIso)}</>
                  )}
                </p>
              ) : (
                <p>Not clocked in.</p>
              )}
              {status?.scheduledShiftLabel ? (
                <p className="kiosk-muted">Today’s shift: {status.scheduledShiftLabel}</p>
              ) : (
                <p className="kiosk-muted">No published shift for today.</p>
              )}
            </div>
            <div className="kiosk-today-people">
              <p className="kiosk-label">Individuals at this home</p>
              {individuals.length === 0 && (
                <p className="kiosk-muted">No Individuals listed for this home.</p>
              )}
              {individuals.map((person) => (
                <p key={person.id} className="kiosk-today-person">
                  {person.name}
                </p>
              ))}
            </div>
            <button
              type="button"
              className="kiosk-btn kiosk-btn-ghost"
              onClick={() => setStep("home")}
            >
              Back
            </button>
            <button
              type="button"
              className="kiosk-btn kiosk-btn-ghost"
              onClick={resetToId}
            >
              Done / switch user
            </button>
          </div>
        )}

        {step === "action" && session && (
          <div className="kiosk-panel">
            <p className="kiosk-big">Hi, {session.displayName}</p>
            <div className="kiosk-status">
              {status?.clockedIn ? (
                <p>
                  Clocked in since{" "}
                  <strong>{status.sinceIso ? formatClockTime(status.sinceIso) : "—"}</strong>
                  {status.onBreak && status.breakSinceIso && (
                    <>
                      {" "}· on break since {formatClockTime(status.breakSinceIso)}
                    </>
                  )}
                </p>
              ) : (
                <p>Not clocked in.</p>
              )}
              {status?.scheduledShiftLabel && (
                <p className="kiosk-muted">Today’s shift: {status.scheduledShiftLabel}</p>
              )}
            </div>
            <div className="kiosk-actions">
              <button
                type="button"
                className="kiosk-btn kiosk-btn-clockin"
                onClick={beginClockIn}
                disabled={status?.clockedIn || punchBusy}
              >
                CLOCK IN
              </button>
              <button
                type="button"
                className="kiosk-btn kiosk-btn-clockout"
                onClick={beginClockOut}
                disabled={!status?.clockedIn || punchBusy}
              >
                CLOCK OUT
              </button>
              <button
                type="button"
                className="kiosk-btn kiosk-btn-break"
                onClick={beginBreak}
                disabled={!status?.clockedIn || punchBusy}
              >
                {status?.onBreak ? "END BREAK" : "BREAK"}
              </button>
              {status?.clockedIn && (
                <button
                  type="button"
                  className="kiosk-btn kiosk-btn-ghost"
                  onClick={beginTransfer}
                >
                  TRANSFER
                </button>
              )}
            </div>
            <button
              type="button"
              className="kiosk-btn kiosk-btn-ghost"
              onClick={resetToId}
            >
              Done
            </button>
          </div>
        )}

        {step === "clockin" && session && (
          <div className="kiosk-panel">
            <p className="kiosk-big">
              {transferMode || customizing ? "Shift details" : "Confirm your shift"}
            </p>
            {suggestion && !customizing ? (
              <div className="kiosk-suggest">
                <p className="kiosk-suggest-label">{suggestion.shiftLabel}</p>
                {suggestion.serviceType && <p>Service: {suggestion.serviceType}</p>}
                {suggestion.individualName && <p>Individual: {suggestion.individualName}</p>}
                {!suggestion.serviceType && !suggestion.individualName && (
                  <p className="kiosk-muted">No service details on file for this shift.</p>
                )}
                <button
                  type="button"
                  className="kiosk-btn kiosk-btn-primary"
                  onClick={confirmClockInDetails}
                  disabled={punchBusy}
                >
                  {punchBusy ? "Recording…" : "CONFIRM"}
                </button>
                <button
                  type="button"
                  className="kiosk-btn kiosk-btn-ghost"
                  onClick={() => setCustomizing(true)}
                >
                  Change
                </button>
              </div>
            ) : (
              <div className="kiosk-form">
                {!suggestion && !customizing && (
                  <p className="kiosk-muted">
                    No scheduled shift found — choose the details for this punch.
                  </p>
                )}
                <label className="kiosk-label" htmlFor="kiosk-service-type">
                  Service type
                </label>
                <select
                  id="kiosk-service-type"
                  className="kiosk-input"
                  value={serviceType}
                  onChange={(e) => setServiceType(e.target.value)}
                >
                  <option value="">Choose a service type…</option>
                  {KIOSK_SERVICE_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                <label className="kiosk-label" htmlFor="kiosk-individual">
                  Individual served
                </label>
                <select
                  id="kiosk-individual"
                  className="kiosk-input"
                  value={individualId}
                  onChange={(e) => setIndividualId(e.target.value)}
                >
                  <option value="">Choose an individual…</option>
                  {individuals.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="kiosk-btn kiosk-btn-primary"
                  onClick={confirmClockInDetails}
                  disabled={punchBusy}
                >
                  {punchBusy ? "Recording…" : "CONFIRM"}
                </button>
                {suggestion && (
                  <button
                    type="button"
                    className="kiosk-btn kiosk-btn-ghost"
                    onClick={() => {
                      setServiceType(suggestion.serviceType ?? "");
                      setIndividualId(suggestion.individualId ?? "");
                      setCustomizing(false);
                    }}
                  >
                    Use suggestion
                  </button>
                )}
              </div>
            )}
            <button
              type="button"
              className="kiosk-btn kiosk-btn-ghost"
              onClick={() => setStep("action")}
            >
              Back
            </button>
          </div>
        )}

        {step === "attest" && (
          <div className="kiosk-panel">
            <p className="kiosk-big">Did you take your 30-minute meal break?</p>
            <div className="kiosk-actions">
              <button
                type="button"
                className="kiosk-btn kiosk-btn-clockin"
                onClick={() => handleAttestation(true)}
                disabled={punchBusy}
              >
                YES
              </button>
              <button
                type="button"
                className="kiosk-btn kiosk-btn-clockout"
                onClick={() => handleAttestation(false)}
                disabled={punchBusy}
              >
                NO
              </button>
            </div>
            <button
              type="button"
              className="kiosk-btn kiosk-btn-ghost"
              onClick={() => setStep("action")}
            >
              Back
            </button>
          </div>
        )}

        {step === "confirm" && confirmInfo && (
          <div className="kiosk-panel kiosk-confirm">
            <div className="kiosk-check" aria-hidden="true">
              ✓
            </div>
            <p className="kiosk-big">{confirmInfo.kindLabel}</p>
            <p className="kiosk-confirm-name">{confirmInfo.displayName}</p>
            <p className="kiosk-muted">{confirmInfo.time}</p>
            {confirmInfo.offline &&
              (confirmStillQueued ? (
                <p className="kiosk-note">
                  Saved on this kiosk — will sync when the connection returns.
                </p>
              ) : (
                <p className="kiosk-note" data-testid="kiosk-synced-note">
                  Sent — it’s on your timecard now.
                </p>
              ))}
            <button
              type="button"
              className="kiosk-btn kiosk-btn-primary"
              onClick={resetToId}
            >
              Done
            </button>
          </div>
        )}

        <footer className="kiosk-footer">
          {pendingCount > 0 && (
            <span className="kiosk-pending">
              {pendingCount} {pendingCount === 1 ? "punch" : "punches"} waiting to sync
            </span>
          )}
        </footer>
      </div>
    </div>
  );
}
