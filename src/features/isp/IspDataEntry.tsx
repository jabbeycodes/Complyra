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
 *   - published          → "View" and "Edit ISP data" (opens a draft
 *     revision; staff keep the published version until it is republished).
 * The chosen configuration opens in the same IspConfigurationWorkspace the
 * review page uses.
 */
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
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
}: {
  api: Pick<ComplyraApi, "listIspConfigurationSources" | "openIspConfigurationDraft">;
  session: GateSession | null;
  individualId: string;
}) {
  const allowed = Boolean(session && canConfigureIspData(session));
  const [sources, setSources] = useState<IspConfigurationSource[] | null>(null);
  const [refused, setRefused] = useState(false);
  const [openUploadId, setOpenUploadId] = useState<string | null>(null);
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

  async function openDraft(uploadId: string) {
    setBusy(uploadId);
    setError("");
    try {
      await api.openIspConfigurationDraft(uploadId);
      setOpenUploadId(uploadId);
      setVersion((v) => v + 1);
      await load();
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
                onClick={() => setOpenUploadId(source.uploadId)}
              >
                Open draft
              </button>
            )}
            {source.state === "published" && (
              <>
                <button
                  type="button"
                  className="button"
                  disabled={busy !== null}
                  onClick={() => setOpenUploadId(source.uploadId)}
                >
                  View
                </button>
                <button
                  type="button"
                  className="button primary"
                  disabled={busy !== null}
                  onClick={() => void openDraft(source.uploadId)}
                >
                  {busy === source.uploadId ? "Opening…" : "Edit ISP data"}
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
              uploadId={source.uploadId}
              version={version}
              title="Set up ISP data & assignments"
              onChanged={() => void load()}
            />
          )}
        </div>
      ))}
    </section>
  );
}
