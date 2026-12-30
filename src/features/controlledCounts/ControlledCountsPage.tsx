import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { CircleAlert, CircleCheck, Clock3 } from "lucide-react";
import { Empty, PageHeading } from "../../components";
import { showToast } from "../../components/AppToast";
import { useData } from "../../data/DataProvider";
import {
  canManageControlledCounts,
  canSeeControlledCounts,
  canSignControlledCount,
  controlledCountState,
  CountUnexplainedError,
  differenceText,
  parseCount,
  shiftChangeLabel,
  type ControlledCount,
  type ControlledCountLine,
  type ControlledCountMedication,
  type ControlledCountState,
  type ControlledCountView,
} from "../../data/controlledCounts";
import { formatPillCount } from "../mobile/medcount";
import { formatCentralTime, formatIsoDay } from "../mobile/mar";
import { agencyDay } from "../../data/agencyDay";
import ReauthSheet from "../signatures/ReauthSheet";
import { ReauthRequiredError } from "../signatures/signatureUtils";
import "./controlledCounts.css";

const when = (at: string) => `${formatIsoDay(agencyDay(at))}, ${formatCentralTime(at)}`;

const STATE_TEXT: Record<ControlledCountState, { tone: "good" | "due" | "overdue"; text: string }> = {
  none: { tone: "good", text: "Nothing to count" },
  not_staffed: { tone: "good", text: "Nobody is scheduled this shift" },
  due: { tone: "due", text: "Count due" },
  overdue: { tone: "overdue", text: "Count overdue" },
  awaiting_second: { tone: "due", text: "Needs a second signature" },
  complete: { tone: "good", text: "Signed by two people" },
};
const TONE_ICON = { good: CircleCheck, due: Clock3, overdue: CircleAlert };

function StateChip({ tone, text }: { tone: "good" | "due" | "overdue"; text: string }) {
  const Icon = TONE_ICON[tone];
  return (
    <span className={`cc-chip is-${tone}`}>
      <Icon size={15} aria-hidden="true" /> {text}
    </span>
  );
}

function CountedLine({ line }: { line: ControlledCountLine }) {
  return (
    <li className="cc-line">
      <div>
        <strong>{line.medicationName}</strong> <span className="muted">{line.strength}</span>
        <small>{line.individualName}</small>
      </div>
      <div className="cc-line-figure">
        {line.isDiscrepancy ? (
          <StateChip tone="overdue" text={differenceText(line.expected!, line.counted)} />
        ) : (
          <span>
            <strong>{formatPillCount(line.counted)}</strong> counted
            {line.expected === null ? ", first count" : ", matches"}
          </span>
        )}
      </div>
      {line.explanation && <p className="cc-note">{line.outgoingName} wrote: {line.explanation}</p>}
      {line.resolvedAt && (
        <p className="cc-note">
          Closed by {line.resolvedByName}, {when(line.resolvedAt)}: {line.finding}
        </p>
      )}
    </li>
  );
}

/**
 * The count sheet. The page is never given the expected figure, so the count
 * comes from the bottle and not from the screen. When a count does not match,
 * the server names the medication and this asks for a recount or a reason.
 */
