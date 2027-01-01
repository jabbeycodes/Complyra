import { confirmDialog } from "../../components/ConfirmDialog";

export type CandidateDecision = "reject" | "withdraw";

/**
 * The question before an application is closed for good. The backend accepts no
 * status change after either answer, and turns off an open document request.
 */
export function confirmCandidateDecision(decision: CandidateDecision, { name, linkOut }: {
  name?: string | null;
  linkOut: boolean;
}): Promise<boolean> {
  const who = name?.trim() || "this candidate";
  return confirmDialog({
    title: decision === "reject" ? `Reject the application from ${who}?` : `Record that ${who} withdrew?`,
    body: "This closes the application. This cannot be undone.",
    points: [
      "They can no longer be hired or asked for documents from this application.",
      ...(linkOut ? ["Their open document request link stops working right away."] : []),
    ],
    confirmLabel: decision === "reject" ? "Reject application" : "Record withdrawal",
  });
}

/** Asked only when a request is already out: one application has one live request. */
export function confirmReplaceRequest(name?: string | null): Promise<boolean> {
  return confirmDialog({
    title: `Replace the open document request for ${name?.trim() || "this candidate"}?`,
    body: "The link they have now stops working right away. This cannot be undone.",
    points: ["The new link asks only for the documents chosen here."],
    confirmLabel: "Create new link",
  });
}

export function confirmRevokeException({ label, satisfied }: { label: string; satisfied: boolean }): Promise<boolean> {
  return confirmDialog({
    title: `Revoke the exception for ${label}?`,
    body: "The exception and its reason are removed from this requirement.",
    points: satisfied
      ? ["The requirement is already met, and stays met."]
      : ["The requirement counts as outstanding again.", "You can document a new exception later."],
    confirmLabel: "Revoke exception",
  });
}
