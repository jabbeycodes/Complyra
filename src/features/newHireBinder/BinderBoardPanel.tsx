/**
 * HR Binder Board + template editor host (New Hire Binder build 2,
 * 2026-10-30).
 *
 * The board is the HR chase view over every staff member's binder: who
 * is incomplete, what exactly they are missing, and whose uploaded
 * documents are waiting on HR's own verification. Every number comes
 * from build 1's derivation (deriveBinder + binderGaps) — the board
 * never recomputes a status its own way, so a row here can never
 * disagree with the binder itself.
 *
 * Permissions mirror the Binder tab: HR/admin see the whole agency,
 * team viewers (hub.view_team) see the staff list the hub already
 * scopes for them, auditors read (no Chase list: the board is read-only
 * for them). The template editor is configuration: administrator and
 * program manager only, the same gate the template table's RLS write
 * policy and both HR stores use. HR keeps every board operation.
 *
 * Totals grammar (pass 16 fix): the card grid renders the staff list
 * the hub passed in (house-scoped for house-scoped viewers), but the
 * headline totals pool over every issued binder for active staff in the agency
 * (store.listBinders), so the board's denominator is one population
 * computed identically for every viewer — never a function of which
 * houses the current viewer happens to see.
 *
 * Visual restyle (2026-10-30): the board leads with the platform's
 * compliance-donut grammar — an agency donut, pressure-point stat
 * tiles, section completion bars, and a gap breakdown — over the same
 * derived rows, and the staff table became a card grid. Presentation
 * only: binderBoardStats aggregates the rows' DerivedBinder objects;
 * filters, sorting, chase lists, and the Open binder jump behave
 * exactly as before.
 */
import { useEffect, useMemo, useState } from "react";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { ChevronDown, ChevronRight, FolderOpen, Settings2 } from "lucide-react";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import { useData } from "../../data/DataProvider";
import { todayIso } from "../../data/chart";
import type { ComplianceEvidence } from "../../data/hr";
import type { HrStore } from "../../data/hrStore";
import {
  canEditBinderTemplates,
  canViewBinderTemplates,
  ROLE_TEMPLATE_BY_KEY,
} from "../../data/permissions";
import { documentHasReadableContent } from "../../data/starterDocuments";
import type { SessionUser } from "../../data/types";
import {
  BINDER_STATUS_LABELS,
  binderGaps,
  deriveBinder,
  mostUrgentBinderGap,
  type BinderEvidence,
  type DerivedBinder,
  type DerivedBinderItem,
} from "../../data/newHireBinder";
import type { HubSite, HubStaffEntry } from "../employeeHub/EmployeeHubPage";
import { BinderTemplateEditor } from "./BinderTemplateEditor";
import { BinderTemplateViewer } from "./BinderTemplateViewer";
import BinderDonut from "./BinderDonut";
import OffboardingPanel, { canManageEmployment } from "./OffboardingPanel";
import {
  binderDonutSegments,
  binderGapBreakdown,
  binderSectionCompletion,
  binderStatusCounts,
  summarizeBinderBoard,
} from "./binderBoardStats";

const STATUS_BADGE: Record<string, string> = {
  verified: "badge on-track",
  on_file: "badge on-track",
  due_soon: "badge due-soon",
  in_progress: "badge due-soon",
  missing: "badge overdue",
  returned: "badge overdue",
  expired: "badge expired",
  informational: "badge",
};

function errMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

interface BoardRow {
  entry: HubStaffEntry;
  derived: DerivedBinder;
  gaps: DerivedBinderItem[];
  urgent: DerivedBinderItem | null;
}

type BoardFilter = "all" | "incomplete" | "awaiting";

