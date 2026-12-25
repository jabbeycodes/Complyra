import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle, CheckCircle2, ClipboardList, Clock3, FilePlus2, History, Link2, RotateCcw, Save, Send,
} from "lucide-react";
import { createSupabaseBrowserClient, isSupabaseConfigured } from "../../data";
import PrintDownloadButtons from "../../components/PrintDownloadButtons";
import { canRevealCoverSheetValues, hasPermission } from "../../data/permissions";
import { centralTodayIso } from "../../data/menuRecords";
import type { SessionUser } from "../../data/types";
import { ShareLinkBox } from "../candidates/CandidateRecord";
import CoverSheetDocumentView, { CoverSheetStateChip, type CoverSheetDraft } from "./CoverSheetDocument";
import {
  COVER_SHEET_NEXT_STEP, COVER_SHEET_STATE_LABELS, coverSheetPrintHtml, coverSheetUrl, fcsrClock, section1Missing,
  section2Missing, shortDate, type CoverSheetDocument, type CoverSheetListRow, type CoverSheetManagerOption,
  type ManagerCoverSheetRow,
} from "./coverSheet";
import {
  SECTION1_KEYS, SECTION2_KEYS, hrCoverSheets, managerCoverSheets, pickDraft, section1Draft, section2Draft,
} from "./coverSheetApi";
import "./coverSheet.css";

const MANAGER_ROLES = ["house_manager", "program_manager", "administrator"];

/** HR (and administrators who hold the candidate permission) run the cover sheet. */
export function canRunCoverSheets(session: SessionUser): boolean {
  return isSupabaseConfigured() && ["hr", "administrator"].includes(session.roleKey)
    && hasPermission(session, "members.invite");
}

/** Hiring managers complete Section 2 of sheets HR assigned to them. */
export function canCompleteCoverSheets(session: SessionUser): boolean {
  return isSupabaseConfigured() && MANAGER_ROLES.includes(session.roleKey);
}

const EVENT_LABELS: Record<string, string> = {
  created: "Started",
  section1_saved: "Section 1 saved",
  section1_submitted: "Section 1 submitted",
  section2_saved: "Section 2 saved",
  section2_submitted: "Section 2 submitted",
  candidate_signed: "Candidate signed",
  completed: "Completed and filed",
  reopened: "Reopened",
  start_date_changed: "Start date changed",
  manager_assigned: "Hiring manager assigned",
  link_issued: "Signing link sent",
  link_revoked: "Signing link revoked",
  link_opened: "Candidate opened the link",
  value_revealed: "Protected value revealed",
};

