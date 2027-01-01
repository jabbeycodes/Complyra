import { agencyDay } from "../../data/agencyDay";
import { everyStaff } from "../../data/staffDeactivation";
import { useEffect, useMemo, useState } from "react";
import { ClipboardList, Download, Eye, RefreshCw } from "lucide-react";
import { Badge, PageHeading } from "../../components";
import StatusBadge from "../../components/StatusBadge";
import { useData } from "../../data/DataProvider";
import "./hmChecklist.css";
import "./scheduler.css";
import { downloadBlob } from "../../data/openFile";
import { centralTodayIso } from "../../data/menuRecords";
import type { HmWeeklyChecklist } from "../../data/types";
import {
  CHECKLIST_DEADLINE_TEXT,
  checklistAnsweredLabel,
  checklistDueLabel,
  checklistDueState,
  deadlinePassed,
  formatShortDate,
  homesWithHouseManager,
  weekOfSundayIso,
  weekRangeLabel,
} from "../../data/hmChecklist";
import ChecklistAnswersView from "./ChecklistAnswersView";
import { formatRolloverNotice } from "./rolloverNotice";
import { personLabel } from "../../components/personLabel";

function statusBadge(status: HmWeeklyChecklist["status"]) {
  if (status === "open") return "Open";
  if (status === "submitted") return "Submitted";
  if (status === "overdue") return "Overdue";
  return "Locked";
}

/** Sundays for the week picker: 3 past, current, 1 future. */
function weekOptions(): string[] {
  const current = weekOfSundayIso(centralTodayIso());
  const [y, m, d] = current.split("-").map(Number);
  const base = new Date(Date.UTC(y, m - 1, d));
  return [-3, -2, -1, 0, 1].map((offset) => {
    const d2 = new Date(base);
    d2.setUTCDate(d2.getUTCDate() + offset * 7);
    return d2.toISOString().slice(0, 10);
  });
}

