/**
 * T134 — the chart's ISP data entry. Before this, the only way into ISP data
 * configuration ("Set up ISP data & assignments") was the Extraction review
 * page, which the nav gates on documents.review, and the chart's Issue #80
 * section, which gates on the PM / administrator role. A per-person
 * isp.configure grant was recorded (and honoured by the database) but opened
 * no surface at all.
 *
 * This section is gated the same way the QA auditor grant opens its surface:
 * on the signed-in session's effective permissions, where an ACTIVE
 * per-person grant is overlaid onto the role template at sign-in (revoked
 * grants are dropped) — canConfigureIspData(session). A non-holder renders
 * nothing. Every call behind it is re-checked by the database
 * (list_isp_configuration_sources / open_isp_configuration_draft and the P1
 * save / update / publish RPCs: isp.configure read live + the Individual in
 * the caller's scope), so a stale session never widens a write.
 *
 * Per PCSP on the chart:
 *   - no configuration yet → "Set up ISP data & assignments" STARTS one
 *     (fix-lane ruling 2026-12-08: the grant authorizes starting);
 *   - a draft            → "Open draft";
 *   - published          → "View" and "Edit ISP data". T135: Edit opens the
 *     editor on the published version and creates NOTHING; the draft
 *     revision begins at the first save. While a revision is open the badge
 *     stays "Published" with a secondary "Draft revision in progress"
 *     indicator, and "Open draft revision" continues it.
 * The chosen configuration opens in the same IspConfigurationWorkspace the
 * review page uses; a draft can be discarded there (T135).
 *
 * T146: the configuration and the chart's Issue #80 "ISP / PCSP tasks" card
 * show the same isp_programs row. Every save, publish and discard here calls
 * onConfigurationChanged so the chart reloads that card. Before this, a discarded
 * draft stayed on the card with its Approve button until the page was reloaded.
 */
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock3 } from "lucide-react";
import { Badge } from "../../components";
import type { ComplyraApi } from "../../data/localApi";
import type { IspConfigurationSource } from "../../data/ispConfiguration";
import { canConfigureIspData, type PermissionMap } from "../../data/permissions";
import IspConfigurationWorkspace from "../documents/IspConfigurationWorkspace";

type GateSession = {
  roleKey: string;
  role?: string;
  permissions?: Partial<PermissionMap>;
};

const STATE_BADGE: Record<IspConfigurationSource["state"], string> = {
  none: "Not set up",
  draft: "Draft",
  published: "Published",
};

/** A permission refusal means the grant is gone: show nothing, not an error. */
function isPermissionRefusal(message: string) {
  return /permission/i.test(message);
}

