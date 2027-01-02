import { plainText } from "../../data/plainText";
import { agencyDay } from "../../data/agencyDay";
import { everyStaff } from "../../data/staffDeactivation";
import { useEffect, useMemo, useState } from "react";
import { plainErrorMessage } from "../../data/plainErrors";
import { DEMO_READ_ONLY_MESSAGE, isDemoRefusal } from "../../data/demoReadOnly";
import { Download, Eye, Plus, Sparkles, Trash2 } from "lucide-react";
import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import { Badge, PageHeading } from "../../components";
import StatusBadge from "../../components/StatusBadge";
import { useData } from "../../data/DataProvider";
import { SignatureField } from "../signatures/SignatureField";
import { hmChecklistPayload } from "../signatures/documentPayloads";
import "./hmChecklist.css";
import "./scheduler.css";
import { downloadBlob } from "../../data/openFile";
import ComplyrerRecordMark from "../../components/ComplyrerRecordMark";
import { todayIso } from "../../data/chart";
import { pageVisible } from "../../data/status";
import { formatRolloverNotice } from "./rolloverNotice";
import ChecklistAnswersView from "./ChecklistAnswersView";
import type {
  ChecklistAnswer,
  HmWeeklyChecklist,
  ServiceLogEntry,
  ServiceLogKind,
} from "../../data/types";
import {
  CHECKLIST_ATTESTATION_TEXT,
  CHECKLIST_DEADLINE_TEXT,
  ITEM_21_KEY,
  SERVICE_LOG_KINDS,
  SERVICE_LOG_KIND_LABELS,
  SERVICE_LOG_PROMPTS,
  checklistAnsweredLabel,
  checklistDueLabel,
  checklistDueState,
  checklistSiteOptions,
  homesWithHouseManager,
  computeChecklistStatus,
  deadlinePassed,
  formatShortDate,
  resolveChecklistSiteId,
  weekOfSundayIso,
  weekRangeLabel,
} from "../../data/hmChecklist";

const ANSWERS: ChecklistAnswer[] = ["Y", "N", "N/A"];

/**
 * Human wording for a checklist failure — never the raw error text. The
 * raw-fragment list now lives in src/data/plainErrors.ts (shared with
 * Messages, T2).
 */
export function checklistErrorMessage(err: unknown, fallback: string): string {
  return plainErrorMessage(err, fallback);
}

const LOAD_ERROR_TEXT =
  "Could not load your weekly checklist. Reload the page, and tell your program manager if it keeps happening.";
const DEMO_NO_LIST_TEXT = `${DEMO_READ_ONLY_MESSAGE} A new weekly checklist does not open here.`;
const SAVE_ERROR_TEXT = "That change could not be saved. Try again.";

/** A save this page makes just by opening: null when the shared demo refused it. */
async function unlessDemo<T>(save: Promise<T>): Promise<T | null> {
  try {
    return await save;
  } catch (err) {
    if (isDemoRefusal(err)) return null;
    throw err;
  }
}

function statusBadge(status: HmWeeklyChecklist["status"]) {
  if (status === "open") return "Open";
  if (status === "submitted") return "Submitted";
  if (status === "overdue") return "Overdue";
  return "Locked";
}

function AnswerControl({
  value,
  onChange,
  disabled,
}: {
  value: ChecklistAnswer | null;
  onChange: (answer: ChecklistAnswer) => void;
  disabled: boolean;
}) {
  return (
    <RadioGroup
      className="answer-segment"
      aria-label="Answer"
      value={value}
      disabled={disabled}
      onValueChange={(v) => {
        if (v) onChange(v as ChecklistAnswer);
      }}
    >
      {ANSWERS.map((a) => (
        <Radio
          key={a}
          value={a}
          className={({ checked }) =>
            checked ? "answer-option selected" : "answer-option"
          }
        >
          {a}
        </Radio>
      ))}
    </RadioGroup>
  );
}