function CountSheet({
  medications,
  unexplained,
  busy,
  onSubmit,
  onCancel,
}: {
  medications: ControlledCountMedication[];
  /** Medications the server refused: they differ and have no explanation. */
  unexplained: string[];
  busy: boolean;
  onSubmit: (lines: { medicationId: string; counted: number; explanation: string | null }[]) => void;
  onCancel?: () => void;
}) {
  const [draft, setDraft] = useState<Record<string, { count: string; note: string }>>({});
  /** Fields the person has typed in and left, so a half-typed figure is not called wrong. */
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  /** The counts last sent, to tell a refused figure from a recounted one. */
  const [sent, setSent] = useState<Record<string, number>>({});
  const rows = medications.map((med) => {
    const { count = "", note = "" } = draft[med.medicationId] ?? {};
    const counted = parseCount(count);
    const asked = unexplained.includes(med.medicationId);
    return { med, count, note, counted, asked, differs: asked && counted === sent[med.medicationId] };
  });
  // Two people in a home can take the same medication, so name both.
  const named = ({ med }: { med: ControlledCountMedication }) => `${med.individualName}’s ${med.name}`;
  const uncounted = rows.filter((row) => row.counted === null);
  const unanswered = rows.filter((row) => row.differs && !row.note.trim());
  /** What still stands between this sheet and a signature; empty when it can be signed. */
  const blocked =
    uncounted.length === 1
      ? `Enter the count for ${named(uncounted[0])} to sign.`
      : uncounted.length > 1
        ? `Enter a count for every medication to sign. ${uncounted.length} left.`
        : unanswered.length > 0
          ? `Count ${unanswered.map(named).join(", ")} again, or say what you know, to sign.`
          : "";
  useEffect(() => {
    if (unexplained.length > 0) document.getElementById(`cc-${unexplained[0]}`)?.focus();
  }, [unexplained]);
  const edit = (id: string, patch: Partial<{ count: string; note: string }>) =>
    setDraft((prev) => ({ ...prev, [id]: { ...{ count: "", note: "" }, ...prev[id], ...patch } }));

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || blocked) return;
    setSent(Object.fromEntries(rows.map((row) => [row.med.medicationId, row.counted!])));
    onSubmit(rows.map((row) => ({
      medicationId: row.med.medicationId,
      counted: row.counted!,
      explanation: row.note.trim() || null,
    })));
  }

  return (
    <form className="cc-sheet" onSubmit={submit} noValidate>
      <ul className="cc-lines">
        {rows.map(({ med, count, note, counted, asked, differs }) => {
          const id = `cc-${med.medicationId}`;
          const badCount = left.has(med.medicationId) && counted === null && count.trim() !== "";
          return (
            <li key={med.medicationId} className="cc-line">
              <label htmlFor={id}>
                <strong>{med.name}</strong> <span className="muted">{med.strength}</span>
                <small>
                  {med.individualName}
                  {med.discontinued ? ". Discontinued, still in the home" : ""}
                </small>
              </label>
              <input
                id={id}
                className="cc-count"
                inputMode="decimal"
                autoComplete="off"
                placeholder="Count"
                value={count}
                disabled={busy}
                aria-invalid={badCount || undefined}
                aria-describedby={`${id}-result`}
                onChange={(event) => edit(med.medicationId, { count: event.target.value })}
                onBlur={() => {
                  if (count.trim()) setLeft((prev) => new Set(prev).add(med.medicationId));
                }}
              />
              <p id={`${id}-result`} className="cc-result" aria-live="polite">
                {badCount && <span className="form-error">Enter the count as a number, like 28 or 28.5.</span>}
                {differs && <StateChip tone="overdue" text="Does not match the records" />}
              </p>
              {asked && (
                <label className="cc-explain">
                  Count again. If it is still off, say what you know
                  <textarea
                    rows={2}
                    value={note}
                    disabled={busy}
                    onChange={(event) => edit(med.medicationId, { note: event.target.value })}
                  />
                  <small>The house manager and RN are told when you sign.</small>
                </label>
              )}
            </li>
          );
        })}
      </ul>
      <p id="cc-blocked" className="cc-blocked" role="status">
        {blocked && <><CircleAlert size={16} aria-hidden="true" /> {blocked}</>}
      </p>
      <div className="cc-actions">
        <button
          type="submit"
          className="button primary"
          disabled={busy || Boolean(blocked)}
          aria-describedby={blocked ? "cc-blocked" : undefined}
        >
          {busy ? "Saving…" : "Sign as the outgoing staff"}
        </button>
        {onCancel && (
          <button type="button" className="button" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

function Discrepancy({
  line,
  canClose,
  busy,
  onClose,
}: {
  line: ControlledCountLine;
  canClose: boolean;
  busy: boolean;
  onClose: (finding: string) => void;
}) {
  const [finding, setFinding] = useState("");
  return (
    <li className="cc-off">
      <strong>{line.medicationName} {line.strength}</strong>
      <small>{line.individualName}</small>
      <StateChip tone="overdue" text={differenceText(line.expected!, line.counted)} />
      <p className="cc-note">
        {line.outgoingName} wrote: {line.explanation}
      </p>
      <p className="cc-note muted">
        Counted {when(line.countedAt)} by {line.outgoingName}
        {line.oncomingName ? ` and ${line.oncomingName}` : ""}
      </p>
      {canClose ? (
        <form
          className="cc-explain"
          onSubmit={(event) => {
            event.preventDefault();
            if (finding.trim()) onClose(finding.trim());
          }}
        >
          <label>
            What did you find?
            <textarea rows={2} value={finding} disabled={busy} onChange={(event) => setFinding(event.target.value)} />
          </label>
          <button type="submit" className="button" disabled={busy || !finding.trim()}>
            Close discrepancy
          </button>
        </form>
      ) : (
        <p className="cc-note muted">Waiting for a manager or RN who did not sign this count.</p>
      )}
    </li>
  );
}

function RecentCount({ count }: { count: ControlledCount }) {
  const off = count.lines.filter((line) => line.isDiscrepancy).length;
  return (
    <details className="cc-recent">
      <summary>
        <span>
          <strong>{shiftChangeLabel(count)}</strong>
          <small>{count.outgoingName} and {count.oncomingName}</small>
        </span>
        <StateChip tone={off ? "overdue" : "good"} text={off ? `${off} off` : "All matched"} />
      </summary>
      <ul className="cc-lines">
        {count.lines.map((line) => <CountedLine key={line.id} line={line} />)}
      </ul>
    </details>
  );
}

export default function ControlledCountsPage({
  initialSiteId,
  onSiteChange,
}: {
  initialSiteId?: string | null;
  onSiteChange?: (siteId: string) => void;
}) {
  const { api, session, workspace } = useData();
  const sites = workspace?.sites ?? [];
  const [picked, setPicked] = useState(initialSiteId ?? "");
  // A notice about another home, followed while this page is open.
  useEffect(() => {
    if (initialSiteId) setPicked(initialSiteId);
  }, [initialSiteId]);
  const siteId = sites.some((site) => site.id === picked) ? picked : sites[0]?.id ?? "";
  const [view, setView] = useState<ControlledCountView | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [recounting, setRecounting] = useState(false);
  const [unexplained, setUnexplained] = useState<string[]>([]);
  const [retry, setRetry] = useState<(() => void) | null>(null);
  const allowed = Boolean(session && canSeeControlledCounts(session.roleKey));
  const current = useRef(siteId);
  current.current = siteId;

  const load = useCallback(async () => {
    if (!siteId || !allowed) return;
    const next = await api.getControlledCount(siteId);
    if (current.current === siteId) setView(next);
  }, [api, siteId, allowed]);

  useEffect(() => {
    setView(null);
    setError("");
    setRecounting(false);
    setUnexplained([]);
    load().catch((err) => {
      if (current.current === siteId) setError((err as Error).message);
    });
  }, [load, siteId]);

  // The other person signs on their own login, often on another device.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") load().catch(() => {});
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [load]);

  async function run(action: () => Promise<void>, saved: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
      setRecounting(false);
      setUnexplained([]);
      showToast(saved);
      await load();
    } catch (err) {
      if (err instanceof ReauthRequiredError) {
        setRetry(() => () => void run(action, saved));
      } else if (err instanceof CountUnexplainedError) {
        setUnexplained(err.medicationIds);
      } else {
        setError((err as Error).message);
        // A dropped connection can hide a saved signature: show what the server has.
        await load().catch(() => {});
      }
    } finally {
      setBusy(false);
    }
  }

  if (!session || !allowed) {
    return <Empty title="Controlled counts" text="You don't have access to medication records." />;
  }

  const state = view ? controlledCountState(view) : null;
  const canSign = canSignControlledCount(session.roleKey);
  const count = view?.count ?? null;
  const showSheet = canSign && view && view.medications.length > 0 && (!count || recounting);

  return (
    <div className="cc-page">
      <PageHeading
        title="Controlled counts"
        description="At every shift change, the outgoing and oncoming staff count together and both sign."
      />
      {sites.length > 1 && (
        <label className="cc-home">
          Home
          <select value={siteId} disabled={busy} onChange={(event) => {
            setPicked(event.target.value);
            onSiteChange?.(event.target.value);
          }}>
            {sites.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}
          </select>
        </label>
      )}
      {picked && siteId && picked !== siteId && <p role="status">That home is not one of yours. This is {sites[0].name}.</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {!view && !error && siteId && <p role="status">Loading the count…</p>}
      {!siteId && <Empty title="No home" text="You are not assigned to a home." />}

      {view && view.openDiscrepancies.length > 0 && (
        <section className="panel cc-panel" aria-labelledby="cc-off-title">
          <h2 id="cc-off-title">
            {view.openDiscrepancies.length === 1 ? "1 open discrepancy" : `${view.openDiscrepancies.length} open discrepancies`}
          </h2>
          <ul className="cc-lines">
            {view.openDiscrepancies.map((line) => (
              <Discrepancy
                key={line.id}
                line={line}
                busy={busy}
                canClose={
                  canManageControlledCounts(session.roleKey) &&
                  line.outgoingUserId !== session.userId &&
                  line.oncomingUserId !== session.userId
                }
                onClose={(finding) => void run(() => api.resolveControlledDiscrepancy(line.id, finding), "Discrepancy closed.")}
              />
            ))}
          </ul>
        </section>
      )}

      {view && state && (
        <section className="panel cc-panel" aria-labelledby="cc-now-title">
          <div className="cc-head">
            <h2 id="cc-now-title">{shiftChangeLabel(view.slot)}</h2>
            <StateChip {...STATE_TEXT[state]} />
          </div>
          {state === "none" && (
            <p className="muted">
              No medication at {view.siteName} is marked controlled. A manager or RN marks one on the
              Individual&rsquo;s chart, under Medications.
            </p>
          )}
          {showSheet && (
            <CountSheet
              key={`${view.siteId}:${view.slot.changeAt}`}
              medications={view.medications}
              unexplained={unexplained}
              busy={busy}
              onCancel={recounting ? () => {
                setRecounting(false);
                setUnexplained([]);
              } : undefined}
              onSubmit={(lines) =>
                void run(
                  () => api.submitControlledCount({
                    siteId: view.siteId, countDate: view.slot.countDate, shiftBlock: view.slot.shiftBlock, lines,
                  }),
                  "Signed. Now the oncoming staff signs.",
                )
              }
            />
          )}
          {!canSign && !count && view.medications.length > 0 && <p className="muted">Not counted yet.</p>}
          {count && !recounting && (
            <>
              <ul className="cc-lines">
                {count.lines.map((line) => <CountedLine key={line.id} line={line} />)}
              </ul>
              <p className="cc-note">Outgoing: {count.outgoingName}, signed {when(count.countedAt)}</p>
              {count.oncomingName && count.oncomingSignedAt && (
                <p className="cc-note">Oncoming: {count.oncomingName}, signed {when(count.oncomingSignedAt)}</p>
              )}
              {count.status === "awaiting_second" && canSign && (
                <>
                  {count.outgoingUserId === session.userId && (
                    <p className="cc-note">
                      The oncoming staff signs next. They open Controlled counts on their own login.
                    </p>
                  )}
                  <div className="cc-actions">
                    {count.outgoingUserId !== session.userId && (
                      <button
                        type="button"
                        className="button primary"
                        disabled={busy}
                        onClick={() => void run(() => api.signControlledCount(count.id), "Count signed by two people.")}
                      >
                        {busy ? "Saving…" : "I counted too, sign as the oncoming staff"}
                      </button>
                    )}
                    <button type="button" className="button" disabled={busy} onClick={() => setRecounting(true)}>
                      Recount
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </section>
      )}

      {view && view.missed.length > 0 && (
        <section className="panel cc-panel" aria-labelledby="cc-missed-title">
          <h2 id="cc-missed-title">Missed in the last 7 days</h2>
          <ul className="cc-missed">
            {view.missed.map((slot) => (
              <li key={slot.changeAt}>
                <span>{shiftChangeLabel(slot)}</span>
                <span className="muted">{slot.oneSignature ? "Only one signature" : "Not counted"}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {view && view.recent.length > 0 && (
        <section className="panel cc-panel" aria-labelledby="cc-recent-title">
          <h2 id="cc-recent-title">Last 14 days</h2>
          {view.recent.map((row) => <RecentCount key={row.id} count={row} />)}
        </section>
      )}

      {retry && (
        <ReauthSheet
          onClose={() => setRetry(null)}
          onVerified={() => {
            setRetry(null);
            retry();
          }}
        />
      )}
    </div>
  );
}