export function BinderBoardTab({
  session,
  store,
  staffList: directory,
  sites,
  initialView,
  onOpenBinder,
}: {
  session: SessionUser;
  store: HrStore;
  staffList: HubStaffEntry[];
  sites: HubSite[];
  /** Deep-link initial view (Settings discovery's Binder templates
   * link passes "templates" so it lands on the template editor).
   * Ordinary navigation passes nothing and lands on the board, as
   * before. The templates view still renders only for
   * canViewBinderTemplates sessions, and the editor inside it only
   * for canEditBinderTemplates — an initial view never widens either
   * gate; for anyone else this falls back to the board below. */
  initialView?: "board" | "templates";
  onOpenBinder: (staffId: string) => void;
}) {
  const { api, refresh, usingHostedBackend, workspace } = useData();
  const canOffboard = usingHostedBackend && canManageEmployment(session);
  const staffList = useMemo(() => directory.filter((entry) => entry.active !== false), [directory]);
  const inactiveStaff = useMemo(() => directory.filter((entry) => entry.active === false), [directory]);
  const isAuditor = session.roleKey === "auditor";
  const canEditTemplates = canEditBinderTemplates(session.roleKey);
  const canViewTemplates = canViewBinderTemplates(session.roleKey);

  const [offboardingId, setOffboardingId] = useState("");
  const [view, setView] = useState<"board" | "templates" | "offboarding">(initialView ?? "board");
  const [rows, setRows] = useState<BoardRow[] | null>(null);
  // Derived binders for agency staff NOT in the card rows (the totals
  // population — see the load effect). Cards never render for these;
  // they exist so the headline totals describe the agency.
  const [populationExtras, setPopulationExtras] = useState<
    { derived: DerivedBinder; gaps: DerivedBinderItem[] }[]
  >([]);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<BoardFilter>("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [docs, acks] = await Promise.all([
          store.listDocuments().catch(() => []),
          store.listDocumentAcks().catch(() => []),
        ]);
        const titleById = new Map(docs.map((d) => [d.id, d.title]));
        const deriveFor = async (
          staffId: string,
          binderRow: Parameters<typeof deriveBinder>[0],
        ): Promise<DerivedBinder> => {
          const [wallet, contactRow, evidence, profile] = await Promise.all([
            store.listBinderDocuments(staffId),
            store.getEmergencyContact(staffId),
            store.getComplianceEvidence(staffId).catch(
              (): ComplianceEvidence => ({
                certs: [],
                trainings: [],
                delegations: [],
                docAcks: [],
              }),
            ),
            api.getStaffTrainingProfile(staffId).catch(() => null),
          ]);
          const bundle: BinderEvidence = {
            certificates: evidence.certs.map((c) => ({
              certName: c.name,
              expiresOn: c.expiresOn,
            })),
            trainingProfile: profile,
            documentAcks: acks
              .filter((a) => a.staffId === staffId)
              .map((a) => ({
                docKey: titleById.get(a.docId) ?? a.docId,
                ackedAt: a.ackedAt,
              })),
            libraryDocuments: docs.map((d) => ({
              title: d.title,
              hasContent: documentHasReadableContent(d),
              active: d.active,
            })),
            walletDocuments: wallet,
            emergencyContact: contactRow,
          };
          return deriveBinder(binderRow, bundle, todayIso());
        };
        const loaded = await Promise.all(
          staffList.map(async (entry) => {
            const binderRow = await store.getBinder(
              entry.userId,
              entry.roleKey,
            );
            const derived = await deriveFor(entry.userId, binderRow);
            return {
              entry,
              derived,
              gaps: binderGaps(derived),
              urgent: mostUrgentBinderGap(derived),
            } satisfies BoardRow;
          }),
        );
        // Totals population: EVERY issued binder in the agency, not just
        // the binders of the staff list this viewer was handed. That list
        // is scoped to the viewer's houses, so pooling the totals over it
        // made the board's denominator a function of who was looking —
        // the whole agency for an agency-wide viewer, one house's slice
        // for a house manager (simulation pass 16, batch 212). The card
        // rows below stay scoped exactly as before; only the totals
        // grammar is population-wide. (Test doubles that predate
        // listBinders simply contribute no extras.)
        const excludedIds = new Set(directory.map((e) => e.userId));
        for (const member of workspace?.staff ?? []) {
          if (member.active === false) excludedIds.add(member.id);
        }
        const issued =
          typeof store.listBinders === "function"
            ? await store.listBinders()
            : [];
        const extras = await Promise.all(
          issued
            .filter((binderRow) => !excludedIds.has(binderRow.staffId))
            .map(async (binderRow) => {
              const derived = await deriveFor(binderRow.staffId, binderRow);
              return { derived, gaps: binderGaps(derived) };
            }),
        );
        if (cancelled) return;
        loaded.sort(
          (a, b) =>
            a.derived.percentComplete - b.derived.percentComplete ||
            b.gaps.length - a.gaps.length ||
            a.entry.fullName.localeCompare(b.entry.fullName),
        );
        setPopulationExtras(extras);
        setRows(loaded);
      } catch (err) {
        if (cancelled) return;
        setError(errMessage(err, "Could not load the binder board."));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [store, api, staffList, directory, workspace?.staff]);

  const visible = useMemo(() => {
    if (!rows) return [];
    if (filter === "incomplete") return rows.filter((r) => r.gaps.length > 0);
    if (filter === "awaiting")
      return rows.filter((r) => r.derived.awaitingVerification > 0);
    return rows;
  }, [rows, filter]);

  // The board's totals population: card rows + every other issued binder
  // in the agency. One population, computed identically for every viewer.
  const population = useMemo(() => {
    if (!rows) return null;
    return [
      ...rows.map((r) => ({ derived: r.derived, gaps: r.gaps })),
      ...populationExtras,
    ];
  }, [rows, populationExtras]);

  const totals = useMemo(() => {
    if (!population) return { incomplete: 0, awaiting: 0 };
    return {
      incomplete: population.filter((r) => r.gaps.length > 0).length,
      awaiting: population.reduce(
        (n, r) => n + r.derived.awaitingVerification,
        0,
      ),
    };
  }, [population]);

  // Dashboard aggregates over EVERY in-scope binder (the filters below
  // narrow only the card grid, exactly as the summary line always did).
  const summary = useMemo(
    () =>
      population
        ? summarizeBinderBoard(population.map((r) => r.derived))
        : null,
    [population],
  );
  const sectionRows = useMemo(
    () =>
      population
        ? binderSectionCompletion(population.map((r) => r.derived))
        : [],
    [population],
  );
  const gapData = useMemo(
    () =>
      population
        ? binderGapBreakdown(population.map((r) => r.derived))
        : { slices: [], totalGaps: 0 },
    [population],
  );

  // A person's home is their MEMBERSHIP home site (the platform's rule:
  // membership home counts, exactly like an assignment). The label comes
  // from the person's own staff record first — never from the viewer's
  // site list alone: a colleague whose home house the viewer cannot open
  // still HAS that home, so the old fallback ("No home assigned" whenever
  // the site was missing from the viewer's list) branded every
  // out-of-house colleague unassigned (pass 16, batches 212–213).
  const homeLabel = (entry: HubStaffEntry) => {
    if (!entry.siteId) return "No home assigned";
    return (
      entry.siteName ??
      sites.find((s) => s.id === entry.siteId)?.name ??
      "Another home"
    );
  };
  const roleName = (roleKey: string) =>
    ROLE_TEMPLATE_BY_KEY[roleKey as keyof typeof ROLE_TEMPLATE_BY_KEY]?.name ??
    roleKey;

  return (
    <section className="hub-card" aria-label="Binder board">
      <div className="hub-row">
        <div>
          <h2>Binder Board</h2>
          <p className="hub-sub">
            Every staff member's new hire binder at a glance — who is
            incomplete, exactly what they are missing, and which uploads
            are waiting on HR verification.
            {isAuditor ? " Read-only — auditor view." : ""}
          </p>
        </div>
        {(canViewTemplates || canOffboard) && (
          <div className="binder-board-views" role="group" aria-label="Board views">
            <button
              className={`hub-btn${view === "board" ? " primary" : ""}`}
              onClick={() => setView("board")}
            >
              Board
            </button>
            {canViewTemplates && <button
              className={`hub-btn${view === "templates" ? " primary" : ""}`}
              onClick={() => setView("templates")}
            >
              <Settings2 size={15} /> Templates
            </button>}
            {canOffboard && <button type="button" className={`hub-btn${view === "offboarding" ? " primary" : ""}`}
              onClick={() => setView("offboarding")}>Offboarding</button>}
          </div>
        )}
      </div>

      {view === "offboarding" && canOffboard ? (
        <section aria-label="Offboarding checklists">
          {inactiveStaff.length === 0 ? <p>No inactive staff.</p> : <label>
            Inactive staff
            <select value={offboardingId} onChange={(event) => setOffboardingId(event.target.value)}>
              <option value="">Choose a staff member</option>
              {inactiveStaff.map((entry) => <option key={entry.userId} value={entry.userId}>{entry.fullName}</option>)}
            </select>
          </label>}
          {inactiveStaff.some((entry) => entry.userId === offboardingId) && <OffboardingPanel
            key={offboardingId} session={session} employeeId={offboardingId}
            canChangeAccess={false} onChanged={refresh} />}
        </section>
      ) : view === "templates" && canViewTemplates ? (
        canEditTemplates ? (
          <BinderTemplateEditor store={store} />
        ) : (
          <BinderTemplateViewer store={store} />
        )
      ) : (
        <>
          {error && (
            <div className="hub-error" role="alert">
              {error}
            </div>
          )}
          {!rows && !error && <p>Loading binders…</p>}
          {rows && (
            <>
              <p className="binder-board-summary">
                {population?.length ?? rows.length} staff · {totals.incomplete} incomplete ·{" "}
                {totals.awaiting} document{totals.awaiting === 1 ? "" : "s"}{" "}
                awaiting verification
              </p>
              {summary && rows.length > 0 && (
                <>
                  <div className="binder-dash">
                    <BinderDonut
                      segments={binderDonutSegments(summary.counts)}
                      total={summary.counts.total}
                      percent={summary.percent}
                      label="Agency binder completion"
                    />
                    <div className="binder-dash-side">
                      <p className="binder-dash-caption">
                        <strong>{summary.percent}%</strong> —{" "}
                        {summary.counts.satisfied} of {summary.counts.total}{" "}
                        required items satisfied · {summary.fullyComplete} of{" "}
                        {summary.staffCount} staff fully complete
                      </p>
                      <div className="binder-stat-grid">
                        <div className="binder-stat">
                          <strong>{summary.awaitingVerification}</strong>
                          <span>Documents awaiting verification</span>
                        </div>
                        <div className="binder-stat">
                          <strong>{summary.expiredItems}</strong>
                          <span>Expired items</span>
                        </div>
                        <div className="binder-stat">
                          <strong>{summary.missingItems}</strong>
                          <span>Missing items</span>
                        </div>
                        <div className="binder-stat">
                          <strong>
                            {summary.fullyComplete} of {summary.staffCount}
                          </strong>
                          <span>Staff fully complete</span>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="binder-charts">
                    <div className="binder-chart-block">
                      <h3>Completion by section</h3>
                      <ul className="binder-bars">
                        {sectionRows.map((row) => (
                          <li className="binder-bar-row" key={row.key}>
                            <span className="binder-bar-label">{row.title}</span>
                            {row.total > 0 ? (
                              <>
                                <div className="progress-track" aria-hidden="true">
                                  <span style={{ width: `${row.percent}%` }} />
                                </div>
                                <span className="binder-bar-count">
                                  {row.satisfied} of {row.total} · {row.percent}%
                                </span>
                              </>
                            ) : (
                              <>
                                <span aria-hidden="true" />
                                <span className="binder-bar-count">
                                  No required items
                                </span>
                              </>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="binder-chart-block">
                      <h3>Where the gaps are</h3>
                      {gapData.totalGaps === 0 ? (
                        <p className="binder-chart-note">
                          No gaps — every binder is complete.
                        </p>
                      ) : (
                        <ul className="binder-bars">
                          {gapData.slices.map((slice) => (
                            <li className="binder-bar-row" key={slice.key}>
                              <span className="binder-bar-label">
                                {slice.label}
                              </span>
                              <div className="progress-track" aria-hidden="true">
                                <span
                                  className="progress-fill clay"
                                  style={{ width: `${slice.percent}%` }}
                                />
                              </div>
                              <span className="binder-bar-count">
                                {slice.count} · {slice.percent}% of gaps
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                </>
              )}
              <ToggleGroup
                className="hub-chip-row binder-board-filters"
                aria-label="Board filters"
                deselectable={false}
                value={[filter]}
                onValueChange={(next) => {
                  const v = next[0];
                  if (v) setFilter(v as BoardFilter);
                }}
              >
                <Toggle
                  value="all"
                  className={({ pressed }) =>
                    pressed ? "hub-chip selected" : "hub-chip"
                  }
                >
                  All staff
                </Toggle>
                <Toggle
                  value="incomplete"
                  className={({ pressed }) =>
                    pressed ? "hub-chip selected" : "hub-chip"
                  }
                >
                  Incomplete only
                </Toggle>
                <Toggle
                  value="awaiting"
                  className={({ pressed }) =>
                    pressed ? "hub-chip selected" : "hub-chip"
                  }
                >
                  Awaiting verification
                </Toggle>
              </ToggleGroup>

              <div className="binder-cards">
                {visible.map((row) => {
                  const expanded = expandedId === row.entry.userId;
                  return (
                    <BoardCard
                      key={row.entry.userId}
                      row={row}
                      expanded={expanded}
                      readOnly={isAuditor}
                      roleLabel={roleName(row.entry.roleKey)}
                      homeLabel={homeLabel(row.entry)}
                      onToggle={() =>
                        setExpandedId(expanded ? null : row.entry.userId)
                      }
                      onOpenBinder={() => onOpenBinder(row.entry.userId)}
                    />
                  );
                })}
              </div>
              {visible.length === 0 && (
                <p className="binder-board-empty">
                  {filter === "all"
                    ? "No staff to show."
                    : filter === "incomplete"
                      ? "Every binder is complete — nothing to chase."
                      : "No documents are awaiting verification."}
                </p>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

function BoardCard({
  row,
  expanded,
  readOnly,
  roleLabel,
  homeLabel,
  onToggle,
  onOpenBinder,
}: {
  row: BoardRow;
  expanded: boolean;
  /** Auditors read the board; the Chase list is an HR working action. */
  readOnly: boolean;
  roleLabel: string;
  homeLabel: string;
  onToggle: () => void;
  onOpenBinder: () => void;
}) {
  const { entry, derived, gaps, urgent } = row;
  const counts = binderStatusCounts(derived);
  return (
    <article className="binder-person-card">
      <div className="binder-person-head">
        <span className="binder-board-name">{entry.fullName}</span>
        <span className="binder-board-meta">
          {roleLabel} · {homeLabel}
        </span>
      </div>
      <div className="binder-person-main">
        <BinderDonut
          segments={binderDonutSegments(counts)}
          total={counts.total}
          percent={derived.percentComplete}
          variant="mini"
          label={`${entry.fullName}'s binder`}
        />
        <div className="binder-person-facts">
          <p className="binder-person-score">
            <strong>{derived.percentComplete}%</strong> complete
            <span className="binder-board-meta">
              {derived.satisfiedItems} of {derived.totalItems} required items
            </span>
          </p>
          <p className="binder-person-line">
            {gaps.length === 0 ? (
              <span className="badge on-track">None missing</span>
            ) : (
              <span className="badge overdue">{gaps.length} missing</span>
            )}
          </p>
          <p className="binder-person-line">
            {derived.awaitingVerification === 0
              ? "No documents awaiting verification"
              : `${derived.awaitingVerification} document${derived.awaitingVerification === 1 ? "" : "s"} awaiting verification`}
          </p>
        </div>
      </div>
      <div className="binder-person-urgent">
        {urgent ? (
          <>
            <span className="binder-board-urgent">{urgent.item.label}</span>
            <span className="binder-board-meta">{urgent.note}</span>
          </>
        ) : (
          "Nothing outstanding"
        )}
      </div>
      <Collapsible
        className="binder-person-collapsible"
        open={expanded}
        onOpenChange={(next) => {
          if (next !== expanded) onToggle();
        }}
      >
      <div className="binder-person-actions">
        {!readOnly && (
          <CollapsibleTrigger
            className="hub-btn"
            disabled={gaps.length === 0}
          >
            {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            Chase list
          </CollapsibleTrigger>
        )}
        <button className="hub-btn primary" onClick={onOpenBinder}>
          <FolderOpen size={15} /> Open binder
        </button>
      </div>
      {!readOnly && (
        <CollapsiblePanel className="binder-board-chase">
          <div className="binder-board-chase-head">
            <strong>
              {gaps.length} item{gaps.length === 1 ? "" : "s"} to chase
            </strong>
          </div>
          <ul className="hub-list">
            {gaps.map((gap) => (
              <li className="hub-list-item" key={gap.item.key}>
                <div className="hub-item-main">
                  <span className="hub-item-title">{gap.item.label}</span>
                  <span className="hub-item-sub">{gap.note}</span>
                </div>
                <span className={STATUS_BADGE[gap.status]}>
                  {BINDER_STATUS_LABELS[gap.status]}
                </span>
              </li>
            ))}
          </ul>
        </CollapsiblePanel>
      )}
      </Collapsible>
    </article>
  );
}
