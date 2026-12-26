import { useCallback, useEffect, useRef, useState } from "react";
import type { ComplyraApi } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import type { GerReport } from "../../data/ger";
import { fieldLogAccess } from "./fieldLogs";
import MobileGerLog from "./MobileGerLog";
import type { WorkspaceIndividual } from "./types";

/**
 * T789: Event Reports from the More menu. The same screen Quick log's
 * Incident report opens (MobileGerLog), with its own load. Mount it with a
 * key per home, so one home's reports never show under another's name.
 */
export default function MobileEventReports({
  api,
  session,
  siteId,
  siteName,
  people,
}: {
  api: ComplyraApi;
  session: SessionUser;
  siteId: string;
  siteName: string;
  people: WorkspaceIndividual[];
}) {
  const [reports, setReports] = useState<GerReport[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const access = fieldLogAccess(session.roleKey, session.permissions);

  // Only the newest read may answer (a filed report starts another one).
  const latest = useRef(0);
  const load = useCallback(async () => {
    const turn = ++latest.current;
    setState("loading");
    try {
      const rows = await api.listGerReports({ siteId });
      if (turn !== latest.current) return;
      setReports(rows);
      setState("ready");
    } catch {
      if (turn === latest.current) setState("failed");
    }
  }, [api, siteId]);
  useEffect(() => {
    void load();
    return () => {
      latest.current += 1;
    };
  }, [load]);

  return (
    <MobileGerLog
      api={api}
      session={session}
      siteId={siteId}
      siteName={siteName}
      people={people}
      reports={reports}
      canCreate={access.gerCreate}
      canView={access.gerView}
      onLogged={() => void load()}
      listNotice={
        state === "failed" ? (
          <div className="msh-notif-error" role="alert">
            <p>Couldn&rsquo;t load this home&rsquo;s event reports.</p>
            <button type="button" className="msh-chip-button" onClick={() => void load()}>
              Try again
            </button>
          </div>
        ) : state === "loading" ? (
          <p className="msh-empty" role="status">Loading event reports…</p>
        ) : undefined
      }
    />
  );
}