export default function IspDataEntry({
  api,
  session,
  individualId,
  onConfigurationChanged,
}: {
  api: Pick<ComplyraApi, "listIspConfigurationSources" | "openIspConfigurationDraft">;
  session: GateSession | null;
  individualId: string;
  /** T146: the chart reloads its program surfaces (approval queue). */
  onConfigurationChanged?: () => void;
}) {
  const allowed = Boolean(session && canConfigureIspData(session));
  const [sources, setSources] = useState<IspConfigurationSource[] | null>(null);
  const [refused, setRefused] = useState(false);
  const [openUploadId, setOpenUploadId] = useState<string | null>(null);
  // T135: "edit" opens a published version for editing without creating a revision.
  const [openMode, setOpenMode] = useState<"view" | "edit">("view");
  const [notice, setNotice] = useState("");
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const rows = await api.listIspConfigurationSources(individualId);
      setSources(rows);
      setRefused(false);
    } catch (err) {
      const message = (err as Error).message ?? "";
      if (isPermissionRefusal(message)) {
        setRefused(true);
        return;
      }
      setError(message || "Could not load the ISP data configurations.");
      setSources([]);
    }
  }, [api, individualId]);

  useEffect(() => {
    if (!allowed) return;
    void load();
  }, [allowed, load]);

  if (!allowed || refused) return null;

  function open(uploadId: string, mode: "view" | "edit") {
    setNotice("");
    setOpenMode(mode);
    setOpenUploadId(uploadId);
  }

  async function openDraft(uploadId: string) {
    setBusy(uploadId);
    setError("");
    setNotice("");
    try {
      await api.openIspConfigurationDraft(uploadId);
      setOpenMode("view");
      setOpenUploadId(uploadId);
      setVersion((v) => v + 1);
      await load();
      onConfigurationChanged?.();
    } catch (err) {
      setError((err as Error).message || "Could not open the ISP data draft.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="chart-widget" id="chart-isp-data" aria-labelledby="isp-data-heading">
      <h2 id="isp-data-heading">ISP data</h2>
      <p className="stack-help">
        Set up the ISP data staff write notes against, built from this Individual&rsquo;s PCSP.
        Staff see nothing until it is published.
      </p>
      {error && (
        <div className="doc-error" role="alert">
          <AlertTriangle size={16} aria-hidden />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <p className="isp-config-notice" role="status">
          <CheckCircle2 size={16} aria-hidden /> {notice}
        </p>
      )}
      {sources === null && !error && <p className="muted">Loading ISP data…</p>}
      {sources !== null && sources.length === 0 && !error && (
        <p className="muted">
          No PCSP is ready on this chart yet. ISP data is built from a PCSP once it has been uploaded and read.
        </p>
      )}
      {sources?.map((source) => (
        <div key={source.uploadId}>
          <p>
            <strong>{source.programName ?? source.fileName}</strong>{" "}
            <Badge status={STATE_BADGE[source.state]} />
            {source.revisionInProgress && (
              <>
                {" "}
                <span className="isp-config-state" data-state="draft">
                  <Clock3 size={14} aria-hidden /> Draft revision in progress
                </span>
              </>
            )}
            <br />
            <small className="muted">From {source.fileName}</small>
          </p>
          <div className="doc-item-actions">
            {source.state === "none" && (
              <button
                type="button"
                className="button primary"
                disabled={busy !== null}
                onClick={() => void openDraft(source.uploadId)}
              >
                {busy === source.uploadId ? "Starting…" : "Set up ISP data & assignments"}
              </button>
            )}
            {source.state === "draft" && (
              <button
                type="button"
                className="button primary"
                disabled={busy !== null}
                onClick={() => open(source.uploadId, "view")}
              >
                Open draft
              </button>
            )}
            {source.state === "published" && source.revisionInProgress && (
              <button
                type="button"
                className="button primary"
                disabled={busy !== null}
                onClick={() => open(source.uploadId, "view")}
              >
                Open draft revision
              </button>
            )}
            {source.state === "published" && !source.revisionInProgress && (
              <>
                <button
                  type="button"
                  className="button"
                  disabled={busy !== null}
                  onClick={() => open(source.uploadId, "view")}
                >
                  View
                </button>
                <button
                  type="button"
                  className="button primary"
                  disabled={busy !== null}
                  onClick={() => open(source.uploadId, "edit")}
                >
                  Edit ISP data
                </button>
              </>
            )}
            {openUploadId === source.uploadId && (
              <button type="button" className="button" onClick={() => setOpenUploadId(null)}>
                Close
              </button>
            )}
          </div>
          {openUploadId === source.uploadId && (
            <IspConfigurationWorkspace
              key={`${source.uploadId}-${openMode}`}
              uploadId={source.uploadId}
              version={version}
              title="Set up ISP data & assignments"
              startRevision={openMode === "edit"}
              onChanged={() => {
                // T146: save / publish / discard all land here (the workspace
                // calls onChanged before onDiscarded), so a discarded draft
                // leaves this list AND the chart's program card together.
                void load();
                onConfigurationChanged?.();
              }}
              onDiscarded={(message) => {
                setOpenUploadId(null);
                setNotice(message);
              }}
            />
          )}
        </div>
      ))}
    </section>
  );
}
