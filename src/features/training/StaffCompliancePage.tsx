/**
 * LIFEPATH-P2: Staff compliance profile + training engine UI.
 *
 * - Manager view: "Not cleared to work alone" list across the agency/site.
 * - Per-staff profile: assigned sites & individuals, required vs complete vs
 *   overdue vs N/A lines, hours vs the 20h/8h-HM in-ratio gate, whole-checklist
 *   countersignatures, and the prominent NOT CLEARED banner when the gate fails.
 * - Certificate tracking hook: a marked extension point below (Phase 4 fills it).
 */
import { useEffect, useRef, useState } from "react";
import { Badge, Empty, Modal, PageHeading, formatDate } from "../../components";
import StatusBadge from "../../components/StatusBadge";
import { fromRequirementStatus } from "../../data/complianceStatus";
import { useData } from "../../data/DataProvider";
import { centralTodayIso } from "../../data/menuRecords";
import StaffCertificatesModal from "../certificates/StaffCertificatesModal";
import { canViewTrainingRoster, canWaiveTrainingHours, hasPermission } from "../../data/permissions";
import { SignatureField } from "../signatures/SignatureField";
import ReauthSheet from "../signatures/ReauthSheet";
import { saveAndInitialTrainingLine } from "./trainingLineSigning";
import ComplyrerRecordMark from "../../components/ComplyrerRecordMark";
import SignatureAdoption from "../signatures/SignatureAdoption";
import SignatureSeal from "../signatures/SignatureSeal";
import {
  formatSignatureDate,
  ReauthRequiredError,
  suggestInitials,
} from "../signatures/signatureUtils";
import {
  latestLineEvent,
  lineNeedsReinitial,
  trainingChecklistDocId,
  trainingCountersignPayload,
  trainingLineFieldName,
  trainingLinePayloadFromView,
} from "../signatures/documentPayloads";
import {
  sealNeedsReinitial,
  trainingLineSealState,
  type TrainingLineSealState,
} from "./lineSeal";
import { can } from "../../data/status";
import { trainingRosterView } from "./rosterState";
import { downloadBlob } from "../../data/openFile";
import {
  buildStaffTrainingChecklistPdf,
  staffTrainingFileName,
} from "../../pdf/trainingChecklistPdf";
import {
  canEditTrainingLine,
  canRequestTrainingCorrection,
  canSignTrainingAsHm,
} from "../../data/chart";
import { TRAINING_LINE_MAX_HOURS, trainingLandingMode } from "./gate";
import { formatHours, individualResources } from "./inHomeTemplate";
import { routeHash } from "../../navigation/routes";
import AssignTrainingModal from "./AssignTrainingModal";
import InHomeSheetPanel from "./InHomeSheetPanel";
import TrainingHoursWaiverPanel from "./TrainingHoursWaiverPanel";
import CourseCatalogPanel from "./CourseCatalogPanel";
import ProfileCourseCompletions from "./ProfileCourseCompletions";
import { TRAINING_HOURS_PATH } from "../../data/medClearance";
import { chartChecklistProgress, summarizeSheets } from "./inHomeSheet";
import ChartChecklistList from "./ChartChecklistList";
import { DEFAULT_TRAINING_HOUR_RULES } from "./gate";
import type {
  AdoptedSignature,
  SignatureEvent,
  StaffClearanceRow,
  StaffTrainingProfile,
  TrainingMethod,
  TrainingRequirementView,
  TrainingSignoff,
} from "../../data/types";

/** Paper rule: "Staff must initial each item below... Do not leave blanks." */
const LINES_GATE_MESSAGE =
  "Initial every training line (or mark N/A) before signing.";

const SECTION_NAMES: Record<number, string> = {
  1: "Agency basics",
  2: "Around the home",
  3: "Vehicle use",
  4: "Emergencies",
  5: "Daily duties",
  6: "Individual-specific training",
};

const METHODS: TrainingMethod[] = ["shadowing", "classroom", "video", "hands-on", "reading"];

// WS3 (accessible status system): training line verdicts go through the
// shared <StatusBadge>. A waived (N/A) line stays green-but-explicit — the
// canonical label is overridden to "N/A" so it never reads as completed.
function statusBadge(status: TrainingRequirementView["resolvedStatus"]) {
  if (status === "complete") return <StatusBadge status="compliant" />;
  if (status === "waived_na")
    return <StatusBadge status="compliant" label="N/A" />;
  if (status === "overdue") return <StatusBadge status="late" />;
  if (status === "in_progress") return <StatusBadge status="pending" />;
  return <StatusBadge status={fromRequirementStatus(status)} />;
}

