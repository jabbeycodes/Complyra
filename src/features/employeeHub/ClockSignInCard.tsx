/**
 * ClockSignInCard — T262 (Joshua, 2026-12-13). A staff member signs in at
 * the house kiosk with their EMPLOYEE NUMBER (T261) and the LAST 4 of their
 * Social Security number. The credential is derived from the staff record:
 * there is no PIN to issue, reset or reveal.
 *
 * This card is HR's side of it, gated like T263's masked SSN (HR or
 * administrator holding members.invite; the clock_sign_in_manage RPC enforces
 * the same seat). For each staff member it shows where the last 4 comes from
 * — the signed Applicant Cover Sheet, or an HR entry — or that it is MISSING
 * (the kiosk tells that person to ask HR). HR adds or corrects it here with a
 * masked field; the digits are never shown, never returned by the server,
 * and the field is cleared the moment it is sent. Every change is written to
 * Activity by the server. A number locked after 5 wrong tries can be cleared.
 */
import { useEffect, useState } from "react";
import { Check, KeyRound, Unlock } from "lucide-react";
import type { ClockSignInStatus } from "../../data/hr";
import { CLOCK_SIGN_IN_ROLES, type HrStore } from "../../data/hrStore";
import { hasPermission } from "../../data/permissions";
import type { SessionUser } from "../../data/types";
import type { HubStaffEntry } from "./EmployeeHubPage";

/** The HR seat for SSN-derived values (mirrors private.can_manage_candidates). */
export function canManageClockSignIn(session: SessionUser): boolean {
  return CLOCK_SIGN_IN_ROLES.includes(session.roleKey) && hasPermission(session, "members.invite");
}

function errMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function sourceLabel(source: ClockSignInStatus["last4Source"]): string {
  if (source === "cover_sheet") return "Last 4 on file · from the signed cover sheet";
  if (source === "hr") return "Last 4 on file · entered by HR";
  return "Missing last 4 — kiosk sign-in won’t work until HR adds it";
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function ClockSignInCard({
  store,
  staffList,
  initialStatuses,
}: {
  store: HrStore;
  staffList: HubStaffEntry[];
  /** Seeds the first render (tests / SSR). */
  initialStatuses?: ClockSignInStatus[];
}) {
  const [statuses, setStatuses] = useState<ClockSignInStatus[]>(initialStatuses ?? []);
  const [loading, setLoading] = useState(!initialStatuses);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [digits, setDigits] = useState("");

  useEffect(() => {
    let cancelled = false;
    if (!initialStatuses) setLoading(true);
    setError("");
    store
      .listClockSignIn()
      .then((rows) => {
        if (cancelled) return;
        setStatuses(rows);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(errMessage(err, "Could not load clock sign-in status."));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [store, initialStatuses]);

  const statusOf = (id: string): ClockSignInStatus | undefined => statuses.find((s) => s.staffId === id);
  const nameOf = (id: string): string =>
    staffList.find((s) => s.userId === id)?.fullName || statusOf(id)?.fullName || "this staff member";

  const replace = (row: ClockSignInStatus) =>
    setStatuses((prev) => [...prev.filter((s) => s.staffId !== row.staffId), row]);

  const run = async (action: () => Promise<ClockSignInStatus>, done: string) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      replace(await action());
      setNotice(done);
      setEditingId(null);
    } catch (err) {
      setError(errMessage(err, "Could not update clock sign-in."));
    } finally {
      setBusy(false);
    }
  };

  const save = (staffId: string) => {
    // The digits leave component state before the request resolves.
    const typed = digits;
    setDigits("");
    const had = statusOf(staffId)?.last4Source != null;
    void run(
      () => store.setClockSsnLast4(staffId, typed),
      had
        ? `Last 4 corrected for ${nameOf(staffId)}. The old combination stopped working.`
        : `Last 4 added for ${nameOf(staffId)}. They can sign in at the kiosk now.`,
    );
  };

  const rows = staffList
    .map((s) => ({ staff: s, status: statusOf(s.userId) }))
    .sort((a, b) => {
      const ma = a.status?.last4Source == null ? 0 : 1;
      const mb = b.status?.last4Source == null ? 0 : 1;
      return ma - mb || a.staff.fullName.localeCompare(b.staff.fullName);
    });
  const missing = rows.filter((r) => r.status?.last4Source == null).length;

  return (
    <section className="hub-card" aria-label="Kiosk clock sign-in">
      <h3 style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <KeyRound size={18} aria-hidden="true" /> Kiosk clock sign-in
      </h3>
      <p className="hub-sub">
        Staff clock in and out at the kiosk with their employee number and the
        last 4 of their Social Security number. Nothing is issued: changing an
        employee number (Pay settings) or correcting the last 4 here replaces
        the old combination at once. The last 4 comes from the signed cover
        sheet when there is one; add or correct it here when there isn&apos;t.
        It is never shown back.
      </p>
      {error && <div className="hub-error" role="alert">{error}</div>}
      {notice && <p className="hub-sub" role="status">{notice}</p>}
      {loading ? (
        <p>Loading clock sign-in…</p>
      ) : (
        <>
          <p className="hub-sub" data-testid="clock-sign-in-missing">
            {missing === 0
              ? "Everyone has a last 4 on file."
              : `${missing} ${missing === 1 ? "person is" : "people are"} missing a last 4 and can’t sign in at the kiosk yet.`}
          </p>
          <ul className="hub-list" aria-label="Clock sign-in status">
            {rows.map(({ staff, status }) => {
              const locked = status?.lockedUntil && Date.parse(status.lockedUntil) > Date.now();
              return (
                <li className="hub-list-item" key={staff.userId} data-testid="clock-sign-in-row">
                  <div className="hub-item-main">
                    <span className="hub-item-title">
                      {staff.fullName}
                      {status?.employeeNumber != null ? ` · Employee #${status.employeeNumber}` : " · No employee number yet"}
                    </span>
                    <span className="hub-item-sub">{sourceLabel(status?.last4Source ?? null)}</span>
                    {editingId === staff.userId && (
                      <div className="hub-inline-form" style={{ marginTop: 8 }}>
                        <label>
                          Last 4 of the Social Security number
                          <input
                            type="password"
                            inputMode="numeric"
                            autoComplete="off"
                            maxLength={4}
                            value={digits}
                            onChange={(e) => setDigits(e.target.value.replace(/\D/g, "").slice(0, 4))}
                            aria-describedby={`last4-help-${staff.userId}`}
                          />
                        </label>
                        <p className="hub-sub" id={`last4-help-${staff.userId}`}>
                          Masked as you type. Saved to {staff.fullName}&apos;s staff record and logged to Activity without the digits.
                        </p>
                        <div className="hub-form-actions">
                          <button
                            className="hub-btn primary"
                            disabled={busy || digits.length !== 4}
                            onClick={() => save(staff.userId)}
                          >
                            <Check size={16} /> Save last 4
                          </button>
                          <button
                            className="hub-btn"
                            onClick={() => {
                              setEditingId(null);
                              setDigits("");
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="hub-row">
                    {status?.last4Source == null ? (
                      <span className="hub-status denied">Missing</span>
                    ) : (
                      <span className="hub-status approved">Ready</span>
                    )}
                    {locked && (
                      <button
                        className="hub-btn"
                        disabled={busy}
                        title={`Locked after 5 wrong tries, until ${fmtTime(status!.lockedUntil!)}`}
                        onClick={() =>
                          void run(() => store.unlockClockSignIn(staff.userId), `Kiosk sign-in unlocked for ${staff.fullName}.`)
                        }
                      >
                        <Unlock size={16} /> Unlock
                      </button>
                    )}
                    <button
                      className="hub-btn"
                      disabled={busy}
                      onClick={() => {
                        setEditingId(staff.userId);
                        setDigits("");
                        setError("");
                        setNotice("");
                      }}
                    >
                      {status?.last4Source == null ? "Add last 4" : "Correct last 4"}
                    </button>
                    {status?.last4Source === "hr" && (
                      <button
                        className="hub-btn"
                        disabled={busy}
                        onClick={() =>
                          void run(
                            () => store.clearClockSsnLast4(staff.userId),
                            `HR-entered last 4 removed for ${staff.fullName}.`,
                          )
                        }
                      >
                        Remove HR entry
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
