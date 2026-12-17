/**
 * T454 — "Extra houses and people" on the staff record (Manage access).
 *
 * The home house (Role and home, above) stays exactly as it is: a single
 * pick that REPLACES. This list is ADDITIVE, the way Therap keeps a staff
 * member's program assignments: each row is one extra house or one person,
 * with a start date and an end date (or no end date). Adding never touches
 * the home house or another row; removing is end-dating, so the history
 * stays. Every add and end is logged to the Activity log by the backend
 * (staff_assignment.added / staff_assignment.ended) and shown below from the
 * Activity reader itself (api.listActivity — no second store).
 *
 * Enforcement is the database (add_staff_assignment / end_staff_assignment /
 * list_staff_assignments, members.manage_assignments); this is the surface.
 *
 * T478: the House and Person pickers read their choices from the data layer
 * (api.listStaffAssignmentOptions → list_staff_assignment_options, the same
 * permission gate as the writes) — the agency's houses and people this
 * staffer may be assigned to. They never read the viewer's own workspace,
 * which RLS scopes to the viewer's houses and left a granted single-house
 * manager with an empty House list.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CheckCircle2, Clock, Home, MinusCircle, Plus } from "lucide-react";
import { useData } from "../../data/DataProvider";
import { todayStamp } from "../../data/status";
import type { Activity } from "../../domain";
import {
  STAFF_ASSIGNMENT_ACTIONS,
  canEndStaffAssignment,
  shiftDate,
  staffAssignmentPlace,
  staffAssignmentStatus,
  type StaffAssignmentOptions,
  type StaffAssignmentStatus,
  type StaffAssignmentView,
} from "../../data/staffAssignments";

const STATUS_TEXT: Record<StaffAssignmentStatus, string> = {
  current: "Current",
  upcoming: "Starts later",
  ended: "Ended",
};

function StatusMark({ status }: { status: StaffAssignmentStatus }) {
  const Icon = status === "current" ? CheckCircle2 : status === "upcoming" ? Clock : MinusCircle;
  return (
    <span className={`staff-assignment-status is-${status}`}>
      <Icon size={16} aria-hidden /> {STATUS_TEXT[status]}
    </span>
  );
}

function longDate(day: string) {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export default function StaffAssignmentsControl({
  userId,
  name,
  homeSiteName,
  onChanged,
}: {
  userId: string;
  name: string;
  homeSiteName: string;
  onChanged: (message: string) => void;
}) {
  const { api, session, refresh } = useData();
  const today = todayStamp();
  const [rows, setRows] = useState<StaffAssignmentView[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [options, setOptions] = useState<StaffAssignmentOptions | null>(null);
  const [optionsError, setOptionsError] = useState("");
  const [history, setHistory] = useState<Activity[] | null>(null);
  const [historyUnavailable, setHistoryUnavailable] = useState(false);
  const [kind, setKind] = useState<"house" | "person">("house");
  const [siteId, setSiteId] = useState("");
  const [individualId, setIndividualId] = useState("");
  const [startsOn, setStartsOn] = useState(today);
  const [endingId, setEndingId] = useState<string | null>(null);
  const [endsOn, setEndsOn] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const loadHistory = useCallback(async () => {
    if (!api.listActivity || !session) return;
    try {
      setHistory(
        await api.listActivity(session, {
          actions: STAFF_ASSIGNMENT_ACTIONS,
          targetType: "profile",
          targetId: userId,
          limit: 20,
        }),
      );
      setHistoryUnavailable(false);
    } catch {
      // Reading the Activity log is its own permission; the changes are
      // still logged there either way.
      setHistoryUnavailable(true);
    }
  }, [api, session, userId]);

  const load = useCallback(async () => {
    try {
      setRows(await api.listStaffAssignments(userId));
      setLoadError("");
    } catch (err) {
      setLoadError((err as Error).message || "Could not load assignments.");
    }
    try {
      setOptions(await api.listStaffAssignmentOptions(userId));
      setOptionsError("");
    } catch (err) {
      setOptionsError((err as Error).message || "Could not load the houses and people to choose from.");
    }
    await loadHistory();
  }, [api, userId, loadHistory]);

  useEffect(() => {
    void load();
  }, [load]);

  const houses = options?.houses ?? [];
  const people = options?.people ?? [];
  const open = (rows ?? []).filter((row) => staffAssignmentStatus(row, today) !== "ended");
  const past = (rows ?? []).filter((row) => staffAssignmentStatus(row, today) === "ended");

  async function afterChange(message: string) {
    await load();
    // The signed-in person's own reach changed: refresh their workspace.
    if (session?.userId === userId) await refresh();
    onChanged(message);
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const row = await api.addStaffAssignment({
        userId,
        siteId: kind === "house" ? siteId || null : null,
        individualId: kind === "person" ? individualId || null : null,
        startsOn,
      });
      setSiteId("");
      setIndividualId("");
      setStartsOn(today);
      await afterChange(`${staffAssignmentPlace(row)} added for ${name}.`);
    } catch (err) {
      setError((err as Error).message || "Could not add that assignment.");
    } finally {
      setBusy(false);
    }
  }

  async function end(row: StaffAssignmentView) {
    setBusy(true);
    setError("");
    try {
      const ended = await api.endStaffAssignment(row.id, endsOn);
      setEndingId(null);
      await afterChange(
        `${staffAssignmentPlace(ended)} ends for ${name}. Last day: ${longDate(ended.endsOn ?? endsOn)}.`,
      );
    } catch (err) {
      setError((err as Error).message || "Could not end that assignment.");
    } finally {
      setBusy(false);
    }
  }

  function renderRow(row: StaffAssignmentView) {
    const status = staffAssignmentStatus(row, today);
    const ending = endingId === row.id;
    const minLast = [shiftDate(today, -1), shiftDate(row.startsOn, -1)].sort().pop()!;
    return (
      <li key={row.id} className="staff-assignment-row">
        <div className="staff-assignment-main">
          <StatusMark status={status} />
          <strong>{staffAssignmentPlace(row)}</strong>
          <span className="cell-sub">
            {row.kind === "house" ? "Whole house" : "One person"} · From {longDate(row.startsOn)} ·{" "}
            {row.endsOn ? `Last day ${longDate(row.endsOn)}` : "No end date"}
          </span>
        </div>
        {canEndStaffAssignment(row, today) && !ending && (
          <button
            type="button"
            className="button"
            disabled={busy}
            aria-label={`End assignment: ${staffAssignmentPlace(row)}`}
            onClick={() => {
              setEndingId(row.id);
              setEndsOn(today);
              setError("");
            }}
          >
            End assignment
          </button>
        )}
        {ending && (
          <div className="staff-assignment-end">
            <label>
              <span>Last day</span>
              <input
                type="date"
                value={endsOn}
                min={minLast}
                onChange={(e) => setEndsOn(e.target.value)}
                required
              />
            </label>
            <p className="cell-sub">
              {name} keeps this through the end of the last day. To stop it right away, pick yesterday. The
              assignment stays on record as ended.
            </p>
            <div className="staff-assignment-actions">
              <button type="button" className="button primary" disabled={busy} onClick={() => void end(row)}>
                {busy ? "Saving…" : "End assignment"}
              </button>
              <button type="button" className="button" disabled={busy} onClick={() => setEndingId(null)}>
                Keep it
              </button>
            </div>
          </div>
        )}
      </li>
    );
  }

  return (
    <div className="staff-assignments">
      <p className="staff-assignment-home">
        <Home size={16} aria-hidden /> Home house: <strong>{homeSiteName || "None set"}</strong>
        <span className="cell-sub"> — set under Role and home. The list below adds to it and never replaces it.</span>
      </p>
      {loadError && (
        <p className="inline-error" role="alert">
          {loadError}
        </p>
      )}
      {rows === null && !loadError ? (
        <p className="cell-sub">Loading assignments…</p>
      ) : (
        rows !== null && (
          <>
            {open.length === 0 ? (
              <p className="cell-sub">No extra houses or people yet.</p>
            ) : (
              <ul className="staff-assignment-list" aria-label={`Current assignments for ${name}`}>
                {open.map(renderRow)}
              </ul>
            )}
            {past.length > 0 && (
              <>
                <h4 className="staff-assignment-subhead">Ended assignments</h4>
                <ul className="staff-assignment-list" aria-label={`Ended assignments for ${name}`}>
                  {past.map(renderRow)}
                </ul>
              </>
            )}
          </>
        )
      )}

      <form className="staff-assignment-add" onSubmit={(e) => void add(e)}>
        <h4 className="staff-assignment-subhead">Add a house or a person</h4>
        <fieldset className="staff-assignment-kind">
          <legend className="cell-sub">What should {name} be assigned to?</legend>
          <label>
            <input
              type="radio"
              name={`assignment-kind-${userId}`}
              checked={kind === "house"}
              onChange={() => setKind("house")}
            />
            <span>A whole house</span>
          </label>
          <label>
            <input
              type="radio"
              name={`assignment-kind-${userId}`}
              checked={kind === "person"}
              onChange={() => setKind("person")}
            />
            <span>One person</span>
          </label>
        </fieldset>
        {optionsError && (
          <p className="inline-error" role="alert">
            {optionsError}
          </p>
        )}
        {kind === "house" ? (
          <label>
            <span>House</span>
            <select value={siteId} onChange={(e) => setSiteId(e.target.value)} required>
              <option value="">Choose a house…</option>
              {houses.map((house) => (
                <option key={house.id} value={house.id}>
                  {house.name}
                </option>
              ))}
            </select>
            {options && houses.length === 0 && (
              <span className="cell-sub">No other houses to add — {name} already has every house.</span>
            )}
          </label>
        ) : (
          <label>
            <span>Person</span>
            <select value={individualId} onChange={(e) => setIndividualId(e.target.value)} required>
              <option value="">Choose a person…</option>
              {people.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.siteName ? `${person.name} — ${person.siteName}` : person.name}
                </option>
              ))}
            </select>
            {options && people.length === 0 && (
              <span className="cell-sub">No other people to add.</span>
            )}
          </label>
        )}
        <label>
          <span>Start date</span>
          <input type="date" value={startsOn} max={today} onChange={(e) => setStartsOn(e.target.value)} required />
        </label>
        <button className="button primary" type="submit" disabled={busy}>
          <Plus size={16} aria-hidden /> {busy ? "Saving…" : "Add assignment"}
        </button>
      </form>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}

      <div className="pipeline-grant-history">
        <h4 id={`assignment-history-${userId}`}>Change history</h4>
        {historyUnavailable || !api.listActivity ? (
          <p className="cell-sub">Every change is recorded in the Activity log.</p>
        ) : history === null ? (
          <p className="cell-sub">Loading the change history…</p>
        ) : history.length === 0 ? (
          <p className="cell-sub">No assignment changes for {name} yet.</p>
        ) : (
          <ul aria-labelledby={`assignment-history-${userId}`}>
            {history.map((entry) => (
              <li key={entry.id}>
                <span>{entry.detail}</span>{" "}
                <time className="cell-sub" dateTime={entry.time}>
                  {new Date(entry.time).toLocaleString("en-US", {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </time>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