export default function HmWeeklyChecklistPage() {
  const { api, session, workspace, refresh } = useData();
  const [lists, setLists] = useState<HmWeeklyChecklist[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [logKind, setLogKind] = useState<ServiceLogKind>("class_reminder");
  const [logDetail, setLogDetail] = useState("");
  const [logStaff, setLogStaff] = useState("");
  const [logDateTime, setLogDateTime] = useState("");
  const [rolloverNotice, setRolloverNotice] = useState("");
  // The shared demo saves nothing, so its week never opens: show what is there.
  const [weekRefused, setWeekRefused] = useState(false);
  const [viewingId, setViewingId] = useState<string | null>(null);
  // Batch 55: the page opened whichever house's open list came first.
  // The house is now an explicit selection (picker below), defaulting to
  // the phone shell's remembered pick, then the viewer's membership home.
  const [chosenSiteId, setChosenSiteId] = useState<string | null>(null);
  const storedSiteId = useMemo(() => {
    if (!session) return null;
    try {
      return window.localStorage.getItem(`complyrer.mobileSite.${session.userId}`);
    } catch {
      return null;
    }
  }, [session]);

  const currentWeek = weekOfSundayIso(todayIso());
  // The people who assign checklists oversee every house, so they can pick
  // every house; the page says why one has no checklist.
  const overseesAll = session ? pageVisible(session, "Checklist assignments") : false;
  const siteOptions = useMemo(
    () => checklistSiteOptions(lists, workspace?.sites ?? [], overseesAll),
    [lists, workspace, overseesAll],
  );
  const selectedSiteId = resolveChecklistSiteId({
    options: siteOptions,
    chosenSiteId,
    storedSiteId,
    sessionSiteId: session?.siteId ?? null,
  });
  const openList = useMemo(
    () =>
      lists.find(
        (c) =>
          c.siteId === selectedSiteId &&
          c.status === "open" &&
          c.weekOf === currentWeek,
      ),
    [lists, currentWeek, selectedSiteId],
  );
  const past = useMemo(
    () => lists.filter((c) => c.siteId === selectedSiteId && c !== openList),
    [lists, openList, selectedSiteId],
  );
  const openSite = openList
    ? workspace?.sites.find((s) => s.id === openList.siteId)
    : null;

  async function load() {
    setError("");
    try {
      // Lightweight Sunday rollover trigger: the routine is idempotent, and
      // there is no backend cron, so the app advances the week on load.
      // When the rollover actually changed something, tell the HM what
      // happened — otherwise the new week appears with no explanation.
      const rollover = await unlessDemo(api.rolloverWeeklyChecklists());
      setWeekRefused(rollover === null);
      setRolloverNotice((rollover && formatRolloverNotice(rollover)) ?? "");
      const rows = await api.listWeeklyChecklists();
      // Refresh item 21 on the SELECTED house's open list — the same
      // house the page renders — not the first open list in the array.
      const siteId = resolveChecklistSiteId({
        options: checklistSiteOptions(rows, workspace?.sites ?? [], overseesAll),
        chosenSiteId,
        storedSiteId,
        sessionSiteId: session?.siteId ?? null,
      });
      const open = rows.find(
        (c) =>
          c.siteId === siteId &&
          c.status === "open" &&
          c.weekOf === weekOfSundayIso(todayIso()),
      );
      if (open) {
        // Keep item 21 live: recompute from training records on every load.
        await unlessDemo(api.refreshChecklistItem21(open.id));
        const refreshed = await api.listWeeklyChecklists();
        setLists(refreshed);
      } else {
        setLists(rows);
      }
    } catch (err) {
      setError(checklistErrorMessage(err, LOAD_ERROR_TEXT));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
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
      setError(checklistErrorMessage(err, SAVE_ERROR_TEXT));
    }
  }

  async function download(checklistId: string) {
    const file = await api.exportWeeklyChecklistPdf(checklistId);
    downloadBlob(file.name, file.blob);
  }

  async function downloadServiceLog(checklistId: string) {
    const file = await api.exportWeeklyServiceLogPdf(checklistId);
    downloadBlob(file.name, file.blob);
  }

  const selectedSite = siteOptions.find((site) => site.id === selectedSiteId);
  const noListText = weekRefused
    ? DEMO_NO_LIST_TEXT
    : !overseesAll || !selectedSite
      ? "Your PM assigns the weekly checklist each week. If one should be here, ask your PM to assign it."
      : homesWithHouseManager(workspace.staff ?? [], workspace.sites, todayIso()).has(selectedSite.id)
        ? `This week's checklist for ${selectedSite.name} has not been opened yet. Assign it on the Checklist assignments page.`
        : `${selectedSite.name} has no house manager, so no checklist opened this week. Assign one on the Checklist assignments page.`;

  const overdue = openList ? deadlinePassed(openList.weekOf) : false;
  // Scheduler-driven lifecycle status: submitted -> compliant, past due_at
  // and unsubmitted -> late, otherwise pending.
  const openComputedStatus = openList
    ? computeChecklistStatus({
        submittedAt: openList.submittedAt,
        dueAt: openList.dueAt,
        late: openList.late,
      })
    : null;

  return (
    <div data-tour="hm-checklist" aria-labelledby="hm-checklist-heading">
      <PageHeading
        title="Weekly checklist"
        description="Answer every item — do not leave blanks — and submit Monday by 4:00 p.m."
      />
      {error && <p className="form-error">{error}</p>}
      {rolloverNotice && (
        <p className="rollover-notice" role="status">
          {rolloverNotice}
        </p>
      )}
      {loading && <p>Loading your checklist…</p>}
      {!loading && siteOptions.length > 1 && (
        <div className="form-row">
          <label>
            Home
            <select
              aria-label="Home"
              value={selectedSiteId ?? ""}
              onChange={(e) => setChosenSiteId(e.target.value)}
            >
              {siteOptions.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {/* A failed load must not claim there is no checklist — the page
          does not know that; it only knows the load failed (error above). */}
      {!loading && !openList && !error && (
        <section className="panel">
          <h2>No open checklist for this week</h2>
          <p>{noListText}</p>
        </section>
      )}
      {openList && (
        <section className="panel" aria-label="Current weekly checklist">
          {openComputedStatus === "late" && (
            <div className="scheduler-late-banner" role="alert">
              <StatusBadge status="late" />
              <div className="scheduler-late-text">
                <span className="scheduler-late-title">
                  This checklist is past due
                </span>
                <span className="scheduler-late-sub">
                  Submit it now — the late flag stays on the record.
                </span>
              </div>
            </div>
          )}
          <div className="panel-heading">
            <div>
              <h2 id="hm-checklist-heading">
                Week of {weekRangeLabel(openList.weekOf)}
                {openSite ? ` · ${openSite.name}` : ""}
              </h2>
              <p>
                Home: {openSite?.name ?? "—"} · {CHECKLIST_DEADLINE_TEXT} (
                {checklistDueLabel(openList.weekOf)})
                {overdue ? " — past due" : ""}
              </p>
              <p
                className={`scheduler-due-line${openComputedStatus === "late" || overdue ? " is-late" : ""}`}
              >
                <span className="checklist-answered-count" role="status">
                  {checklistAnsweredLabel(openList.items)}
                </span>
                <span>Week of {weekRangeLabel(openList.weekOf)}</span>
              </p>
            </div>
            <Badge status={overdue ? "Overdue" : statusBadge(openList.status)} />
          </div>

          <ol className="checklist-items">
            {openList.items.map((item, i) => {
              const locked = item.key === ITEM_21_KEY;
              return (
                <li key={item.key} className="checklist-item">
                  <div className="checklist-item-row">
                    <span className="checklist-number">{i + 1}</span>
                    <span className="checklist-prompt">
                      {item.prompt}
                      {locked && (
                        <span className="auto-badge" title="Auto-checked from training records">
                          <Sparkles size={12} /> Auto
                        </span>
                      )}
                    </span>
                    <AnswerControl
                      value={item.answer}
                      disabled={locked}
                      onChange={(a) =>
                        run(() =>
                          api.answerChecklistItem(openList.id, item.key, a),
                        )
                      }
                    />
                  </div>
                  {locked ? (
                    <p className="checklist-auto-note">{plainText(item.note)}</p>
                  ) : (
                    <input
                      className="input checklist-note"
                      placeholder="Note (optional)"
                      defaultValue={item.note}
                      key={`${openList.id}-${item.key}-${item.answer}`}
                      onBlur={(e) => {
                        const next = e.target.value;
                        if (next !== item.note && item.answer) {
                          run(() =>
                            api.answerChecklistItem(
                              openList.id,
                              item.key,
                              item.answer as ChecklistAnswer,
                              next,
                            ),
                          );
                        }
                      }}
                    />
                  )}
                </li>
              );
            })}
          </ol>

          <h3>Service log</h3>
          <p className="hm-muted">
            Second-page fill-ins, as structured entries.
          </p>
          <div className="service-log-form">
            <label>
              Entry type
              <select
                value={logKind}
                onChange={(e) => setLogKind(e.target.value as ServiceLogKind)}
              >
                {SERVICE_LOG_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {SERVICE_LOG_KIND_LABELS[kind]}
                  </option>
                ))}
              </select>
            </label>
            <p className="hm-muted">{SERVICE_LOG_PROMPTS[logKind]}</p>
            <textarea
              className="input"
              rows={3}
              value={logDetail}
              onChange={(e) => setLogDetail(e.target.value)}
              placeholder="Details"
            />
            <div className="form-row">
              <label>
                Staff name (if relevant)
                <input
                  className="input"
                  value={logStaff}
                  onChange={(e) => setLogStaff(e.target.value)}
                />
              </label>
              <label>
                Date / time (if relevant)
                <input
                  className="input"
                  value={logDateTime}
                  onChange={(e) => setLogDateTime(e.target.value)}
                  placeholder="e.g. Mon 9/14 2:30p"
                />
              </label>
            </div>
            <button
              className="button secondary"
              onClick={() =>
                run(async () => {
                  await api.addServiceLogEntry(openList.id, {
                    kind: logKind,
                    detail: logDetail,
                    staffName: logStaff,
                    dateTime: logDateTime,
                  });
                  setLogDetail("");
                  setLogStaff("");
                  setLogDateTime("");
                })
              }
            >
              <Plus size={16} /> Add entry
            </button>
          </div>
          <ul className="service-log-list">
            {openList.serviceLogs.map((entry: ServiceLogEntry) => (
              <li key={entry.id}>
                <strong>{SERVICE_LOG_KIND_LABELS[entry.kind]}</strong>
                <span>{entry.detail}</span>
                {(entry.staffName || entry.dateTime) && (
                  <span className="cell-sub">
                    {[plainText(entry.staffName ?? ""), entry.dateTime]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                )}
                <button
                  className="icon-button"
                  aria-label="Remove entry"
                  onClick={() =>
                    run(() => api.removeServiceLogEntry(openList.id, entry.id))
                  }
                >
                  <Trash2 size={14} />
                </button>
              </li>
            ))}
          </ul>

          <h3>Attestation</h3>
          <p className="attestation">{CHECKLIST_ATTESTATION_TEXT}</p>
          <SignatureField
            documentType="hm_checklist"
            documentId={openList.id}
            fieldName="hm_signature"
            label="HM signature"
            documentTitle={`Weekly checklist — week of ${weekRangeLabel(openList.weekOf)}`}
            actionLabel="Sign & submit as {name}"
            getDocumentPayload={() => hmChecklistPayload(openList)}
            canAct={session?.userId === openList.assignedToUserId}
            legacySigned={
              openList.submittedAt
                ? {
                    signerName: openList.attestation?.signedBy ?? "Signed",
                    signedAt: openList.submittedAt,
                  }
                : null
            }
          />
          <div className="panel-actions">
            <button
              className="button secondary"
              onClick={() => run(() => download(openList.id))}
            >
              <Download size={16} /> Download checklist PDF
            </button>
            <button
              className="button secondary"
              onClick={() => run(() => downloadServiceLog(openList.id))}
            >
              <Download size={16} /> Download service log PDF
            </button>
          </div>
          <ComplyrerRecordMark
            documentId={`HM weekly checklist · ${openSite?.name ?? "Home"} · week of ${weekRangeLabel(openList.weekOf)}`}
            generatedAt={openList.submittedAt}
          />
        </section>
      )}

      {/* Phone width only (see hmChecklist.css): the signature block sits
          at the foot of a long form, so a sticky shortcut scrolls it into
          view. Rendered only for the assignee of an unsubmitted list —
          the same condition SignatureField acts on. */}
      {openList && !openList.submittedAt && session?.userId === openList.assignedToUserId && (
        <div className="checklist-sticky-bar">
          <button
            type="button"
            className="button primary"
            onClick={() =>
              document
                .querySelector('[data-tour="hm-checklist"] .sig-field')
                ?.scrollIntoView({ behavior: "smooth", block: "center" })
            }
          >
            Sign & submit
          </button>
        </div>
      )}

      {past.length > 0 && (
        <section className="panel" aria-label="Past checklists">
          <h2>Past weeks</h2>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Week</th>
                  <th>Status</th>
                  <th>Answered</th>
                  <th>Due</th>
                  <th>Submitted</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {past.map((c) => {
                  const due = checklistDueState(c);
                  return (
                  <tr key={c.id}>
                    <td>{weekRangeLabel(c.weekOf)}</td>
                    <td>
                      {c.late && !c.submittedAt ? (
                        <StatusBadge status="late" />
                      ) : (
                        <Badge status={statusBadge(c.status)} />
                      )}
                    </td>
                    <td>{checklistAnsweredLabel(c.items)}</td>
                    <td>
                      <span>{due.dueLabel}</span>
                      <span className="cell-sub">{due.stateText}</span>
                    </td>
                    <td>
                      {c.submittedAt
                        ? formatShortDate(agencyDay(c.submittedAt))
                        : "—"}
                    </td>
                    <td>
                      <div className="checklist-past-actions">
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
                        <Download size={14} /> Checklist
                      </button>
                      <button
                        className="button secondary small"
                        onClick={() => run(() => downloadServiceLog(c.id))}
                      >
                        <Download size={14} /> Service log
                      </button>
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {(() => {
        const viewing = viewingId ? past.find((c) => c.id === viewingId) : null;
        if (!viewing) return null;
        return (
          <ChecklistAnswersView
            checklist={viewing}
            siteName={workspace.sites.find((s) => s.id === viewing.siteId)?.name ?? "Home"}
            hmName={
              everyStaff(workspace).find((s) => s.id === viewing.assignedToUserId)?.name ?? "House manager"
            }
            onClose={() => setViewingId(null)}
            onDownloadPdf={() => run(() => download(viewing.id))}
          />
        );
      })()}
    </div>
  );
}
