/**
 * T454 / D68 — "Extra houses and people" on the staff record (Manage access).
 *
 * The home house (Role and home, above) stays exactly as it is: a single
 * pick that REPLACES. This list is ADDITIVE: each row is one extra house or
 * one person the staff member has on top of their home.
 *
 * D68 (Josh, 2026-12-18): "I don't want start dates or last dates anywhere."
 * An assignment is ON or OFF — there is no start date, no last day and no
 * "ended" list. Add turns one on now; Remove turns it off now (it grants
 * nothing from that moment). Who added or removed it, and when, is the
 * Activity log (staff_assignment.added / staff_assignment.removed, naming
 * the actor), shown below from the Activity reader itself (api.listActivity
 * — no second store). D68 retest: the history shows no start / last-day
 * wording (older entries included) and names the Individual on person
 * entries for a viewer who may read that Individual
 * (staffAssignmentActivityDetail).
 *
 * Enforcement is the database (add_staff_assignment / remove_staff_assignment
 * / list_staff_assignments, members.manage_assignments); this is the surface.
 *
 * T478: the House and Person pickers read their choices from the data layer
 * (api.listStaffAssignmentOptions → list_staff_assignment_options, the same
 * permission gate as the writes) — the agency's houses and people this
 * staffer may be assigned to, never the viewer's own RLS-scoped workspace.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Home, Plus } from "lucide-react";
import { useData } from "../../data/DataProvider";
import type { Activity } from "../../domain";
import {
  STAFF_ASSIGNMENT_ACTIONS,
  staffAssignmentActivityDetail,
  staffAssignmentPlace,
  type StaffAssignmentOptions,
  type StaffAssignmentView,
} from "../../data/staffAssignments";
import { personLabel } from "../../components/personLabel";

/** Every history entry is a staff_assignment.* entry (the query asks for those only). */
const HISTORY_ACTION = "staff_assignment.history";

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
  const { api, session, workspace, refresh } = useData();
  const [rows, setRows] = useState<StaffAssignmentView[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [options, setOptions] = useState<StaffAssignmentOptions | null>(null);
  const [optionsError, setOptionsError] = useState("");
  const [history, setHistory] = useState<Activity[] | null>(null);
  const [historyUnavailable, setHistoryUnavailable] = useState(false);
  const [kind, setKind] = useState<"house" | "person">("house");
  const [siteId, setSiteId] = useState("");
  const [individualId, setIndividualId] = useState("");
  const [removingId, setRemovingId] = useState<string | null>(null);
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
  // The list of choices has no birth dates; the workspace has them for the people this viewer reads.
  const known = new Map((workspace?.individuals ?? []).map((p) => [p.id, p] as const));
  const described = people.map((p) => ({ ...known.get(p.id), id: p.id, name: p.name, site: p.siteName }));
  const labelOf = (person: { id: string; name: string }) =>
    personLabel(described.find((p) => p.id === person.id) ?? person, described, ["site"]);
  const current = rows ?? [];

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
      });
      setSiteId("");
      setIndividualId("");
      await afterChange(`${staffAssignmentPlace(row)} added for ${name}.`);
    } catch (err) {
      setError((err as Error).message || "Could not add that assignment.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(row: StaffAssignmentView) {
    setBusy(true);
    setError("");
    try {
      const removed = await api.removeStaffAssignment(row.id);
      setRemovingId(null);
      await afterChange(`${staffAssignmentPlace(removed)} removed from ${name}'s assignments.`);
    } catch (err) {
      setError((err as Error).message || "Could not remove that assignment.");
    } finally {
      setBusy(false);
    }
  }

  function renderRow(row: StaffAssignmentView) {
    const confirming = removingId === row.id;
    return (
      <li key={row.id} className="staff-assignment-row">
        <div className="staff-assignment-main">
          <strong>{staffAssignmentPlace(row)}</strong>
          <span className="cell-sub">{row.kind === "house" ? "Whole house" : "One person"}</span>
        </div>
        {!confirming && (
          <button
            type="button"
            className="button"
            disabled={busy}
            aria-label={`Remove assignment: ${staffAssignmentPlace(row)}`}
            onClick={() => {
              setRemovingId(row.id);
              setError("");
            }}
          >
            Remove
          </button>
        )}
        {confirming && (
          <div className="staff-assignment-end">
            <p className="cell-sub">
              {name} loses this right away. The change is recorded in the Activity log.
            </p>
            <div className="staff-assignment-actions">
              <button type="button" className="button primary" disabled={busy} onClick={() => void remove(row)}>
                {busy ? "Saving…" : "Remove assignment"}
              </button>
              <button type="button" className="button" disabled={busy} onClick={() => setRemovingId(null)}>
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
            {current.length === 0 ? (
              <p className="cell-sub">No extra houses or people yet.</p>
            ) : (
              <ul className="staff-assignment-list" aria-label={`Assignments for ${name}`}>
                {current.map(renderRow)}
              </ul>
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
                  {person.siteName ? `${labelOf(person)} — ${person.siteName}` : labelOf(person)}
                </option>
              ))}
            </select>
            {options && people.length === 0 && (
              <span className="cell-sub">No other people to add.</span>
            )}
          </label>
        )}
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
                {/* D68 retest: never a start / last-day phrase, even on
                    entries written before D68. The data layer already
                    cleans these (and names the Individual for a reader who
                    may see them); this keeps the dialog date-free whatever
                    the source. Actor and timestamp are shown as recorded. */}
                <span>{staffAssignmentActivityDetail(HISTORY_ACTION, entry.detail, null, () => null)}</span>{" "}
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