export default function StaffCompliancePage({ onSaved }: { onSaved: (message: string) => void }) {
  const { api, session, workspace, refresh } = useData();
  const [rows, setRows] = useState<StaffClearanceRow[] | null>(null);
  const [rowsFailed, setRowsFailed] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [profile, setProfile] = useState<StaffTrainingProfile | null>(null);
  // Whether the selected profile is loading or its last load failed. A DSP
  // used to see "could not be loaded — ask your house manager to assign your
  // checklist" while the load was merely in flight (batch 307), and the same
  // dead end, with no retry, when it really failed.
  const [profileLoad, setProfileLoad] = useState<"idle" | "loading" | "failed">("idle");
  const [profileError, setProfileError] = useState("");
  const profileRequest = useRef(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState<
    | null
    | { kind: "initial"; requirement: TrainingRequirementView; existing?: TrainingSignoff; reinit?: boolean }
    | { kind: "waive"; requirement: TrainingRequirementView }
    | { kind: "correct"; countersignatureId: string }
    | { kind: "assign" }
  >(null);
  // The action to retry once the signer re-enters their password.
  const [reauthRetry, setReauthRetry] = useState<(() => void) | null>(null);
  // Bumped after every successful save so per-line e-initials stamps reload.
  const [signatureTick, setSignatureTick] = useState(0);
  const staffNames = Object.fromEntries(
    (workspace?.staff ?? []).map((s) => [s.id, s.name]),
  );

  const canManage = session ? can(session, "hr.view_staff") : false;
  // Roster read: hr.view_staff, the program manager, and the auditor's
  // read path (canViewTrainingRoster). Assign training, N/A waivers and
  // line edits stay on canManage (hr.view_staff) only.
  const canViewRoster = session ? canViewTrainingRoster(session) : false;
  const isHm = session ? canSignTrainingAsHm(session.roleKey) : false;
  // Roster access is wider than the hr.view_staff permission: oversight
  // roles (PM/HM/admin) land on the roster too (batch 25). Assigning
  // training still requires hr.view_staff itself (canManage).
  // Who sees the roster panels: staff viewers, training overseers (HM),
  // and the auditor read path (AUDITOR-NAV, wave 7U).
  // D41: training.waive_hours holders (the RN) need the roster to reach a
  // shortfall; the roster's population is still trainingRosterEntries.
  const canWaive = session ? canWaiveTrainingHours(session) : false;
  const canRoster = canViewRoster || isHm || canWaive;

  async function loadRows() {
    setRowsFailed(false);
    try {
      setRows(await api.listStaffNeedingClearance());
    } catch {
      setRowsFailed(true);
    }
  }

  async function loadProfile(userId: string) {
    // Only the newest request may land: a slow earlier load must not
    // overwrite (or fail over) the profile a later one already showed.
    const request = ++profileRequest.current;
    setProfileLoad("loading");
    setProfileError("");
    try {
      const loaded = await api.getStaffTrainingProfile(userId);
      if (request !== profileRequest.current) return;
      setProfile(loaded);
      setProfileLoad("idle");
    } catch (err) {
      if (request !== profileRequest.current) return;
      setProfileError((err as Error).message);
      setProfileLoad("failed");
    }
  }

  useEffect(() => {
    if (!session) return;
    if (
      trainingLandingMode({
        canViewStaff: canViewTrainingRoster(session) || canWaiveTrainingHours(session),
        roleKey: session.roleKey,
      }) === "roster"
    ) {
      loadRows();
    } else {
      setRowsFailed(true);
      setSelected(session.userId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.userId]);

  useEffect(() => {
    if (selected) loadProfile(selected);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  if (!session) return null;

  async function run(action: () => Promise<unknown>, savedMessage: string) {
    setBusy(true);
    setError("");
    try {
      await action();
      await refresh();
      if (selected) await loadProfile(selected);
      if (canRoster) await loadRows();
      setModal(null);
      setSignatureTick((tick) => tick + 1);
      onSaved(savedMessage);
    } catch (err) {
      if (err instanceof ReauthRequiredError) {
        // 13 CSR 65-3.050: open the password sheet instead of failing, then
        // retry the same action, as SignatureField does.
        setReauthRetry(() => () => void run(action, savedMessage));
      } else {
        setError((err as Error).message);
      }
    } finally {
      setBusy(false);
    }
  }

  // Wave 7S (batches 75/76 + 103): the verdict comes from the roster
  // selector — loading, failed, and loaded-empty rosters get honest
  // states, and "Everyone is cleared" exists only for a loaded roster
  // whose every displayed row carries the canonical profile verdict.
  const roster = trainingRosterView(rows, rowsFailed);

  return (
    <div data-tour="training">
      <PageHeading
        title="Training"
        description="In-home training and site readiness: every item acknowledged or marked N/A, the agency's training-hour minimums, and both signatures before working in-ratio."
      >
        {canRoster && (
          <button className="button" onClick={() => setSelected(session.userId)}>
            My training
          </button>
        )}
        {canManage && (
          <button className="button" onClick={() => setModal({ kind: "assign" })}>
            Assign training
          </button>
        )}
      </PageHeading>
      {error && <p className="form-error">{error}</p>}

      {/* T269: the course catalog — where training hours are earned. A
          completion reloads the open profile and the roster so hours and
          clearance update at once. */}
      <CourseCatalogPanel
        onSaved={onSaved}
        onChanged={async () => {
          await refresh();
          if (selected) await loadProfile(selected);
          if (canRoster) await loadRows();
        }}
      />

      {canRoster && roster.kind === "loading" && (
        <section className="panel" aria-label="Staff training status">
          <h2>Staff training status</h2>
          <p className="muted">Loading staff training…</p>
        </section>
      )}

      {canRoster && roster.kind === "error" && (
        <section className="panel" aria-label="Staff training status">
          <h2>Staff training status</h2>
          <Empty
            title="Staff training couldn't be loaded"
            text="Clearance can't be judged until the roster loads — a failed load never means everyone is cleared."
          />
          <button className="button" onClick={() => void loadRows()}>
            Try again
          </button>
        </section>
      )}

      {canRoster && roster.kind === "empty" && (
        <section className="panel" aria-label="All staff training status">
          <h2>All staff</h2>
          <Empty
            title="No staff in scope"
            text="No staff members are in scope for this view, so there is no clearance verdict to show."
          />
        </section>
      )}

      {canRoster && roster.kind === "ready" && (
        <section className="panel" aria-label="Not cleared to work alone">
          <h2>Not cleared to work alone</h2>
          {roster.allCleared ? (
            <Empty
              title="Everyone is cleared"
              text="Every staff member in the roster meets the in-ratio gate."
            />
          ) : (
            <ul className="clearance-list">
              {roster.notCleared.map((row) => (
                <li key={row.userId}>
                  <div>
                    <strong>{row.fullName}</strong>
                    <span className="muted"> · {row.siteName}</span>
                    <ul className="gate-reasons">
                      {row.gateReasons.slice(0, 4).map((reason, i) => (
                        <li key={i}>{reason}</li>
                      ))}
                      {row.hoursWaiverNote && <li className="gate-waived">{row.hoursWaiverNote}</li>}
                    </ul>
                  </div>
                  <div className="clearance-meta">
                    <span className="muted">
                      {row.hoursTotal.toFixed(1)}h ({row.hoursWithHm.toFixed(1)}h HM)
                    </span>
                    <button className="button" onClick={() => setSelected(row.userId)}>
                      Open profile
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {canRoster && roster.kind === "ready" && (
        <section className="panel" aria-label="All staff training status">
          <h2>All staff</h2>
          <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Staff</th>
                <th>Site</th>
                <th>Status</th>
                <th>Lines</th>
                <th>Hours</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {roster.rows.map((row) => (
                <tr key={row.userId}>
                  <td>{row.fullName}</td>
                  <td>{row.siteName}</td>
                  <td>
                    {row.clearedForInRatio ? (
                      <StatusBadge status="compliant" label="Cleared" />
                    ) : (
                      <StatusBadge status="attention" label="Not cleared" />
                    )}
                  </td>
                  <td className="cell-wrap">
                    {row.pendingCount + row.overdueCount} open
                    {row.overdueCount > 0 ? ` (${row.overdueCount} overdue)` : ""}
                  </td>
                  <td className="cell-wrap">
                    {row.hoursTotal.toFixed(1)}h · {row.hoursWithHm.toFixed(1)}h HM
                    {row.hoursWaiverNote && (
                      <span className="muted" title={row.hoursWaiverNote}>
                        {" "}
                        · shortfall waived
                      </span>
                    )}
                  </td>
                  <td>
                    <button className="button" onClick={() => setSelected(row.userId)}>
                      Open profile
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </section>
      )}

      {profile && (
        <ProfilePanel
          profile={profile}
          sessionUserId={session.userId}
          sessionRoleKey={session.roleKey}
          canManage={canManage}
          isHm={isHm}
          busy={busy}
          signatureTick={signatureTick}
          staffNames={staffNames}
          onInitial={(requirement) => setModal({ kind: "initial", requirement })}
          onReinitial={(requirement, existing) =>
            setModal({ kind: "initial", requirement, existing, reinit: true })
          }
          onEdit={(requirement, existing) =>
            setModal({ kind: "initial", requirement, existing })
          }
          onWaive={(requirement) => setModal({ kind: "waive", requirement })}
          onCorrect={(countersignatureId) => setModal({ kind: "correct", countersignatureId })}
          run={(action, message) => void run(action, message)}
          onQuickAck={async (requirement, trainerUserId) => {
            // Tap to acknowledge: the adopted e-initials stamp the line with
            // today's date and time. No adoption yet -> the full modal, which
            // walks through adopting one first.
            let adopted = null;
            try {
              adopted = await api.getMySignature();
            } catch {
              adopted = null;
            }
            if (!adopted) {
              setModal({ kind: "initial", requirement });
              return;
            }
            await run(
              () =>
                saveAndInitialTrainingLine(api, {
                  sessionUserId: session.userId,
                  staffUserId: profile?.userId ?? "",
                  requirement,
                  input: {
                    initials: suggestInitials(session.fullName),
                    signedOn: centralTodayIso(),
                    trainerUserId,
                    method: undefined,
                    hoursTotal: 0,
                    hoursWithHm: 0,
                  },
                }),
              "Acknowledged.",
            );
          }}
          onClose={() => {
            setSelected(null);
            setProfile(null);
          }}
        />
      )}

      {modal?.kind === "initial" && (
        <InitialLineModal
          requirement={modal.requirement}
          existing={modal.existing}
          reinit={modal.reinit}
          staffUserId={profile?.userId ?? ""}
          roster={workspace?.staff ?? []}
          busy={busy}
          onClose={() => setModal(null)}
          onSubmit={(input) =>
            run(
              () =>
                saveAndInitialTrainingLine(api, {
                  sessionUserId: session.userId,
                  staffUserId: profile?.userId ?? "",
                  requirement: modal.requirement,
                  input,
                  reinit: modal.reinit,
                }),
              profile?.userId !== session.userId
                ? "Training line saved. The staff member still needs to initial it."
                : modal.existing
                  ? "Training line updated and re-initialed."
                  : "Training line initialed.",
            )
          }
        />
      )}
      {reauthRetry && (
        <ReauthSheet
          onClose={() => setReauthRetry(null)}
          onVerified={() => {
            const retry = reauthRetry;
            setReauthRetry(null);
            retry();
          }}
        />
      )}
      {modal?.kind === "waive" && (
        <WaiveLineModal
          requirement={modal.requirement}
          busy={busy}
          onClose={() => setModal(null)}
          onSubmit={(reason) =>
            run(() => api.waiveRequirementLine(modal.requirement.id, reason), "Line marked N/A.")
          }
        />
      )}
      {modal?.kind === "correct" && (
        <RequestCorrectionModal
          busy={busy}
          onClose={() => setModal(null)}
          onSubmit={(reason) =>
            run(
              () =>
                api.requestTrainingCorrection({
                  countersignatureId: modal.countersignatureId,
                  reason,
                }),
              "Correction requested — the sheet is unlocked.",
            )
          }
        />
      )}
      {modal?.kind === "assign" && workspace && (
        <AssignTrainingModal
          staff={workspace.staff}
          sites={workspace.sites}
          individuals={workspace.individuals}
          busy={busy}
          onClose={() => setModal(null)}
          onSubmit={(input) =>
            run(() => api.assignTraining(input), "Training assigned.")
          }
        />
      )}
      {selected && !profile && profileLoad === "loading" && (
        <section className="panel" aria-label="Training profile">
          <p className="muted">Loading training profile…</p>
        </section>
      )}
      {selected && profileLoad === "failed" && (
        <section className="panel" aria-label="Training profile">
          <Empty
            title="Training profile couldn't be loaded"
            text={`${
              selected === session.userId ? "Your training profile" : "This training profile"
            } didn't load${profileError ? ` (${profileError})` : ""}. Nothing was changed — try again.`}
          />
          <button className="button" onClick={() => void loadProfile(selected)}>
            Try again
          </button>
        </section>
      )}
    </div>
  );
}

function ProfilePanel({
  profile,
  sessionUserId,
  sessionRoleKey,
  canManage,
  isHm,
  busy,
  signatureTick,
  staffNames,
  onInitial,
  onReinitial,
  onEdit,
  onWaive,
  onCorrect,
  run,
  onQuickAck,
  onClose,
}: {
  profile: StaffTrainingProfile;
  sessionUserId: string;
  sessionRoleKey: string;
  canManage: boolean;
  isHm: boolean;
  busy: boolean;
  /** Bumped after every successful save so per-line stamps reload. */
  signatureTick: number;
  staffNames: Record<string, string>;
  onInitial: (requirement: TrainingRequirementView) => void;
  onReinitial: (requirement: TrainingRequirementView, existing: TrainingSignoff) => void;
  onEdit: (requirement: TrainingRequirementView, existing: TrainingSignoff) => void;
  onWaive: (requirement: TrainingRequirementView) => void;
  onCorrect: (countersignatureId: string) => void;
  run: (action: () => Promise<unknown>, message: string) => void;
  onQuickAck: (requirement: TrainingRequirementView, trainerUserId: string) => void;
  onClose: () => void;
}) {
  const { api, session, workspace } = useData();
  const [hoursVerified, setHoursVerified] = useState<Record<string, boolean>>({});
  const [trainedBy, setTrainedBy] = useState("");
  const siteNames = Object.fromEntries((workspace?.sites ?? []).map((site) => [site.id, site.name]));
  const sheets = summarizeSheets(
    profile,
    (siteId) => siteNames[siteId] ?? "Program site",
    centralTodayIso(),
  );
  const rules = profile.hourRules ?? DEFAULT_TRAINING_HOUR_RULES;
  const chartChecklists = profile.chartChecklists ?? [];
  const chartItems = chartChecklistProgress(chartChecklists);
  const chartSigned = chartChecklists.some((row) => row.staffSignedAt || row.hmSignedAt);
  const [showCertificates, setShowCertificates] = useState(false);
  const sessionAgencyName = session?.agencyName ?? "Agency";
  const sections = [1, 2, 3, 4, 5, 6].map((section) => ({
    section,
    lines: profile.requirements.filter((row) => row.section === section),
  }));
  const canInitialOwn = profile.userId === sessionUserId;
  const canEditLines = canEditTrainingLine(sessionRoleKey);
  const canCorrect = canRequestTrainingCorrection(sessionRoleKey);
  const lockedSiteIds = new Set(
    profile.countersignatures
      .filter((counter) => counter.hmSignedAt)
      .map((counter) => counter.siteId),
  );
  const firstSiteId = profile.requirements.find((row) => row.siteId)?.siteId ?? null;

  // Per-line e-initials events, loaded ONCE per site checklist (not one
  // SignatureField per row — 60 rows × 2 API calls would hammer mobile).
  // eventsLoaded gates every verdict derived from the events (the
  // "Needs re-initialing" hint, the stamp, the owner's Re-initial
  // button): until the sheet's events land, the empty set must not read
  // as "no stamp exists" — that flash was half of the wave-5 item-2
  // mismatch, and a previous profile's events must never verdict a
  // newly opened profile's lines either.
  const [siteEvents, setSiteEvents] = useState<Record<string, SignatureEvent[]>>(
    {},
  );
  const [eventsLoaded, setEventsLoaded] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setEventsLoaded(false);
    (async () => {
      const siteIds = [
        ...new Set(
          [
            ...profile.requirements.map((row) => row.siteId),
            ...profile.countersignatures.map((counter) => counter.siteId),
          ].filter((id): id is string => id != null),
        ),
      ];
      const loaded: Record<string, SignatureEvent[]> = {};
      for (const siteId of siteIds) {
        try {
          loaded[siteId] = await api.getSignatureEvents(
            "training_checklist",
            trainingChecklistDocId(profile.userId, siteId),
          );
        } catch {
          loaded[siteId] = [];
        }
      }
      if (!cancelled) {
        setSiteEvents(loaded);
        setEventsLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, profile.userId, signatureTick]);

  // All per-line initials events across the profile's site checklists.
  const allLineEvents = Object.values(siteEvents).flat();

  // Seal verdict per line (missing / invalid / valid). An invalid seal is as
  // unusable as a missing one, so the owner gets Re-initial for both —
  // before, an invalid line offered no control at all and could never be
  // completed (batches 307-310).
  const [sealStates, setSealStates] = useState<Record<string, TrainingLineSealState>>({});
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const events = Object.values(siteEvents).flat();
      const next: Record<string, TrainingLineSealState> = {};
      for (const line of profile.requirements) {
        next[line.id] = await trainingLineSealState(line, events);
      }
      if (!cancelled) setSealStates(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [profile, siteEvents]);

  /** Paper rule: every line initialed or N/A — no blanks. */
  function linesGate(siteId: string): { allResolved: boolean; openCount: number } {
    const open = profile.requirements.filter(
      (row) =>
        row.siteId === siteId &&
        row.resolvedStatus !== "complete" &&
        row.resolvedStatus !== "waived_na",
    );
    return { allResolved: open.length === 0, openCount: open.length };
  }

  function staffSignedForSite(
    siteId: string,
    counter: { staffSignedAt: string | null },
  ): boolean {
    if (counter.staffSignedAt) return true;
    return (siteEvents[siteId] ?? []).some(
      (event) => event.fieldName === "staff_sign",
    );
  }

  /** A stamped line whose sign-off was edited after stamping. */
  function needsReinitial(line: TrainingRequirementView): boolean {
    return lineNeedsReinitial(line.signoff, allLineEvents, line.id);
  }
  return (
    <section className="panel" aria-label={`${profile.fullName} training profile`}>
      <div className="panel-head">
        <h2>{profile.fullName}</h2>
        <button className="icon-button" onClick={onClose} aria-label="Close profile">
          ✕
        </button>
      </div>

      {!profile.clearedForInRatio ? (
        <div
          className="clearance-banner"
          role="alert"
          style={{
            background: "#fbe9e4",
            border: "1px solid #eec5b8",
            borderRadius: 8,
            padding: "14px 16px",
            marginBottom: 16,
          }}
        >
          <strong style={{ color: "#8f3b26" }}>NOT CLEARED TO WORK ALONE / IN-RATIO</strong>
          <ul className="gate-reasons">
            {profile.gateReasons.map((reason, i) => (
              <li key={i}>{reason}</li>
            ))}
            {(profile.gateWaivedNotes ?? []).map((note) => (
              <li key={note} className="gate-waived">
                {note}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="readiness-banner">
          <strong>Cleared for in-ratio work</strong>
          <p>
            {profile.hoursTotal.toFixed(1)} training hours · {profile.hoursWithHm.toFixed(1)} with the
            house manager
            {profile.hoursWaiver ? " (hours shortfall waived — see below)" : ""} · all lines complete ·
            checklist countersigned.
          </p>
        </div>
      )}

      <dl className="stat-row">
        <div>
          <dt>Training hours</dt>
          <dd>
            {formatHours(profile.hoursTotal)} / {formatHours(rules.minHours)}
          </dd>
        </div>
        <div>
          <dt>Hours with HM</dt>
          <dd>
            {formatHours(profile.hoursWithHm)} / {formatHours(rules.minHmHours)}
          </dd>
        </div>
        <div>
          <dt>Lines</dt>
          <dd>
            {profile.counts.complete} complete · {profile.counts.pending} pending ·{" "}
            {profile.counts.overdue} overdue · {profile.counts.waived} N/A
          </dd>
        </div>
        {chartChecklists.length > 0 && (
          <div>
            <dt>Chart checklist items</dt>
            <dd>
              {chartItems.done} / {chartItems.total} checked ·{" "}
              {chartChecklists.filter((row) => row.staffSignedAt && row.hmSignedAt).length} of{" "}
              {chartChecklists.length} fully signed
            </dd>
          </div>
        )}
      </dl>
      <p className="muted">
        Sites: {profile.siteNames.join(", ") || "—"}
        {profile.individualNames.length > 0 &&
          ` · Individuals: ${profile.individualNames.map((p) => p.fullName).join(", ")}`}
      </p>

      {profile.hoursShort && !profile.hoursWaiver && (
        <p className="muted" role="note">
          {formatHours(Math.max(0, rules.minHours - profile.hoursTotal))} more training hours
          {profile.hoursWithHm < rules.minHmHours &&
            ` (${formatHours(rules.minHmHours - profile.hoursWithHm)} of them with the House Manager)`}{" "}
          needed — earn them in {TRAINING_HOURS_PATH} at the top of this page.
        </p>
      )}

      <ProfileCourseCompletions profile={profile} busy={busy} run={run} />

      <TrainingHoursWaiverPanel profile={profile} busy={busy} run={run} />

      {sheets.map((sheet) => (
        <InHomeSheetPanel
          key={sheet.siteId}
          profile={profile}
          sheet={sheet}
          isOwner={canInitialOwn}
          isReviewer={isHm && !canInitialOwn}
          canLogSessions={canInitialOwn || canManage || isHm}
          busy={busy}
          hoursVerified={hoursVerified[sheet.siteId] ?? false}
          onHoursVerified={(value) =>
            setHoursVerified((prev) => ({ ...prev, [sheet.siteId]: value }))
          }
          run={run}
        />
      ))}

      {canInitialOwn && profile.requirements.some((row) => !row.signoff) && (
        <label className="inhome-trained-by">
          Trained by (used when you tap Acknowledge)
          <select value={trainedBy} onChange={(e) => setTrainedBy(e.target.value)}>
            <option value="">Select your trainer…</option>
            {(workspace?.staff ?? [])
              .filter((member) => member.id !== profile.userId)
              .map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name}
                </option>
              ))}
          </select>
        </label>
      )}

      {sections.map(
        ({ section, lines }) =>
          lines.length > 0 && (
            <div key={section}>
              <h3>
                Section {section} — {SECTION_NAMES[section]}
              </h3>
              <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Training item</th>
                    <th>For</th>
                    <th>Status</th>
                    <th>Initials</th>
                    <th>Hours</th>
                    {(canInitialOwn || canManage) && <th></th>}
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line) => {
                    const locked = line.siteId != null && lockedSiteIds.has(line.siteId);
                    const signoff = line.signoff;
                    const needsReinitialStamp =
                      eventsLoaded && needsReinitial(line);
                    const ownerMustReinitial =
                      canInitialOwn &&
                      (needsReinitialStamp ||
                        (eventsLoaded && sealNeedsReinitial(sealStates[line.id])));
                    const latestEvent = latestLineEvent(allLineEvents, line.id);
                    const signerName =
                      (signoff?.signedByUserId && staffNames[signoff.signedByUserId]) ??
                      "—";
                    return (
                      <tr key={line.id}>
                        <td>{line.topicTitle}</td>
                        <td>
                          {line.individualName ?? "—"}
                          {line.section === 6 && line.individualId && (
                            <span className="inhome-resource-links">
                              {individualResources(line.topicId).map((link) => (
                                <a
                                  key={link.anchor}
                                  href={routeHash({
                                    page: "Individual chart",
                                    individualId: line.individualId as string,
                                    anchor: link.anchor,
                                  })}
                                >
                                  {link.label}
                                </a>
                              ))}
                            </span>
                          )}
                        </td>
                        <td>{statusBadge(line.resolvedStatus)}</td>
                        <td>
                          {signoff ? (
                            <>
                              {signoff.na ? (
                                <>
                                  N/A · {formatDate(signoff.signedOn)}
                                  <br />
                                  <small className="muted">{signoff.naReason}</small>
                                </>
                              ) : !eventsLoaded ? (
                                <span className="muted">Checking initials…</span>
                              ) : needsReinitialStamp || !latestEvent ? (
                                <span className="reinitial-hint">
                                  Needs re-initialing
                                </span>
                              ) : (
                                <LineInitialsStamp
                                  event={latestEvent}
                                  documentTitle={`Training checklist — ${line.topicTitle}`}
                                  documentId={trainingChecklistDocId(
                                    profile.userId,
                                    line.siteId ?? "",
                                  )}
                                  getDocumentPayload={() =>
                                    trainingLinePayloadFromView(line)
                                  }
                                />
                              )}
                              <br />
                              <small className="muted">
                                Trainer: {signoff.trainerName}
                                {signoff.selfTraining ? " (self-training — flagged for review)" : ""}{" "}
                                · Recorded by: {signerName}
                              </small>
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>
                          {signoff && !signoff.na
                            ? `${signoff.hoursTotal}h${signoff.hoursWithHm > 0 ? ` (${signoff.hoursWithHm}h HM)` : ""}`
                            : "—"}
                        </td>
                        {(canInitialOwn || canManage) && (
                          <td>
                            {!signoff && !locked && canInitialOwn && (
                              <>
                                <button
                                  className="button primary touch"
                                  disabled={busy || !trainedBy}
                                  title={trainedBy ? undefined : "Choose who trained you first"}
                                  onClick={() => onQuickAck(line, trainedBy)}
                                >
                                  Acknowledge
                                </button>{" "}
                              </>
                            )}
                            {(!signoff || ownerMustReinitial) && !locked && (
                              <button
                                className="button touch"
                                disabled={busy}
                                onClick={() =>
                                  signoff
                                    ? onReinitial(line, signoff)
                                    : onInitial(line)
                                }
                              >
                                {signoff ? "Re-initial" : "Initial"}
                              </button>
                            )}
                            {!signoff && !locked && (canManage || canInitialOwn) && (
                              <>
                                {" "}
                                <button
                                  className="button touch"
                                  disabled={busy}
                                  onClick={() => onWaive(line)}
                                >
                                  N/A
                                </button>
                              </>
                            )}
                            {signoff && !locked && canEditLines && (
                              <>
                                {" "}
                                <button
                                  className="button touch"
                                  disabled={busy}
                                  onClick={() => onEdit(line, signoff)}
                                >
                                  Edit
                                </button>
                              </>
                            )}
                            {locked && <small className="muted">Locked</small>}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </div>
          ),
      )}

      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <h3 style={{ margin: 0 }}>Checklist signatures</h3>
        <button
          className="button"
          onClick={() => {
            const doc = buildStaffTrainingChecklistPdf({
              agencyName: sessionAgencyName,
              logoDataUrl: workspace?.branding.logoUrl ?? null,
              staffName: profile.fullName,
              siteNames: profile.siteNames,
              hoursTotal: profile.hoursTotal,
              hoursWithHm: profile.hoursWithHm,
              lines: profile.requirements.map((row) => ({
                title: row.topicTitle,
                section: `Section ${row.section}`,
                initials: row.signoff?.initials ?? null,
                signedOn: row.signoff?.signedOn ?? null,
                na: row.signoff?.na ?? false,
                naReason: row.signoff?.naReason ?? null,
                trainerName: row.signoff?.trainerName ?? "",
              })),
              signatures: profile.countersignatures.map((counter) => ({
                siteName: profile.siteNames[0] ?? counter.siteId,
                staff: {
                  name: counter.staffSignatureName,
                  signedAt: counter.staffSignedAt,
                },
                hm: {
                  name: counter.hmSignatureName,
                  signedAt: counter.hmSignedAt,
                },
              })),
            });
            downloadBlob(
              staffTrainingFileName(profile.fullName),
              doc.output("blob") as Blob,
            );
          }}
        >
          Download checklist PDF
        </button>
      </div>
      <ComplyrerRecordMark
        documentId={`training-checklist:${profile.userId}`}
        generatedAt={new Date().toISOString()}
      />
      <ChartChecklistList
        checklists={chartChecklists}
        heading="Signed on Individuals' charts"
      />
      {profile.countersignatures.length === 0 && (
        <>
          {!chartSigned && (
            <p className="muted">No signatures yet for this staff member.</p>
          )}
          {canInitialOwn && firstSiteId && (
            <TrainingSignField
              profile={profile}
              siteId={firstSiteId}
              fieldName="staff_sign"
              label="Staff signature"
              actionLabel="Sign as {name}"
              onSigned={() => run(async () => undefined, "Signed. Your House Manager was notified to review.")}
              canAct={linesGate(firstSiteId).allResolved}
              cantActReason={
                linesGate(firstSiteId).allResolved ? undefined : LINES_GATE_MESSAGE
              }
            />
          )}
        </>
      )}
      <ul className="signature-list">
        {profile.countersignatures.map((counter) => {
          const locked = Boolean(counter.hmSignedAt);
          const gate = linesGate(counter.siteId);
          const staffSigned = staffSignedForSite(counter.siteId, counter);
          const staffCanAct = canInitialOwn && gate.allResolved;
          // Paper order: staff signs first, then the HM countersigns — ANDed
          // with the paper rule that every line is initialed or N/A. A
          // countersignature is a second person's attestation: the sheet's
          // owner never countersigns their own sheet (batch 24).
          const hmCanAct =
            isHm &&
            !canInitialOwn &&
            staffSigned &&
            gate.allResolved &&
            (hoursVerified[counter.siteId] ?? false);
          return (
            <li key={counter.id}>
              <strong>{profile.siteNames[0] ?? counter.siteId}</strong>
              <TrainingSignField
                profile={profile}
                siteId={counter.siteId}
                fieldName="staff_sign"
                label="Staff signature"
                actionLabel="Sign as {name}"
                onSigned={() => run(async () => undefined, "Signed. Your House Manager was notified to review.")}
                canAct={staffCanAct}
                cantActReason={!gate.allResolved ? LINES_GATE_MESSAGE : "Not signed yet."}
                legacySigned={
                  counter.staffSignedAt
                    ? {
                        signerName: counter.staffSignatureName ?? "Signed",
                        signedAt: counter.staffSignedAt,
                      }
                    : null
                }
              />
              <TrainingSignField
                profile={profile}
                siteId={counter.siteId}
                fieldName="hm_countersign"
                label="House manager countersignature"
                actionLabel="Countersign as {name}"
                canAct={hmCanAct}
                cantActReason={
                  canInitialOwn
                    ? "You can't countersign your own checklist."
                    : !staffSigned
                      ? "The staffer must sign before the house manager countersigns."
                      : !gate.allResolved
                        ? LINES_GATE_MESSAGE
                        : isHm && !(hoursVerified[counter.siteId] ?? false)
                          ? "Verify the training hours above before countersigning."
                          : "Not countersigned yet."
                }
                onSigned={() =>
                  run(
                    () => api.finalizeTrainingSheet(profile.userId, counter.siteId),
                    "Sheet approved. A frozen copy was saved for audits.",
                  )
                }
                legacySigned={
                  counter.hmSignedAt
                    ? {
                        signerName: counter.hmSignatureName ?? "Signed",
                        signedAt: counter.hmSignedAt,
                      }
                    : null
                }
              />
              <span className="signature-actions">
                {locked && canCorrect && (
                  <button
                    className="button"
                    disabled={busy}
                    onClick={() => onCorrect(counter.id)}
                  >
                    Request correction
                  </button>
                )}
              </span>
              {locked && !canCorrect && (canInitialOwn || isHm) && (
                <small className="muted">
                  Locked sheets can only be corrected by an administrator, compliance
                  admin, or PM — ask one of them to unlock this sheet so lines can be
                  edited and re-signed.
                </small>
              )}
            </li>
          );
        })}
      </ul>

      {session && (hasPermission(session, "certificates.manage") || hasPermission(session, "hr.view_staff")) && <section aria-label="Certificates">
        <h3>Certificates</h3>
        <button type="button" className="button" onClick={() => setShowCertificates(true)}>View certificates</button>
        {showCertificates && <StaffCertificatesModal userId={profile.userId}
          staffName={staffNames[profile.userId] ?? "Staff member"} onClose={() => setShowCertificates(false)} />}
      </section>}
    </section>
  );
}

/**
 * Lightweight per-line e-initials stamp: the adopted initials image, the
 * signer name, the timestamp, and the tamper-evidence seal. Deliberately NOT
 * a full <InitialsField> — the events are loaded once per site checklist by
 * the parent, so each row costs at most one image fetch.
 */
function LineInitialsStamp({
  event,
  documentId,
  getDocumentPayload,
  documentTitle,
}: {
  event: SignatureEvent;
  documentId: string;
  getDocumentPayload: () => object;
  documentTitle?: string;
}) {
  const { api } = useData();
  const [imgUrl, setImgUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const url = await api.getSignatureImageUrl(`${event.userId}/initials.png`);
        if (!cancelled) setImgUrl(url);
      } catch {
        if (!cancelled) setImgUrl(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, event.userId]);

  return (
    <span className="line-initials-stamp">
      {imgUrl ? (
        <img
          src={imgUrl}
          alt={`Initials of ${event.signerName}`}
          className="line-initials-img"
        />
      ) : (
        <strong className="line-initials-fallback">{event.signerName}</strong>
      )}
      <span className="muted">{formatSignatureDate(event.signedAt)}</span>
      <SignatureSeal
        event={event}
        documentType="training_checklist"
        documentId={documentId}
        fieldName={event.fieldName}
        getDocumentPayload={getDocumentPayload}
        documentTitle={documentTitle}
      />
    </span>
  );
}

function TrainingSignField({
  profile,
  siteId,
  fieldName,
  label,
  actionLabel,
  canAct,
  cantActReason,
  legacySigned,
  onSigned,
}: {
  profile: StaffTrainingProfile;
  siteId: string;
  onSigned?: () => void;
  fieldName: "staff_sign" | "hm_countersign";
  label: string;
  actionLabel: string;
  canAct: boolean;
  cantActReason?: string;
  legacySigned?: { signerName: string; signedAt: string } | null;
}) {
  return (
    <SignatureField
      documentType="training_checklist"
      documentId={trainingChecklistDocId(profile.userId, siteId)}
      fieldName={fieldName}
      label={label}
      actionLabel={actionLabel}
      getDocumentPayload={() =>
        trainingCountersignPayload({
          userId: profile.userId,
          siteId,
          lines: profile.requirements
            .filter((row) => row.siteId === siteId)
            .map((row) => ({
              topicId: row.topicId,
              topicTitle: row.topicTitle,
              resolvedStatus: row.resolvedStatus,
            })),
        })
      }
      canAct={canAct}
      cantActReason={cantActReason}
      legacySigned={legacySigned ?? null}
      onSigned={onSigned}
    />
  );
}

function InitialLineModal({
  requirement,
  existing,
  reinit,
  staffUserId,
  roster,
  busy,
  onClose,
  onSubmit,
}: {
  requirement: TrainingRequirementView;
  existing?: TrainingSignoff;
  /** True when re-stamping a line whose sign-off was edited after stamping. */
  reinit?: boolean;
  staffUserId: string;
  roster: { id: string; name: string }[];
  busy: boolean;
  onClose: () => void;
  onSubmit: (input: {
    initials: string;
    signedOn: string;
    trainerUserId: string;
    method: TrainingMethod | undefined;
    hoursTotal: number;
    hoursWithHm: number;
    competencyText?: string;
    observerName?: string;
    evidenceRef?: string;
    renewalRule?: string;
  }) => void;
}) {
  const { api, session } = useData();
  const today = centralTodayIso();
  const [signedOn, setSignedOn] = useState(existing?.signedOn ?? today);
  const [trainerUserId, setTrainerUserId] = useState(existing?.trainerUserId ?? "");
  const [method, setMethod] = useState<TrainingMethod | "">(existing?.method ?? "");
  const [hoursTotal, setHoursTotal] = useState(existing?.hoursTotal ?? 1);
  const [hoursWithHm, setHoursWithHm] = useState(existing?.hoursWithHm ?? 0);
  const [competencyText, setCompetencyText] = useState(existing?.competencyText ?? "");
  const [observerName, setObserverName] = useState(existing?.observerName ?? "");
  const [evidenceRef, setEvidenceRef] = useState(existing?.evidenceRef ?? "");
  const [renewalRule, setRenewalRule] = useState(existing?.renewalRule ?? "");
  const [adopted, setAdopted] = useState<AdoptedSignature | null>(null);
  const [adoptedLoaded, setAdoptedLoaded] = useState(false);
  const [initialsImg, setInitialsImg] = useState<string | null>(null);
  const [sigError, setSigError] = useState("");

  const reloadAdopted = async () => {
    setSigError("");
    try {
      const sig = await api.getMySignature();
      setAdopted(sig);
      if (sig) {
        try {
          setInitialsImg(await api.getSignatureImageUrl(sig.initialsPath));
        } catch {
          setInitialsImg(null);
        }
      }
    } catch (err) {
      setSigError((err as Error).message);
    } finally {
      setAdoptedLoaded(true);
    }
  };

  useEffect(() => {
    void reloadAdopted();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!session) return null;

  // Adopted e-initials — the stamp comes from the adoption, never typed.
  const adoptedInitialsText = suggestInitials(session.fullName);
  const mode = !existing ? "fresh" : reinit ? "reinit" : "edit";
  const isOwnLine = session.userId === staffUserId;
  const nextVersion = (existing?.signoffVersion ?? 0) + 1;

  if (!adoptedLoaded) {
    return (
      <Modal title="Initial training line" onClose={onClose}>
        <p className="muted">Loading your electronic signature…</p>
      </Modal>
    );
  }

  if (!adopted) {
    // Adoption is required before initialing — one flow, then back here.
    return (
      <SignatureAdoption onClose={onClose} onAdopted={() => void reloadAdopted()} />
    );
  }

  const selfTraining = trainerUserId !== "" && trainerUserId === staffUserId;
  const title =
    mode === "fresh"
      ? "Initial training line"
      : mode === "reinit"
        ? "Re-initial training line"
        : "Edit training line";
  return (
    <Modal title={title} onClose={onClose}>
      <p className="muted">{requirement.topicTitle}</p>
      {mode === "edit" && (
        <p className="muted">
          You are editing an existing signoff. Saving voids the previous
          initialing (version {existing?.signoffVersion ?? 1} → {nextVersion}){" "}
          {isOwnLine
            ? "and re-initials the line with your adopted e-initials below."
            : "and the staff member will need to re-initial the line."}{" "}
          The old version's stamp stays in the audit history.
        </p>
      )}
      {mode === "reinit" && (
        <p className="muted">
          This line was changed after it was initialed. Your adopted e-initials
          below will stamp the new version (v{nextVersion}); the previous stamp
          stays in history.
        </p>
      )}
      {sigError && <p className="form-error">{sigError}</p>}
      <div className="adopted-initials-preview" aria-live="polite">
        <span className="muted">Your adopted initials — one tap, no typing:</span>
        {initialsImg ? (
          <img
            src={initialsImg}
            alt={`Adopted initials of ${session.fullName}`}
            className="line-initials-img"
          />
        ) : (
          <strong className="line-initials-fallback">{adoptedInitialsText}</strong>
        )}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit({
            initials: adoptedInitialsText,
            signedOn,
            trainerUserId,
            method: method || undefined,
            hoursTotal,
            hoursWithHm,
            competencyText: competencyText || undefined,
            observerName: observerName || undefined,
            evidenceRef: evidenceRef || undefined,
            renewalRule: renewalRule || undefined,
          });
        }}
      >
        <label>
          Date trained
          <input
            type="date"
            value={signedOn}
            max={today}
            onChange={(e) => setSignedOn(e.target.value)}
            required
          />
        </label>
        <label>
          Trainer (from staff roster — free-text names are not accepted)
          <select
            value={trainerUserId}
            onChange={(e) => setTrainerUserId(e.target.value)}
            required
          >
            <option value="">Select a trainer…</option>
            {roster.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </select>
        </label>
        {selfTraining && (
          <p className="form-error">
            You selected the staffer as their own trainer. This line will be flagged as
            self-training and may be reviewed.
          </p>
        )}
        <label>
          Training method
          <select value={method} onChange={(e) => setMethod(e.target.value as TrainingMethod | "")}>
            <option value="">—</option>
            {METHODS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
        <label>
          Hours of training
          <input
            type="number"
            min={0}
            max={TRAINING_LINE_MAX_HOURS}
            step={0.5}
            value={hoursTotal}
            onChange={(e) => setHoursTotal(Number(e.target.value))}
          />
        </label>
        <p className="muted">
          One training line covers up to {TRAINING_LINE_MAX_HOURS} hours — a full training day.
          Longer training goes on separately dated lines.
        </p>
        <label>
          Hours with the house manager
          <input
            type="number"
            min={0}
            step={0.5}
            value={hoursWithHm}
            onChange={(e) => setHoursWithHm(Number(e.target.value))}
          />
        </label>
        <label>
          Competency demonstrated (optional)
          <textarea value={competencyText} onChange={(e) => setCompetencyText(e.target.value)} />
        </label>
        <label>
          Observer / validator (optional)
          <input value={observerName} onChange={(e) => setObserverName(e.target.value)} />
        </label>
        <label>
          Evidence reference (optional)
          <input value={evidenceRef} onChange={(e) => setEvidenceRef(e.target.value)} />
        </label>
        <label>
          Renewal rule, e.g. “annual” (optional)
          <input value={renewalRule} onChange={(e) => setRenewalRule(e.target.value)} />
        </label>
        <button className="button primary touch" type="submit" disabled={busy}>
          {!isOwnLine
            ? mode === "fresh"
              ? "Save training line"
              : "Save changes"
            : mode === "fresh"
            ? `Initial as ${session.fullName}`
            : mode === "reinit"
              ? `Re-initial as ${session.fullName}`
              : `Save changes & re-initial as ${session.fullName}`}
        </button>
      </form>
    </Modal>
  );
}

function WaiveLineModal({
  requirement,
  busy,
  onClose,
  onSubmit,
}: {
  requirement: TrainingRequirementView;
  busy: boolean;
  onClose: () => void;
  onSubmit: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <Modal title="Mark line N/A" onClose={onClose}>
      <p className="muted">{requirement.topicTitle}</p>
      <p>No blanks are allowed — write the reason this item does not apply.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(reason);
        }}
      >
        <label>
          N/A reason
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} required />
        </label>
        <button className="button" type="submit" disabled={busy}>
          Mark N/A
        </button>
      </form>
    </Modal>
  );
}

function RequestCorrectionModal({
  busy,
  onClose,
  onSubmit,
}: {
  busy: boolean;
  onClose: () => void;
  onSubmit: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <Modal title="Request training correction" onClose={onClose}>
      <p className="muted">
        This unlocks the training sheet so lines can be edited. The sheet must then be
        re-signed by the staffer and re-countersigned by the house manager. The reason
        below is written to the audit trail.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(reason);
        }}
      >
        <label>
          Correction reason (required)
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} required />
        </label>
        <button className="button" type="submit" disabled={busy}>
          Unlock sheet
        </button>
      </form>
    </Modal>
  );
}
