/**
 * T569: the New Hire Binder's secure-link requests.
 *
 * A hire who came through Candidate intake has an application, and HR can
 * ask them for identity documents by private link (the driver's license,
 * or the Form I-9 documents step) straight from the binder row that is
 * missing them. This is the same request the Candidates tab makes
 * (candidate_intake_manage 'request_documents'): same hashed one-time
 * token, same 7-day expiry, same post-hire and certificates.manage gate,
 * same Activity entry. What the person sends stays in the encrypted
 * candidate profile; the binder row says where it is.
 *
 * Only HR/admins who manage candidates AND certificates see this. Staff
 * not hired through Candidate intake have no application, so their rows
 * offer upload only.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { createSupabaseBrowserClient, isSupabaseConfigured } from "../../data";
import { hasPermission } from "../../data/permissions";
import type { SessionUser } from "../../data/types";
import {
  candidateLinkUrl, documentRequestLive, documentRequestState, latestRequestFor, requestsForApplication,
  type DocumentRequestRow,
} from "../candidates/documentRequests";

/** Binder item key → the candidate-intake field a link can ask for. */
export const BINDER_REQUEST_FIELDS: Record<string, { field: string; label: string }> = {
  "drivers-license": { field: "drivers_license", label: "driver’s license" },
  "i9-employment-eligibility": { field: "i9_documents", label: "Form I-9 documents" },
};

export function binderRequestField(itemKey: string) {
  return BINDER_REQUEST_FIELDS[itemKey] ?? null;
}

/**
 * The fields a new request should carry: the one asked for now plus
 * anything a still-open request asks for, because a new request closes
 * the open one (one live link per application).
 */
export function mergedRequestFields(rows: readonly DocumentRequestRow[], applicationId: string, field: string, now = Date.now()) {
  const open = requestsForApplication(rows, applicationId)
    .find((row) => documentRequestLive(documentRequestState(row, now)));
  return { ...(open?.request_fields ?? {}), [field]: "required" };
}

type Employee = { employeeId: string; applicationId: string | null; name: string };

/** Same gate as the Candidates tab (canManageCandidateIntake) plus certificates.manage, which identity requests need. */
export function canRequestFromBinder(session: SessionUser): boolean {
  return isSupabaseConfigured() && ["hr", "administrator"].includes(session.roleKey)
    && hasPermission(session, "members.invite") && hasPermission(session, "certificates.manage");
}

export function useBinderRequests(session: SessionUser, subjectId: string) {
  const enabled = canRequestFromBinder(session);
  const client = useMemo(() => (enabled ? createSupabaseBrowserClient() : null), [enabled]);
  const [applicationId, setApplicationId] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [rows, setRows] = useState<DocumentRequestRow[]>([]);
  const [link, setLink] = useState<{ url: string; itemKey: string; label: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const manage = useCallback(async (action: string, id?: string, payload?: object) => {
    if (!client) throw new Error("Secure links are unavailable.");
    const { data, error: rpcError } = await client.rpc("candidate_intake_manage", {
      p_agency: session.agencyId, p_action: action, p_id: id, p_payload: payload,
    });
    if (rpcError) throw new Error(rpcError.message);
    return data;
  }, [client, session.agencyId]);

  useEffect(() => {
    setApplicationId(null);
    setRows([]);
    setLink(null);
    setError("");
    if (!client) return;
    let live = true;
    (async () => {
      const { data, error: rpcError } = await client.rpc("employee_activation_status", { p_agency: session.agencyId });
      if (rpcError) throw new Error(rpcError.message);
      const employee = (data as Employee[] | null)?.find((entry) => entry.employeeId === subjectId);
      if (!live || !employee?.applicationId) return;
      const list = (await manage("list")) as (DocumentRequestRow & { email?: string | null })[];
      if (!live) return;
      setApplicationId(employee.applicationId);
      setRows(list ?? []);
      setEmail(list?.find((row) => row.id === employee.applicationId)?.email ?? null);
    })().catch(() => {
      // No request controls when the candidate records cannot be read; upload still works.
      if (live) setApplicationId(null);
    });
    return () => { live = false; };
  }, [client, manage, session.agencyId, subjectId]);

  const run = useCallback(async (itemKey: string, label: string, step: () => Promise<{ token?: string } | null>) => {
    setBusy(true);
    setError("");
    try {
      const data = await step();
      if (data?.token) {
        setLink({ url: candidateLinkUrl(window.location.origin, window.location.pathname, data.token), itemKey, label });
      }
      setRows(((await manage("list")) as DocumentRequestRow[]) ?? []);
    } catch (failure) {
      setError(failure instanceof Error && failure.message ? failure.message : "Could not make the secure link.");
    } finally {
      setBusy(false);
    }
  }, [manage]);

  /** The newest request on this hire's application asking for the item's document. */
  const requestFor = useCallback((itemKey: string) => {
    const target = binderRequestField(itemKey);
    if (!target || !applicationId) return null;
    return latestRequestFor(rows, applicationId, target.field);
  }, [applicationId, rows]);

  const request = useCallback((itemKey: string) => {
    const target = binderRequestField(itemKey);
    if (!target || !applicationId) return Promise.resolve();
    return run(itemKey, `Secure link for the ${target.label}`, () =>
      manage("request_documents", applicationId, { fields: mergedRequestFields(rows, applicationId, target.field) }));
  }, [applicationId, manage, rows, run]);

  const resend = useCallback((itemKey: string, requestId: string) => {
    const target = binderRequestField(itemKey);
    return run(itemKey, `New secure link for the ${target?.label ?? "documents"}`,
      () => manage("resend_request", requestId));
  }, [manage, run]);

  const revoke = useCallback((itemKey: string, requestId: string) =>
    run(itemKey, "", async () => { await manage("revoke", requestId); return null; }), [manage, run]);

  return {
    /** Request controls show only for a hire with a Candidate intake application. */
    available: enabled && applicationId != null,
    email, link, error, busy,
    hideLink: () => setLink(null),
    requestFor, request, resend, revoke,
  };
}