export default function ChecklistAssigner() {
  const { api, session, workspace, refresh } = useData();
  const [lists, setLists] = useState<HmWeeklyChecklist[]>([]);
  const [week, setWeek] = useState(weekOfSundayIso(centralTodayIso()));
  const [siteId, setSiteId] = useState("");
  const [hmUserId, setHmUserId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [viewingId, setViewingId] = useState<string | null>(null);

  const hms = useMemo(
    () => workspace?.staff.filter((s) => s.roleKey === "house_manager") ?? [],
    [workspace],
  );
  const weeks = useMemo(weekOptions, []);
  const bySite = useMemo(() => {
    const map = new Map<string, HmWeeklyChecklist>();
    for (const c of lists) {
      if (c.weekOf === week) map.set(c.siteId, c);
    }
    return map;
  }, [lists, week]);
  const hmName = (userId: string) =>
    everyStaff(workspace).find((s) => s.id === userId)?.name ?? "—";
  const pastDue = deadlinePassed(week);
  const currentWeek = weekOfSundayIso(centralTodayIso());
  // T551: homes with an active house manager get this week's checklist
  // opened automatically; a home without one says so instead of an
  // unexplained "Not assigned".
  const hmHomes = useMemo(
    () => homesWithHouseManager(workspace?.staff ?? [], workspace?.sites ?? [], centralTodayIso()),
    [workspace],
  );
  const viewing = viewingId ? lists.find((c) => c.id === viewingId) ?? null : null;

  async function load(nextWeek = week, openWeek = false) {
    setError("");
    try {
      if (openWeek) {
        // T551: there is no backend cron on hosted — the week opens when
        // someone opens checklists. The HM page already runs this same
        // idempotent rollover on load; the PM/admin board now does too, so
        // on Sunday the current week is assigned for every home with a
        // house manager instead of reading "Not assigned" until an HM
        // happens to open their page.
        try {
          const rollover = await api.rolloverWeeklyChecklists();
          const message = formatRolloverNotice(rollover);
          if (message) setNotice(message);
        } catch {
          // A failed rollover must not hide the board; the rows that do
          // exist still load below, and "Run weekly rollover" remains.
        }
      }
      const rows = await api.listWeeklyChecklists({ weekOf: nextWeek });
      setLists(rows);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load(week, week === currentWeek);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!session || !workspace) return null;

  async function run(action: () => Promise<unknown>) {
    setError("");
    try {
      await action();
      await refresh();
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function download(checklistId: string) {
    const file = await api.exportWeeklyChecklistPdf(checklistId);
    downloadBlob(file.name, file.blob);
  }

  return (
    <div aria-labelledby="checklist-assigner-heading">
      <PageHeading
        title="Checklist assignments"
        description="Each week's checklist opens on Sunday for every home with a house manager. Last week's locks. Due Monday by 4:00 p.m. Central."
      />
      {error && <p className="form-error">{error}</p>}

      <section className="panel" aria-label="Assign a checklist">
        <div className="panel-heading">
          <div>
            <h2 id="checklist-assigner-heading">New assignment</h2>
            <p>Only house managers can receive a checklist.</p>
          </div>
        </div>
        <div className="form-row">
          <label>
            Home
            <select value={siteId} onChange={(e) => setSiteId(e.target.value)}>
              <option value="">Select a home…</option>
              {workspace.sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            House manager
            <select
              value={hmUserId}
              onChange={(e) => setHmUserId(e.target.value)}
            >
              <option value="">Select an HM…</option>
              {hms.map((s) => (
                <option key={s.id} value={s.id}>
                  {personLabel(s, hms, ["site"])}
                  {s.site ? ` · ${s.site}` : ""}
                </option>
              ))}
            </select>
          </label>
          <label>
            Week (Sunday)
            <select value={week} onChange={(e) => { setWeek(e.target.value); setViewingId(null); setLoading(true); load(e.target.value); }}>
              {weeks.map((w) => (
                <option key={w} value={w}>
                  {weekRangeLabel(w)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="panel-actions">
          <button
            className="button primary"
            disabled={!siteId || !hmUserId || !week}
            onClick={() =>
              run(() =>
                api.assignWeeklyChecklist({ siteId, hmUserId, weekOf: week }),
              )
            }
          >
            <ClipboardList size={16} /> Assign checklist
          </button>
          <button
            className="button secondary"
            onClick={() =>
              run(async () => {
                const result = await api.rolloverWeeklyChecklists();
                setNotice(
                  result.created === 0 && result.locked === 0
                    ? "Rollover ran — everything is already current."
                    : `Rollover complete: ${result.created} opened, ${result.locked} locked overdue.`,
                );
              })
            }
          >
            <RefreshCw size={16} /> Run weekly rollover
          </button>
        </div>
        {notice && <p className="hm-muted">{notice}</p>}
      </section>

      <section className="panel" aria-label="Assignment status board">
        <div className="panel-heading">
          <div>
            <h2>Status · week of {weekRangeLabel(week)}</h2>
            <p>
              {CHECKLIST_DEADLINE_TEXT} ({checklistDueLabel(week)})
              {pastDue ? " — deadline passed" : ""}
            </p>
          </div>
        </div>
        {loading && <p>Loading…</p>}
        {!loading && (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Home</th>
                  <th>Assigned HM</th>
                  <th>Status</th>
                  <th>Answered</th>
                  <th>Due</th>
                  <th>Submitted</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {workspace.sites.map((site) => {
                  const c = bySite.get(site.id);
                  const due = c ? checklistDueState(c) : null;
                  return (
                    <tr key={site.id}>
                      <td>{site.name}</td>
                      <td>{c ? hmName(c.assignedToUserId) : "—"}</td>
                      <td>
                        {c ? (
                          due?.kind === "submitted_late" ? (
                            <StatusBadge status="late" />
                          ) : (
                            <Badge
                              status={
                                c.status === "open" && pastDue
                                  ? "Overdue"
                                  : statusBadge(c.status)
                              }
                            />
                          )
                        ) : hmHomes.has(site.id) ? (
                          <span className="hm-muted">
                            {week > currentWeek
                              ? "Opens on Sunday"
                              : "Not opened yet — use Run weekly rollover"}
                          </span>
                        ) : (
                          <span className="hm-muted">No house manager at this home — assign one above</span>
                        )}
                      </td>
                      <td>{c ? checklistAnsweredLabel(c.items) : "—"}</td>
                      <td>
                        {due ? (
                          <>
                            {due.dueLabel}
                            <span className="cell-sub">{due.stateText}</span>
                          </>
                        ) : (
                          <span className="hm-muted">{checklistDueLabel(week)}</span>
                        )}
                      </td>
                      <td>
                        {c?.submittedAt
                          ? formatShortDate(agencyDay(c.submittedAt))
                          : "—"}
                      </td>
                      <td>
                        {c && (
                          <span className="checklist-row-actions">
                            <button
                              className="button secondary small"
                              aria-expanded={viewingId === c.id}
                              onClick={() => setViewingId(viewingId === c.id ? null : c.id)}
                            >
                              <Eye size={14} /> View answers
                            </button>
                            <button
                              className="button secondary small"
                              onClick={() => run(() => download(c.id))}
                            >
                              <Download size={14} /> PDF
                            </button>
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="scheduler-next-run">
          {week === currentWeek
            ? "This week's checklists open automatically for every home with a house manager when this page or the Weekly checklist opens."
            : week > currentWeek
              ? `The week of ${weekRangeLabel(week)} opens automatically on its Sunday.`
              : `Past week — checklists that were not submitted are locked as overdue.`}
        </p>
      </section>
      {viewing && (
        <ChecklistAnswersView
          checklist={viewing}
          siteName={workspace.sites.find((s) => s.id === viewing.siteId)?.name ?? "Home"}
          hmName={hmName(viewing.assignedToUserId)}
          onClose={() => setViewingId(null)}
          onDownloadPdf={() => run(() => download(viewing.id))}
        />
      )}
    </div>
  );
}
