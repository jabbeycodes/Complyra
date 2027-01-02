import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { inactivityPhase, logoffCountdownSeconds } from "./inactivity";
import "./inactivity.css";

export default function InactivityGuard({
  minutes,
  initialActivity,
  onActivity,
  onSignOut,
  children,
}: {
  minutes: number | null;
  initialActivity: number;
  onActivity: (time: number) => void;
  onSignOut: () => void;
  children: ReactNode;
}) {
  const lastActivity = useRef(initialActivity);
  const signedOut = useRef(false);
  const warning = useRef<HTMLDialogElement>(null);
  const stayButton = useRef<HTMLButtonElement>(null);
  const [countdown, setCountdown] = useState(0);
  const timeoutMs = minutes === null ? null : minutes * 60_000;
  const expired = timeoutMs !== null &&
    inactivityPhase(lastActivity.current, Date.now(), timeoutMs) === "expired";

  function expire() {
    if (signedOut.current) return;
    signedOut.current = true;
    onSignOut();
  }

  function registerActivity() {
    lastActivity.current = Date.now();
    onActivity(lastActivity.current);
    setCountdown(0);
  }

  useLayoutEffect(() => {
    function checkDeadline(showCountdown = true): boolean {
      if (signedOut.current) return true;
      const now = Date.now();
      if (timeoutMs === null) {
        if (showCountdown) setCountdown(0);
        return false;
      }
      const phase = inactivityPhase(lastActivity.current, now, timeoutMs);
      if (phase === "expired") {
        expire();
        return true;
      }
      if (showCountdown) {
        setCountdown(phase === "warning" ? logoffCountdownSeconds(lastActivity.current, now, timeoutMs) : 0);
      }
      return false;
    }

    function interact(event: Event) {
      // Script-driven events, focus changes and scrolling a record into view
      // cannot keep a signed-in session alive.
      if (!event.isTrusted) return;
      if (checkDeadline(false)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      // Interaction with the prompt itself must leave both buttons usable.
      if (event.target instanceof Node && warning.current?.contains(event.target)) return;
      registerActivity();
    }

    // "input" is text with no key press behind it: dictation, or a phone's own
    // date and time picker. Someone writing a note that way is not idle.
    const events = ["pointerdown", "pointermove", "keydown", "input", "touchstart", "wheel", "click"] as const;
    for (const event of events) window.addEventListener(event, interact, { capture: true, passive: false });
    const checkOnResume = () => { checkDeadline(); };
    document.addEventListener("visibilitychange", checkOnResume);
    window.addEventListener("pageshow", checkOnResume);
    const timer = timeoutMs === null ? undefined : window.setInterval(checkDeadline, 1000);
    if (!checkDeadline()) onActivity(lastActivity.current);
    return () => {
      for (const event of events) window.removeEventListener(event, interact, true);
      document.removeEventListener("visibilitychange", checkOnResume);
      window.removeEventListener("pageshow", checkOnResume);
      window.clearInterval(timer);
    };
  }, [timeoutMs, onActivity, onSignOut]);

  const showWarning = timeoutMs !== null && countdown > 0 && !expired;
  useLayoutEffect(() => {
    if (!showWarning || !warning.current || warning.current.open) return;
    warning.current.showModal();
    stayButton.current?.focus();
  }, [showWarning]);

  if (expired || signedOut.current) return null;

  return (
    <>
      {children}
      {showWarning && (
        <dialog
          ref={warning}
          className="modal idle-warning"
          aria-labelledby="idle-warning-title"
          aria-describedby="idle-warning-description"
          onCancel={(event) => event.preventDefault()}
        >
          <div className="modal-head">
            <h2 id="idle-warning-title">You’ll be signed out soon</h2>
          </div>
          <div className="modal-body">
            <p id="idle-warning-description">
              This session will end in <strong>{countdown} seconds</strong> to protect the records on this device.
            </p>
            <div className="modal-actions">
              <button type="button" className="button" onClick={expire}>Sign out now</button>
              <button
                ref={stayButton}
                type="button"
                className="button primary"
                onClick={(event) => {
                  if (!event.isTrusted) return;
                  warning.current?.close();
                  registerActivity();
                }}
              >
                Stay signed in
              </button>
            </div>
          </div>
        </dialog>
      )}
    </>
  );
}
