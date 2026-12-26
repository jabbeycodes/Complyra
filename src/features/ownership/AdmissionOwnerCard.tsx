/**
 * T777: the named ISP admission owner on an Individual's chart, and the open
 * event reports (GER) that person's follow-up is waiting on. A role is not an
 * owner: with nobody named the card says so and asks a manager to choose.
 */
import { useCallback, useEffect, useState } from "react";
import { ArrowRight, CircleAlert } from "lucide-react";
import { formatDate } from "../../components";
import { useData } from "../../data/DataProvider";
import { canViewGerReports, gerNeedsFollowUp, type GerReport } from "../../data/ger";
import {
  ADMISSION_OWNER_SECTION,
  gerOwnerText,
  ownerOptionLabel,
  toldText,
  type AdmissionOwnerView,
} from "../../data/ownership";
import { roleLabel } from "../../data/status";
import { routeHash } from "../../navigation/routes";
import "./ownership.css";

export interface AdmissionOwnerState {
  view: AdmissionOwnerView | null;
  failed: boolean;
  reload: () => void;
  save: (ownerUserId: string) => Promise<void>;
}

/** One read shared by the owner card and the readiness list. */
export function useAdmissionOwner(individualId: string, enabled: boolean): AdmissionOwnerState {
  const { api, workspace } = useData();
  const [state, setState] = useState<{ id: string; view: AdmissionOwnerView | null; failed: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    api.getAdmissionOwner(individualId).then(
      (view) => { if (live) setState({ id: individualId, view, failed: false }); },
      () => { if (live) setState({ id: individualId, view: null, failed: true }); },
    );
    return () => { live = false; };
  }, [api, individualId, enabled, workspace, attempt]);
  const save = useCallback(
    async (ownerUserId: string) => {
      const view = await api.setAdmissionOwner(individualId, ownerUserId);
      setState({ id: individualId, view, failed: false });
    },
    [api, individualId],
  );
  // Another person's owner is never shown while this one loads.
  const current = state?.id === individualId ? state : null;
  return {
    view: current?.view ?? null,
    failed: current?.failed ?? false,
    reload: useCallback(() => setAttempt((n) => n + 1), []),
    save,
  };
}

/** The readiness list's owner for care plan items; undefined keeps the role. */
export function carePlanOwnerText(view: AdmissionOwnerView | null): string | undefined {
  if (!view) return undefined;
  return view.owner?.canAct ? `${view.owner.name}, ${roleLabel(view.owner.roleKey ?? "")}` : "No one named yet";
}

export default function AdmissionOwnerCard({
  individualId,
  siteId,
  state,
}: {
  individualId: string;
  siteId: string;
  state: AdmissionOwnerState;
}) {
  const { api, session, workspace } = useData();
  const { view, failed, reload, save } = state;
  const [editing, setEditing] = useState(false);
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [reports, setReports] = useState<GerReport[] | null>(null);
  const [reportsFailed, setReportsFailed] = useState(false);
  const readsReports = canViewGerReports(session);

  useEffect(() => {
    setEditing(false);
    setChoice("");
    setError("");
    setSaved("");
  }, [individualId]);

  useEffect(() => {
    setReports(null);
    setReportsFailed(false);
    if (!readsReports) return;
    let live = true;
    api.listGerReports({ siteId, individualId }).then(
      (rows) => { if (live) setReports(rows.filter((row) => gerNeedsFollowUp(row))); },
      () => { if (live) setReportsFailed(true); },
    );
    return () => { live = false; };
  }, [api, siteId, individualId, readsReports, workspace]);

  const owner = view?.owner ?? null;
  const named = owner?.canAct === true;
  const picking = view?.canAssign === true && (!named || editing);
  const picked = choice || (named ? owner.userId ?? "" : view?.suggestedUserId ?? "");

  async function submit() {
    setBusy(true);
    setError("");
    setSaved("");
    try {
      await save(picked);
      setEditing(false);
      setChoice("");
      setSaved("Saved.");
    } catch (err) {
      setError((err as Error).message || "Not saved. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="chart-widget admission-owner" id={ADMISSION_OWNER_SECTION} aria-labelledby="admission-owner-heading">
      <h2 id="admission-owner-heading">ISP admission owner</h2>
      {failed ? (
        <div role="alert">
          <p>The ISP admission owner could not be loaded.</p>
          <button type="button" className="button" onClick={reload}>Try again</button>
        </div>
      ) : !view ? (
        <p role="status">Loading the owner…</p>
      ) : (
        <>
          {named ? (
            <>
              <p className="owner-name"><strong>{owner.name}</strong>{`, ${roleLabel(owner.roleKey ?? "")}`}</p>
              <p>
                {`Responsible for getting the care plan (PCSP) and ISP in place. ${
                  owner.source === "default"
                    ? "Set at admission as the only program manager for this home."
                    : owner.assignedByName && owner.assignedByUserId !== owner.userId ? `Chosen by ${owner.assignedByName}.` : ""
                } ${toldText(owner, session?.agencyIdentity?.timezone)}`}
              </p>
            </>
          ) : (
            <>
              <p className="owner-needed"><CircleAlert size={18} aria-hidden /> Needs an owner</p>
              <p>
                {owner
                  ? `${owner.name || "The last owner"} can no longer do this. `
                  : "No one is named to get the care plan (PCSP) and ISP in place. "}
                {view.canAssign ? "Choose who is responsible." : "A program manager or administrator can choose one."}
              </p>
            </>
          )}
          {error && <p className="form-error" role="alert">{error}</p>}
          {saved && !error && <p className="signed-flag" role="status">{saved}</p>}
          {picking && (
            <form className="owner-form" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
              <label>
                Who is responsible?
                <select value={picked} required onChange={(event) => setChoice(event.target.value)}>
                  <option value="">Choose a person</option>
                  {view.candidates.map((c) => (
                    <option key={c.userId} value={c.userId}>{ownerOptionLabel(c)}</option>
                  ))}
                </select>
              </label>
              <div className="form-actions">
                <button type="submit" className="button primary" disabled={busy || !picked || (named && picked === owner.userId)}>
                  Save owner
                </button>
                {named && (
                  <button type="button" className="button" onClick={() => { setEditing(false); setChoice(""); }}>Cancel</button>
                )}
              </div>
            </form>
          )}
          {view.canAssign && named && !editing && (
            <div className="form-actions">
              <button type="button" className="button" onClick={() => { setEditing(true); setSaved(""); }}>Change owner</button>
            </div>
          )}
        </>
      )}
      {readsReports && (
        <>
          <h3>{`Open event reports (GER)${reports ? `: ${reports.length}` : ""}`}</h3>
          {reportsFailed ? (
            <p role="alert">Event reports could not be loaded. This does not mean there are none.</p>
          ) : !reports ? (
            <p role="status">Loading event reports…</p>
          ) : reports.length === 0 ? (
            <p>None waiting for follow-up.</p>
          ) : (
            <ul className="owner-reports">
              {reports.map((report) => {
                const has = gerOwnerText(report, workspace);
                return (
                  <li key={report.id}>
                    <a href={routeHash({ page: "Event report", reportId: report.id })}>
                      <span>
                        <strong>{`${report.eventType}, ${formatDate(report.eventDate)}`}</strong>
                        <span className={has.assigned ? undefined : "owner-missing"}>
                          {!has.assigned && <CircleAlert size={16} aria-hidden />} {has.text}
                        </span>
                      </span>
                      <ArrowRight size={18} aria-hidden />
                    </a>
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
