/**
 * Open Shifts tab — HMs/PMs post coverage for their program sites (temporary
 * or permanent), HR posts permanent openings to the whole agency, and staff
 * pick up, bid on, or decline. Rules live in src/data/openShifts.ts and the
 * database functions in 20260925150000_open_shifts.sql.
 */

import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, Check, CircleSlash, Plus, Send, Users, X } from "lucide-react";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import { Empty } from "../../components";
import { confirmDialog } from "../../components/ConfirmDialog";
import { AppSelect } from "../../components/AppSelect";
import { DataContext } from "../../data/DataProvider";
import type { SessionUser } from "../../data/types";
import { centralTodayIso } from "../../data/menuRecords";
import {
  blockerHelp,
  cancelPostingQuestion,
  candidateReason,
  describeOpenShiftWhen,
  isOpenForResponses,
  nothingAvailableText,
  postedNotice,
  permanentWeeklyHours,
  shiftHours,
  slotsLeft,
  validateOpenShiftInput,
  type HrOpenShift,
  type HrOpenShiftResponse,
  type OpenShiftCandidate,
  type OpenShiftEligibility,
  type OpenShiftInput,
  type OpenShiftKind,
  type OpenShiftPickupMode,
} from "../../data/openShifts";
import type { OpenShiftStore } from "../../data/openShiftStore";
import { STAFFING_DAY_LABELS } from "../../data/hr";
import { pageVisible } from "../../data/status";
import { routeHash } from "../../navigation/routes";
import {
  describePickupHours,
  formatHours,
  overtimeFlagHours,
  workWeekRangeLabel,
  type OvertimeLines,
} from "../../data/rules";
import OrderForm, { useReturnFocus } from "../medicationOrders/OrderForm";
import { refreshScheduleActivity } from "../coverage/scheduleActivityLog";
import { useOvertimeLines } from "./useOvertimeLines";

/** The button that opens the form, where focus returns when it closes. */
const POST_COVERAGE_ID = "post-coverage";

interface SiteOption {
  id: string;
  name: string;
}

/** The agency's usual shift times (HMs can still type any time). */
export const SHIFT_PRESETS: { label: string; start: string; end: string }[] = [
  { label: "Day 6:30a–2:30p", start: "06:30", end: "14:30" },
  { label: "Evening 2:30p–10:30p", start: "14:30", end: "22:30" },
  { label: "Overnight 10:30p–6:30a", start: "22:30", end: "06:30" },
  { label: "Short 6:30a–9:30a", start: "06:30", end: "09:30" },
];

function errMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function todayStamp(d = new Date()): string {
  // The agency day (America/Chicago), never the device-local day.
  return centralTodayIso(d);
}

/** Local date + "HH:MM" start/end → ISO instants; an earlier end runs to the next day. */
export function temporaryWindow(date: string, start: string, end: string): { startsAt: string; endsAt: string } | null {
  if (!date || !start || !end) return null;
  const s = new Date(`${date}T${start}:00`);
  const e = new Date(`${date}T${end}:00`);
  if (!Number.isFinite(s.getTime()) || !Number.isFinite(e.getTime())) return null;
  if (e <= s) e.setDate(e.getDate() + 1);
  return { startsAt: s.toISOString(), endsAt: e.toISOString() };
}

/**
 * Best candidates first: within 40 hours, trained at the site, fewest hours
 * already that week, then whoever bid first.
 */
export function rankBids(bids: HrOpenShiftResponse[]): HrOpenShiftResponse[] {
  return [...bids].sort(
    (a, b) =>
      Number(a.wouldBeOvertime) - Number(b.wouldBeOvertime) ||
      Number(b.trainedAtSite) - Number(a.trainedAtSite) ||
      a.weekHoursBefore - b.weekHoursBefore ||
      a.respondedAt.localeCompare(b.respondedAt),
  );
}

