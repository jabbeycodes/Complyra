/**
 * T495: a staff member's sign-in lockout, in their Access panel. After 5
 * failed tries in 15 minutes sign-in pauses for that account; anyone whose
 * role holds members.unlock_sign_in (Administrator + HR by default) can see
 * the lock and clear it early. Each unlock is Activity-logged with the actor.
 */
import { useEffect, useState } from "react";
import { useData } from "../data/DataProvider";
import { canUnlockSignIn, SIGN_IN_FAILURE_LIMIT, type SignInLockStatus } from "../data/signInLockout";

export default function SignInLockControl({
  userId,
  name,
  onUnlocked,
}: {
  userId: string;
  name: string;
  onUnlocked: (message: string) => void;
}) {
  const { api, session } = useData();
  const allowed = Boolean(session && canUnlockSignIn(session.permissions) && api.getStaffSignInLock);
  const [status, setStatus] = useState<SignInLockStatus | null>(null);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!allowed || !api.getStaffSignInLock) return;
    let current = true;
    setLoadError("");
    api.getStaffSignInLock(userId)
      .then((next) => { if (current) setStatus(next); })
      .catch(() => { if (current) setLoadError("Could not check this person’s sign-in."); });
    return () => { current = false; };
  }, [allowed, api, userId, version]);

  if (!allowed) return null;
  if (loadError) return <p role="alert">{loadError}</p>;
  if (!status) return <p className="cell-sub">Checking sign-in…</p>;

  return (
    <div>
      {status.locked ? (
        <>
          <p role="status">
            Sign-in is locked for {name} after {SIGN_IN_FAILURE_LIMIT} failed tries.
            {status.lockedUntil && (
              <> It unlocks on its own at{" "}
                <time dateTime={status.lockedUntil}>
                  {new Date(status.lockedUntil).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                </time>.
              </>
            )}
          </p>
          <button className="button primary" type="button" disabled={busy} onClick={async () => {
            if (!api.unlockStaffSignIn) return;
            setBusy(true);
            setError("");
            try {
              await api.unlockStaffSignIn(userId);
              onUnlocked(`Sign-in unlocked for ${name}.`);
              setVersion((v) => v + 1);
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}>
            {busy ? "Unlocking…" : "Unlock sign-in"}
          </button>
        </>
      ) : (
        <p className="cell-sub">
          Sign-in is not locked.
          {status.recentFailures > 0 &&
            ` ${status.recentFailures} failed ${status.recentFailures === 1 ? "try" : "tries"} in the last 15 minutes.`}
        </p>
      )}
      {error && <p className="inline-error" role="alert">{error}</p>}
    </div>
  );
}