export function CoverSheetTrackingList({ rows, selectedId, today, onSelect }: {
  rows: CoverSheetListRow[];
  selectedId: string | null;
  today: string;
  onSelect: (id: string) => void;
}) {
  if (rows.length === 0) {
    return <p className="cover-empty-state"><ClipboardList size={20} aria-hidden="true" /> No cover sheets yet. Start one from a candidate record once the candidate is selected after interview.</p>;
  }
  return (
    <ul className="cover-track" aria-label="Cover sheets">
      {rows.map((row) => {
        const clock = fcsrClock(row.fcsrClockStartedOn, today);
        return (
          <li key={row.id}>
            <button type="button" className={`cover-track-row${selectedId === row.id ? " is-selected" : ""}`}
              aria-current={selectedId === row.id ? "true" : undefined} onClick={() => onSelect(row.id)}>
              <span className="cover-track-name">{row.candidateName ?? "Candidate"}</span>
              {row.position && <span className="cover-track-meta">{row.position}</span>}
              <CoverSheetStateChip state={row.state} />
              <span className="cover-track-meta">{COVER_SHEET_NEXT_STEP[row.state]}</span>
              {row.startDate && <span className="cover-track-meta">Start {shortDate(row.startDate)}</span>}
              {clock && <span className="cover-track-meta"><Clock3 size={14} aria-hidden="true" /> {clock.label}</span>}
              {row.state === "manager_completed" && (
                <span className="cover-track-meta"><Link2 size={14} aria-hidden="true" /> {row.linkLive ? `Link live until ${shortDate(row.linkExpiresAt)}` : "No live signing link"}</span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** T425 / D58: which value a reveal showed (the history names the field, never the value). */
const REVEALED_FIELD_LABELS: Record<string, string> = {
  ssn: "Social Security number",
  dob: "date of birth",
  dl_number: "driver’s license number",
};

function History_({ doc }: { doc: CoverSheetDocument }) {
  if (!doc.events?.length) return null;
  return (
    <details className="cover-history">
      <summary><History size={18} aria-hidden="true" /> History ({doc.events.length})</summary>
      <ol>
        {doc.events.map((e, i) => (
          <li key={i}>
            <strong>{EVENT_LABELS[e.event] ?? e.event}{e.section ? ` · Section ${e.section}` : ""}</strong>
            {" — "}{e.actorName}, {new Date(e.at).toLocaleString()}
            {e.toState && e.fromState !== e.toState && <> · now {COVER_SHEET_STATE_LABELS[e.toState]}</>}
            {e.event === "value_revealed" && typeof e.metadata?.field === "string" && (
              <> · {REVEALED_FIELD_LABELS[e.metadata.field] ?? "protected value"}</>
            )}
            {e.reason && <p className="cover-reason">Reason: {e.reason}</p>}
          </li>
        ))}
      </ol>
    </details>
  );
}

export default function CoverSheetsPanel({ session, siteNames = [], focusCandidateId, onFocusHandled }: {
  session: SessionUser;
  siteNames?: string[];
  /** A candidate record's "Cover sheet" jump: open (or offer to start) its sheet. */
  focusCandidateId?: string | null;
  onFocusHandled?: () => void;
}) {
  const client = useMemo(() => createSupabaseBrowserClient(), []);
  const isHr = canRunCoverSheets(session);
  const hr = useMemo(() => (client && isHr ? hrCoverSheets(client, session.agencyId) : null), [client, isHr, session.agencyId]);
  const manager = useMemo(() => (client ? managerCoverSheets(client, session.agencyId) : null), [client, session.agencyId]);
  // T451: reveal authority is the hr.reveal_cover_sheet_values PERMISSION
  // (role default or per-person grant, both in session.permissions) — never
  // the HR seat. The RPC re-checks it; the document view additionally shows
  // the control only where the data layer sent masked values.
  const mayReveal = canRevealCoverSheetValues(session);
  const [rows, setRows] = useState<CoverSheetListRow[]>([]);
  const [mine, setMine] = useState<ManagerCoverSheetRow[]>([]);
  const [managers, setManagers] = useState<CoverSheetManagerOption[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [doc, setDoc] = useState<CoverSheetDocument | null>(null);
  const [draft, setDraft] = useState<CoverSheetDraft>({});
  const [startDate, setStartDate] = useState("");
  const [reopen, setReopen] = useState<{ section: 1 | 2 | 3; reason: string } | null>(null);
  const [share, setShare] = useState<string | null>(null);
  const [linkDays, setLinkDays] = useState(7);
  const [pendingCandidate, setPendingCandidate] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const today = centralTodayIso();

  const show = useCallback((next: CoverSheetDocument) => {
    setDoc(next);
    setSelectedId(next.id);
    setStartDate(next.section1.startDate ?? "");
    setDraft(isHr ? section1Draft(next) : section2Draft(next, session.fullName));
  }, [isHr, session.fullName]);

  const refreshLists = useCallback(async () => {
    if (hr) setRows(await hr.list());
    else if (manager) setMine(await manager.list());
  }, [hr, manager]);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        if (hr) {
          const [list, options] = await Promise.all([hr.list(), hr.managers()]);
          if (!live) return;
          setRows(list);
          setManagers(options);
        } else if (manager) {
          const list = await manager.list();
          if (live) setMine(list);
        }
        if (live) setLoaded(true);
      } catch (failure) {
        if (live) setError(failure instanceof Error ? failure.message : "Could not load cover sheets.");
      }
    })();
    return () => { live = false; };
  }, [hr, manager]);

  // The candidate record's jump: open its sheet, or offer to start one.
  useEffect(() => {
    // Wait for the list, so an existing sheet opens instead of offering a new one.
    if (!focusCandidateId || !hr || !loaded) return;
    const row = rows.find((r) => r.candidateId === focusCandidateId);
    if (row) {
      void open(row.id);
      setPendingCandidate(null);
    } else {
      setPendingCandidate(focusCandidateId);
    }
    onFocusHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusCandidateId, loaded, hr]);

  async function run(work: () => Promise<CoverSheetDocument | void>, success?: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const next = await work();
      if (next) show(next);
      await refreshLists();
      if (success) setNotice(success);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not update the cover sheet.");
    } finally {
      setBusy(false);
    }
  }

  async function open(id: string) {
    setShare(null);
    setReopen(null);
    await run(async () => (hr ? hr.detail(id) : manager!.detail(id)));
  }

  if (!client) return <p className="cover-empty-state">Cover sheets need the hosted workspace.</p>;

  const editing = doc ? (isHr ? (doc.state === "created" ? 1 : null) : doc.state === "hr_prefilled" ? 2 : null) : null;
  const missing = doc && editing === 1 ? section1Missing({ ...draft, employmentType: (draft.employmentType || null) as never })
    : doc && editing === 2 ? section2Missing(draft) : [];

  const printFile = async (shown: NonNullable<typeof doc>) => {
    const html = coverSheetPrintHtml(shown, { agencyName: shown.agencyName ?? session.agencyName ?? "Agency" });
    return { name: `applicant-cover-sheet-${shown.id}.html`, blob: new Blob([html], { type: "text/html" }) };
  };

  const hrSectionActions = (section: 1 | 2 | 3) => {
    if (!isHr || !doc) return null;
    const locked = section === 1 ? doc.section1.locked : section === 2 ? doc.section2.locked : doc.section3.locked;
    if (!locked) return null;
    if (reopen?.section === section) {
      return (
        <form className="cover-reopen" onSubmit={(event) => {
          event.preventDefault();
          void run(() => hr!.reopen(doc.id, section, reopen.reason), `Section ${section} reopened. The reopen is logged.`)
            .then(() => setReopen(null));
        }}>
          <label htmlFor={`cover-reopen-${section}`}>Reason for reopening Section {section} (recorded in the history)</label>
          <textarea id={`cover-reopen-${section}`} required maxLength={1000} rows={2} value={reopen.reason}
            onChange={(event) => setReopen({ section, reason: event.target.value })} />
          <p className="cover-hint">Reopening unlocks this section and every later one. A candidate signature is cleared and must be drawn again.</p>
          <span className="cover-actions">
            <button type="submit" className="button" disabled={busy || !reopen.reason.trim()}><RotateCcw size={18} aria-hidden="true" /> Reopen Section {section}</button>
            <button type="button" className="button ghost" onClick={() => setReopen(null)}>Cancel</button>
          </span>
        </form>
      );
    }
    return (
      <span className="cover-actions">
        <button type="button" className="button ghost" disabled={busy} onClick={() => setReopen({ section, reason: "" })}>
          <RotateCcw size={18} aria-hidden="true" /> Reopen Section {section}
        </button>
      </span>
    );
  };

  const startDateSlot = isHr && doc && doc.section1.locked ? (
    <form className="cover-start-date" onSubmit={(event) => {
      event.preventDefault();
      void run(() => hr!.setStartDate(doc.id, startDate), "Start date updated.");
    }}>
      <label htmlFor="cover-start-date">Start date (HR can change it at any time while orientation is arranged)</label>
      <span className="cover-actions">
        <input id="cover-start-date" type="date" value={startDate} required onChange={(event) => setStartDate(event.target.value)} />
        <button type="submit" className="button" disabled={busy || !startDate || startDate === doc.section1.startDate}>Update start date</button>
      </span>
    </form>
  ) : null;

  const section3Slot = isHr && doc ? (
    <div className="cover-link-box">
      {doc.section3.signed ? (
        <p className="cover-signed"><CheckCircle2 size={18} aria-hidden="true" /> Signed {shortDate(doc.section3.signedOn)}. {fcsrClock(doc.fcsrClockStartedOn, today)?.label}</p>
      ) : (
        <>
          <p className="cover-hint">
            {doc.link?.live
              ? `Signing link live until ${new Date(doc.link.expiresAt ?? "").toLocaleString()}${doc.link.openedAt ? " · opened by the candidate" : " · not opened yet"}.`
              : doc.link?.revokedAt ? "The last signing link was revoked."
              : doc.link?.sentAt ? "The last signing link expired." : "No signing link sent yet."}
            {doc.state !== "manager_completed" && " The candidate can view the sheet from their link, and can sign once Sections 1 and 2 are submitted."}
          </p>
          <span className="cover-actions">
            {!doc.link?.live && (
              <>
                <label className="cover-inline-label" htmlFor="cover-link-days">Valid for</label>
                <select id="cover-link-days" value={linkDays} onChange={(event) => setLinkDays(Number(event.target.value))}>
                  {[3, 7, 14, 30].map((d) => <option key={d} value={d}>{d} days</option>)}
                </select>
                <button type="button" className="button" disabled={busy} onClick={() => void run(async () => {
                  const result = await hr!.issueLink(doc.id, linkDays);
                  setShare(coverSheetUrl(result.token, window.location.origin));
                  return result;
                }, "Signing link created. Send it to the candidate.")}><Send size={18} aria-hidden="true" /> Send signing link</button>
              </>
            )}
            {doc.link?.live && <button type="button" className="button ghost" disabled={busy}
              onClick={() => void run(() => hr!.revokeLink(doc.id), "Signing link revoked.")}>Revoke link</button>}
          </span>
          {share && <ShareLinkBox link={share} label="Candidate signing link" onHide={() => setShare(null)}
            onCopy={() => void navigator.clipboard?.writeText(share).then(() => setNotice("Link copied."))} />}
        </>
      )}
    </div>
  ) : null;

  return (
    <section className="cover-panel" aria-labelledby="cover-panel-title">
      <header className="cover-panel-head">
        <h2 id="cover-panel-title">Applicant cover sheets</h2>
        <p className="cover-hint">{isHr
          ? "One shared document per selected candidate: HR prefill, the hiring manager's section, then the candidate's background authorization and signature."
          : "Complete the hiring-manager section of cover sheets HR assigned to you."}</p>
      </header>
      {error && <p className="cover-status cover-status-missing" role="alert"><AlertCircle size={18} aria-hidden="true" /> {error}</p>}
      {notice && <p className="cover-status cover-status-good" role="status"><CheckCircle2 size={18} aria-hidden="true" /> {notice}</p>}
      {isHr && pendingCandidate && !rows.some((r) => r.candidateId === pendingCandidate) && (
        <div className="cover-start">
          <p>This candidate has no cover sheet yet.</p>
          <button type="button" className="button primary" disabled={busy} onClick={() => void run(async () => {
            const created = await hr!.create(pendingCandidate);
            setPendingCandidate(null);
            return created;
          }, "Cover sheet started. Complete Section 1.")}><FilePlus2 size={18} aria-hidden="true" /> Start cover sheet</button>
        </div>
      )}
      <div className="cover-layout">
        <div className="cover-list">
          {isHr
            ? <CoverSheetTrackingList rows={rows} selectedId={selectedId} today={today} onSelect={(id) => void open(id)} />
            : mine.length === 0
              ? <p className="cover-empty-state"><ClipboardList size={20} aria-hidden="true" /> No cover sheets are assigned to you.</p>
              : <ul className="cover-track" aria-label="Your cover sheets">
                  {mine.map((row) => (
                    <li key={row.id}>
                      <button type="button" className={`cover-track-row${selectedId === row.id ? " is-selected" : ""}`}
                        onClick={() => void open(row.id)}>
                        <span className="cover-track-name">{row.candidateName ?? "Candidate"}</span>
                        <CoverSheetStateChip state={row.state} />
                        <span className="cover-track-meta">{row.yourTurn ? "Your section is open" : COVER_SHEET_NEXT_STEP[row.state]}</span>
                      </button>
                    </li>
                  ))}
                </ul>}
        </div>
        {doc && (
          <div className="cover-detail">
            <CoverSheetDocumentView doc={doc} audience={isHr ? "hr" : "manager"} editing={editing} draft={draft}
              onDraft={(key, value) => setDraft((current) => ({ ...current, [key]: value }))}
              managers={managers} locationSuggestions={siteNames} startDateSlot={startDateSlot}
              section3Slot={section3Slot} sectionActions={hrSectionActions}
              onReveal={mayReveal && (hr ?? manager)
                ? async (field) => {
                    const value = await (hr ?? manager)!.reveal(doc.id, field);
                    // The reveal is logged server-side; refresh just the history so it shows here
                    // (HR's view carries the history; the hiring manager's does not).
                    if (hr) {
                      void hr.detail(doc.id).then((next) => setDoc((current) =>
                        current && current.id === next.id ? { ...current, events: next.events } : current)).catch(() => undefined);
                    }
                    return value;
                  }
                : undefined} />
            {editing && (
              <div className="cover-submit">
                {missing.length > 0 && <p className="cover-hint">Still needed to submit: {missing.join(", ")}.</p>}
                <span className="cover-actions">
                  <button type="button" className="button ghost" disabled={busy} onClick={() => void run(() => editing === 1
                    ? hr!.saveSection1(doc.id, pickDraft(draft, SECTION1_KEYS))
                    : manager!.saveSection2(doc.id, pickDraft(draft, SECTION2_KEYS)), "Draft saved.")}>
                    <Save size={18} aria-hidden="true" /> Save draft
                  </button>
                  <button type="button" className="button primary" disabled={busy || missing.length > 0} onClick={() => void run(() => editing === 1
                    ? hr!.submitSection1(doc.id, pickDraft(draft, SECTION1_KEYS))
                    : manager!.submitSection2(doc.id, pickDraft(draft, SECTION2_KEYS)),
                  editing === 1 ? "Section 1 submitted and locked. The hiring manager has been notified." : "Section 2 submitted and locked.")}>
                    <Send size={18} aria-hidden="true" /> Submit Section {editing}
                  </button>
                </span>
              </div>
            )}
            {isHr && doc.state === "complete" && (
              <span className="cover-actions">
                <PrintDownloadButtons key={doc.id} what="cover sheet" printOnly printLabel="Print cover sheet" load={() => printFile(doc)} />
              </span>
            )}
            {isHr && <History_ doc={doc} />}
          </div>
        )}
      </div>
    </section>
  );
}