const RESPONSE_LABEL: Record<HrOpenShiftResponse["response"], string> = {
  picked_up: "Picked up",
  requested: "Bid sent",
  declined: "Declined",
};

function myStatusLabel(r: HrOpenShiftResponse | undefined, flagHours: number): { text: string; cls: string } | null {
  if (!r) return null;
  if (r.decision === "approved") return { text: "Approved: it's yours", cls: "approved" };
  if (r.decision === "denied") return { text: "Not approved", cls: "denied" };
  if (r.response === "requested" && r.wouldBeOvertime) return { text: `Bid sent · past ${formatHours(flagHours)} hours, needs approval`, cls: "due_soon" };
  return { text: RESPONSE_LABEL[r.response], cls: r.response === "declined" ? "denied" : r.response === "picked_up" ? "approved" : "pending" };
}

function kindLabel(shift: HrOpenShift): string {
  if (shift.kind === "permanent") return shift.audience === "agency" ? "Permanent · agency-wide" : "Permanent";
  return "Temporary";
}

export function OpenShiftsTab({
  session,
  store,
  sites,
  canPostSite,
  canPostAgency,
  overtimeLines,
}: {
  session: SessionUser;
  store: OpenShiftStore;
  sites: SiteOption[];
  canPostSite: boolean;
  canPostAgency: boolean;
  /** Tests pass lines directly; the live tab loads the agency's settings. */
  overtimeLines?: OvertimeLines;
}) {
  const refreshWorkspace = useContext(DataContext)?.refresh ?? null;
  const loadedLines = useOvertimeLines(session);
  const lines = overtimeLines ?? loadedLines;
  const flagHours = overtimeFlagHours(lines);
  const weekRange = workWeekRangeLabel(lines.weekStartsOn);
  const [shifts, setShifts] = useState<HrOpenShift[]>([]);
  const [responses, setResponses] = useState<HrOpenShiftResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [posting, setPosting] = useState(false);
  const returnFocus = useReturnFocus(busy);

  // T650: null = the reasons could not be read; the list then shows as before.
  const [eligibility, setEligibility] = useState<OpenShiftEligibility[] | null>(null);
  const [candidates, setCandidates] = useState<Record<string, OpenShiftCandidate[] | null>>({});
  const canPost = canPostSite || canPostAgency;
  // Wave 6 item 3: auditors are read-only — they can see open shifts but
  // cannot pick up, bid on, or decline them (the store refuses too).
  const readOnlyAuditor = session.roleKey === "auditor";
  const siteName = (id: string) => sites.find((s) => s.id === id)?.name ?? "Program site";

  // A save reloads the list without holding the buttons, so two reloads can
  // overlap. Only the newest one is shown.
  const loadTicket = useRef(0);
  const load = () => {
    const ticket = ++loadTicket.current;
    setLoading(true);
    Promise.all([
      store.listOpenShifts(),
      store.listResponses(),
      store.listEligibility?.().catch(() => null) ?? null,
    ])
      .then(([s, r, e]) => {
        if (ticket !== loadTicket.current) return;
        setShifts(s);
        setResponses(r);
        setEligibility(e);
        setLoading(false);
      })
      .catch((err) => {
        if (ticket !== loadTicket.current) return;
        setError(errMessage(err, "Could not load open shifts."));
        setLoading(false);
      });
  };
  useEffect(load, [store]);

  const mine = (shiftId: string) =>
    responses.find((r) => r.openShiftId === shiftId && r.staffId === session.userId);

  const now = new Date();
  const ruleById = new Map((eligibility ?? []).map((row) => [row.shift.id, row]));
  const answered = (shiftId: string) => {
    const row = mine(shiftId);
    return row?.response === "picked_up" || row?.decision === "approved";
  };
  const available = shifts.filter(
    (s) =>
      s.postedBy !== session.userId &&
      isOpenForResponses(s, now) &&
      (answered(s.id) || !ruleById.get(s.id)?.blocker),
  );
  // T650: postings this person's record keeps them from taking, with why.
  const notYet = (readOnlyAuditor ? [] : eligibility ?? []).filter(
    (row) =>
      row.blocker !== null &&
      row.shift.postedBy !== session.userId &&
      isOpenForResponses(row.shift, now) &&
      !answered(row.shift.id),
  );
  const managed = shifts.filter(
    (s) => s.postedBy === session.userId || (s.audience === "agency" ? canPostAgency : canPostSite),
  );

  const nothing = nothingAvailableText({
    blocked: notYet.length,
    ownOpen: shifts.filter((s) => s.postedBy === session.userId && isOpenForResponses(s, now)).length,
    canPost: canPostSite,
  });

  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const message = await fn();
      if (message) setNotice(message);
      load();
      // X7 (d): a posting or a filled shift has a new Activity entry.
      void refreshScheduleActivity(refreshWorkspace);
    } catch (err) {
      setError(errMessage(err, "Something went wrong. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const loadCandidates = async (shiftId: string) => {
    const rows = (await store.listCandidates?.(shiftId).catch(() => null)) ?? null;
    setCandidates((prev) => ({ ...prev, [shiftId]: rows }));
    return rows;
  };

  // T650: name what cancelling does before it happens.
  const cancelPosting = async (shift: HrOpenShift) => {
    const waiting = responses.filter((r) => r.openShiftId === shift.id && r.response === "requested" && !r.decision).length;
    const confirmed = await confirmDialog(cancelPostingQuestion(shift, siteName(shift.siteId), waiting));
    if (!confirmed) return;
    await run(async () => {
      await store.cancelOpenShift(shift.id);
      return `${shift.title} was cancelled. Anyone already assigned keeps the shift.`;
    });
  };

  const respond = (shift: HrOpenShift, response: "pick_up" | "decline") =>
    run(async () => {
      const result = await store.respond(shift.id, response);
      if (result === "picked_up") return `${shift.title} is on your schedule.`;
      if (result === "requested") return `Bid sent for ${shift.title}. Your manager will approve or choose someone else.`;
      return `You declined ${shift.title}.`;
    });

  // Cancel, Escape and a saved post all go back to the button that opened it.
  const closeForm = () => {
    returnFocus(POST_COVERAGE_ID);
    setPosting(false);
    setError("");
  };

  const post = (draft: OpenShiftInput) =>
    run(async () => {
      const problems = validateOpenShiftInput(draft);
      if (problems.length) throw new Error(problems.join(" "));
      const id = await store.postOpenShift(draft);
      closeForm();
      // T650: say who the posting actually reached, not who it was meant for.
      const people = await loadCandidates(id);
      if (people) return postedNotice(people);
      return draft.audience === "agency"
        ? "Posted to everyone in the agency. Eligible staff were notified."
        : `Posted. Staff trained at ${siteName(draft.siteId)} were notified.`;
    });

  return (
    <section className="hub-card" aria-label="Open shifts">
      <h2>Open Shifts</h2>
      <p className="hub-sub">
        Pick up or bid on coverage your managers post. {describePickupHours(lines)}
      </p>
      {error && !posting && <div className="hub-error" role="alert">{error}</div>}
      {readOnlyAuditor && (
        <p className="hub-sub">Auditors can view open shifts but cannot pick up, bid on, or decline them.</p>
      )}
      {notice && <div className="hub-status approved" role="status" style={{ marginBottom: 12 }}>{notice}</div>}

      <h3>Available to you</h3>
      {loading ? (
        <p>Loading…</p>
      ) : available.length === 0 ? (
        <Empty title={nothing.title} text={nothing.text} mark="quiet" />
      ) : (
        <ul className="hub-list">
          {available.map((s) => {
            const status = myStatusLabel(mine(s.id), flagHours);
            const mineRow = mine(s.id);
            const taken = mineRow?.response === "picked_up" || mineRow?.decision === "approved";
            const bidPending = mineRow?.response === "requested" && !mineRow.decision;
            return (
              <li className="hub-list-item" key={s.id}>
                <div className="hub-item-main">
                  <span className="hub-item-title">{s.title} · {siteName(s.siteId)}</span>
                  <span className="hub-item-sub">
                    {describeOpenShiftWhen(s)} · {kindLabel(s)} ·{" "}
                    {s.kind === "permanent" || s.pickupMode === "approval" ? "Bid, manager picks" : "First come, first served"} ·{" "}
                    {slotsLeft(s)} of {s.slots} open
                    {s.notes ? ` · ${s.notes}` : ""}
                  </span>
                  {status && <span className={`hub-status ${status.cls}`} style={{ marginTop: 6 }}>{status.text}</span>}
                </div>
                {!readOnlyAuditor && !taken && (
                  <div className="hub-form-actions" style={{ margin: 0 }}>
                    <button
                      className="hub-btn primary"
                      disabled={busy || bidPending}
                      onClick={() => respond(s, "pick_up")}
                      aria-label={`${s.kind === "permanent" || s.pickupMode === "approval" ? "Bid on" : "Pick up"} ${s.title}`}
                    >
                      <Check size={16} /> {s.kind === "permanent" || s.pickupMode === "approval" ? "Bid" : "Pick up"}
                    </button>
                    {mineRow?.response !== "declined" && (
                      <button className="hub-btn" disabled={busy} onClick={() => respond(s, "decline")} aria-label={`Decline ${s.title}`}>
                        <X size={16} /> Decline
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {!loading && notYet.length > 0 && (
        <>
          <h3 style={{ marginTop: 24 }}>Open, but not to you yet</h3>
          <ul className="hub-list" aria-label="Open shifts you cannot take yet">
            {notYet.map(({ shift, siteName: name, blocker }) => (
              <li className="hub-list-item" key={shift.id}>
                <div className="hub-item-main">
                  <span className="hub-item-title">{shift.title} · {name ?? siteName(shift.siteId)}</span>
                  <span className="hub-item-sub">{describeOpenShiftWhen(shift)} · {kindLabel(shift)}</span>
                  <span className="open-shift-why">
                    <CircleSlash size={18} aria-hidden="true" /> {blockerHelp(blocker ?? "")}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {canPost && (
        <>
          <p className="open-shift-pointer">
            <CalendarDays size={18} aria-hidden="true" />
            <span>
              Hours that read &ldquo;Open&rdquo; or &ldquo;Not covered&rdquo; on Scheduling are not offered to staff until you post them.{" "}
              {pageVisible(session, "Scheduling") && (
                <a href={routeHash({ page: "Scheduling" })}>See uncovered hours on Scheduling</a>
              )}
            </span>
          </p>
          {posting ? (
            <PostCoverageForm
              session={session}
              sites={sites}
              canPostAgency={canPostAgency}
              flagHours={flagHours}
              weekRange={weekRange}
              busy={busy}
              error={error}
              onPost={post}
              onClose={closeForm}
            />
          ) : (
            <div className="hub-form-actions" style={{ marginTop: 24, marginBottom: 20 }}>
              <button id={POST_COVERAGE_ID} className="hub-btn primary" onClick={() => {
                setError("");
                setNotice("");
                setPosting(true);
              }}>
                <Plus size={18} /> Post coverage
              </button>
            </div>
          )}

          <h3>Your postings</h3>
          {managed.length === 0 ? (
            <Empty title="Nothing posted yet" text="Shifts you post, and who responded, show here." mark="quiet" />
          ) : (
            <ul className="hub-list">
              {managed.map((s) => {
                const rows = responses.filter((r) => r.openShiftId === s.id);
                const bids = rankBids(rows.filter((r) => r.response === "requested" && !r.decision));
                const filled = rows.filter((r) => r.response === "picked_up" || r.decision === "approved");
                const declined = rows.filter((r) => r.response === "declined");
                const open = isOpenForResponses(s, now);
                return (
                  <li className="hub-list-item" key={s.id} style={{ flexDirection: "column", alignItems: "stretch" }}>
                    <div className="hub-item-main">
                      <span className="hub-item-title">{s.title} · {siteName(s.siteId)}</span>
                      <span className="hub-item-sub">
                        {describeOpenShiftWhen(s)} · {kindLabel(s)} · {s.filledCount} of {s.slots} filled
                      </span>
                      <span className={`hub-status ${s.status === "filled" ? "approved" : s.status === "cancelled" || !open ? "denied" : "info"}`} style={{ marginTop: 6 }}>
                        {s.status === "open" && !open ? "Closed: shift started" : s.status === "open" ? "Open" : s.status === "filled" ? "Filled" : "Cancelled"}
                      </span>
                    </div>
                    {filled.length > 0 && (
                      <p className="hub-sub" style={{ margin: "8px 0 0" }}>
                        Assigned: {filled.map((r) => r.staffName).join(", ")}
                      </p>
                    )}
                    {bids.length > 0 && (
                      <ul className="hub-list" style={{ marginTop: 8 }} aria-label={`Bids for ${s.title}`}>
                        {bids.map((b, i) => (
                          <li className="hub-list-item" key={b.id}>
                            <div className="hub-item-main">
                              <span className="hub-item-title">
                                {b.staffName}
                                {i === 0 && !b.wouldBeOvertime ? " · Best fit" : ""}
                              </span>
                              <span className="hub-item-sub">
                                {b.weekHoursBefore}h already {s.kind === "permanent" ? "per week" : "that week"}
                                {b.wouldBeOvertime ? ` · past ${formatHours(flagHours)} hours: approving allows overtime` : ""}
                                {!b.trainedAtSite ? " · not trained at this site yet" : ""}
                              </span>
                            </div>
                            {open && (
                              <div className="hub-form-actions" style={{ margin: 0 }}>
                                <button className="hub-btn primary" disabled={busy} onClick={() => run(async () => {
                                  await store.decideBid(b.id, true);
                                  return `${b.staffName} has ${s.title}.`;
                                })}>
                                  <Check size={16} /> Approve
                                </button>
                                <button className="hub-btn" disabled={busy} onClick={() => run(async () => {
                                  await store.decideBid(b.id, false);
                                  return `${b.staffName}'s bid was not approved.`;
                                })}>
                                  <X size={16} /> Deny
                                </button>
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="hub-sub" style={{ margin: "8px 0 0" }}>
                      {declined.length > 0 ? `Declined: ${declined.map((r) => r.staffName).join(", ")}` : "No declines yet."}
                    </p>
                    {open && s.id in candidates && (
                      <CandidateList rows={candidates[s.id]} siteName={siteName(s.siteId)} />
                    )}
                    {s.status === "open" && open && (
                      <div className="hub-form-actions">
                        {store.listCandidates && !candidates[s.id] && (
                          <button className="hub-btn" disabled={busy} onClick={() => void loadCandidates(s.id)}>
                            <Users size={16} /> Who can take this?
                          </button>
                        )}
                        <button className="hub-btn" disabled={busy} onClick={() => void cancelPosting(s)}>
                          <X size={16} /> Cancel posting
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

/**
 * The post form. It is mounted only while open, so Cancel leaves nothing
 * behind and the next one starts fresh.
 */
function PostCoverageForm({
  session,
  sites,
  canPostAgency,
  flagHours,
  weekRange,
  busy,
  error,
  onPost,
  onClose,
}: {
  session: SessionUser;
  sites: SiteOption[];
  canPostAgency: boolean;
  flagHours: number;
  weekRange: string;
  busy: boolean;
  error: string;
  onPost: (draft: OpenShiftInput) => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<OpenShiftKind>("temporary");
  // T650: never start on a house the person did not pick. Their own home,
  // or the only one there is; otherwise they choose.
  const [siteId, setSiteId] = useState(
    session.siteId && sites.some((s) => s.id === session.siteId)
      ? session.siteId
      : sites.length === 1 ? sites[0].id : "",
  );
  const [agencyWide, setAgencyWide] = useState(false);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(todayStamp(new Date(Date.now() + 86_400_000)));
  const [start, setStart] = useState("14:30");
  const [end, setEnd] = useState("22:30");
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [effectiveFrom, setEffectiveFrom] = useState(todayStamp(new Date(Date.now() + 7 * 86_400_000)));
  const [pickupMode, setPickupMode] = useState<OpenShiftPickupMode>("approval");
  const [slots, setSlots] = useState(1);
  const [notes, setNotes] = useState("");

  const draft: OpenShiftInput = useMemo(() => {
    const window = kind === "temporary" ? temporaryWindow(date, start, end) : null;
    return {
      siteId,
      kind,
      audience: kind === "permanent" && agencyWide ? "agency" : "site",
      title,
      startsAt: window?.startsAt ?? null,
      endsAt: window?.endsAt ?? null,
      days,
      windowStart: start,
      windowEnd: end,
      effectiveFrom,
      notes,
      slots,
      pickupMode: kind === "permanent" ? "approval" : pickupMode,
    };
  }, [siteId, kind, agencyWide, title, date, start, end, days, effectiveFrom, notes, slots, pickupMode]);

  const draftHours =
    kind === "temporary"
      ? draft.startsAt && draft.endsAt ? shiftHours(draft.startsAt, draft.endsAt) : 0
      : permanentWeeklyHours(days, start, end);
  // What it opened with, so Escape asks only when something was entered.
  const [initial] = useState(() => JSON.stringify(draft));

  // A preset reads as pressed exactly while the (independently editable)
  // start/end fields equal its times; the ToggleGroup value derives from
  // the fields, never the other way round.
  const activePreset = SHIFT_PRESETS.find((p) => p.start === start && p.end === end);

  return (
    <OrderForm
      as="div"
      className="hub-inline-form"
      label="Post coverage"
      busy={busy}
      unsaved={JSON.stringify(draft) !== initial}
      onClose={onClose}
    >
      <h3>Post coverage</h3>
      <div className="hub-form">
        <label className="hub-form-wide">
          Name
          <input id="open-shift-title" value={title} placeholder="Evening 2:30–10:30" onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          Type
          <AppSelect
            id="open-shift-kind"
            value={kind}
            onChange={(next) => setKind(next as OpenShiftKind)}
            options={[
              { value: "temporary", label: "Temporary: one shift" },
              { value: "permanent", label: "Permanent: every week" },
            ]}
          />
        </label>
        <label>
          Program site
          <AppSelect
            id="open-shift-site"
            value={siteId}
            onChange={setSiteId}
            options={[
              ...(sites.length > 1 ? [{ value: "", label: "Choose a program site" }] : []),
              ...sites.map((s) => ({ value: s.id, label: s.name })),
            ]}
          />
        </label>
        {kind === "permanent" && canPostAgency && (
          <label>
            Who can apply
            <AppSelect
              id="open-shift-audience"
              value={agencyWide ? "agency" : "site"}
              onChange={(next) => setAgencyWide(next === "agency")}
              options={[
                { value: "site", label: "Staff trained at this site" },
                { value: "agency", label: "Everyone in the agency" },
              ]}
            />
          </label>
        )}
        <div className="hub-form-wide">
          <span className="hub-sub">Usual shifts</span>
          <ToggleGroup
            className="hub-chip-row"
            aria-label="Usual shift times"
            deselectable={false}
            value={activePreset ? [activePreset.label] : []}
            onValueChange={(next) => {
              const preset = SHIFT_PRESETS.find((p) => p.label === next[0]);
              if (!preset) return;
              setStart(preset.start);
              setEnd(preset.end);
              if (!title.trim()) setTitle(preset.label);
            }}
          >
            {SHIFT_PRESETS.map((p) => (
              <Toggle key={p.label} value={p.label} className="hub-chip">
                {p.label}
              </Toggle>
            ))}
          </ToggleGroup>
        </div>
        {kind === "temporary" ? (
          <label>
            Date
            <input id="open-shift-date" type="date" value={date} min={todayStamp()} onChange={(e) => setDate(e.target.value)} />
          </label>
        ) : (
          <label>
            Starts on
            <input id="open-shift-effective" type="date" value={effectiveFrom} min={todayStamp()} onChange={(e) => setEffectiveFrom(e.target.value)} />
          </label>
        )}
        <label>
          Start time
          <input id="open-shift-start" type="time" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label>
          End time
          <input id="open-shift-end" type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
        </label>
        {kind === "permanent" && (
          <div className="hub-form-wide">
            <span className="hub-sub">Days</span>
            <ToggleGroup
              className="hub-chip-row"
              aria-label="Days of the week"
              multiple
              value={days.map(String)}
              onValueChange={(next) =>
                setDays(next.map(Number).sort((a, b) => a - b))
              }
            >
              {STAFFING_DAY_LABELS.map((label, d) => (
                <Toggle key={label} value={String(d)} className="hub-chip">
                  {label}
                </Toggle>
              ))}
            </ToggleGroup>
          </div>
        )}
        {kind === "temporary" && (
          <label>
            How it&rsquo;s filled
            <AppSelect
              id="open-shift-mode"
              value={pickupMode}
              onChange={(next) => setPickupMode(next as OpenShiftPickupMode)}
              options={[
                { value: "approval", label: "Bids: I choose who gets it" },
                { value: "first_come", label: "First come, first served" },
              ]}
            />
          </label>
        )}
        <label>
          Staff needed
          <input id="open-shift-slots" type="number" min={1} max={10} value={slots} onChange={(e) => setSlots(Number(e.target.value))} />
        </label>
        <label className="hub-form-wide">
          Notes (optional)
          <textarea id="open-shift-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <p className="hub-form-wide hub-sub">
          {kind === "temporary"
            ? `${draftHours || 0} hours. Anyone who would go past ${formatHours(flagHours)} hours that week (${weekRange}) sends a bid for your approval instead of taking it.`
            : `${draftHours} hours a week. Permanent shifts are always bids; approving one adds it to that person's recurring schedule.`}
        </p>
      </div>
      {error && <div className="hub-error" role="alert">{error}</div>}
      <div className="hub-form-actions phone-form-actions clear-of-nav">
        <button className="hub-btn primary" disabled={busy} onClick={() => onPost(draft)}>
          <Send size={16} /> Post shift
        </button>
        <button className="hub-btn" disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </OrderForm>
  );
}

/** T650: who a posting reached, and what keeps the others from taking it. */
function CandidateList({ rows, siteName }: { rows: OpenShiftCandidate[] | null; siteName: string }) {
  if (rows === null) {
    return <p className="hub-sub" role="status">Who can take this could not be read. Try again.</p>;
  }
  if (rows.length === 0) {
    return (
      <p className="open-shift-why" role="status">
        <CircleSlash size={18} aria-hidden="true" /> Nobody can take it yet: no other staff work at or have the signed in-home training for {siteName}.
      </p>
    );
  }
  return (
    <ul className="open-shift-candidates" aria-label="Who can take this shift">
      {rows.map((row) => (
        <li key={row.staffId}>
          {row.blocker ? <CircleSlash size={18} aria-hidden="true" /> : <Check size={18} aria-hidden="true" />}
          <strong>{row.staffName}</strong> {candidateReason(row)}
        </li>
      ))}
    </ul>
  );
}
