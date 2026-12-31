import { confirmDialog } from "../../components/ConfirmDialog";

export type LinkAction = "issue_link" | "resend_request" | "revoke";

/**
 * T850: the question before a candidate's link is sent or revoked, in the
 * shared confirm (T828's pattern). The app emails nobody: sending makes the
 * link for HR to pass on, and either action turns off any link already out.
 */
export function confirmLinkAction(action: LinkAction, row: {
  follow_up: boolean;
  invited_name?: string | null;
  candidate_name?: string | null;
  link_sent_at?: string | null;
}): Promise<boolean> {
  const who = (row.invited_name ?? row.candidate_name)?.trim() || "this candidate";
  const kind = row.follow_up ? "document request link" : "application link";
  if (action === "revoke") {
    return confirmDialog({
      title: `Revoke the ${kind} for ${who}?`,
      body: "The link stops working right away. This cannot be undone.",
      // An open application link with no candidate record cannot be reissued.
      points: row.follow_up || row.invited_name ? ["You can send a new link later."] : undefined,
      confirmLabel: "Revoke link",
    });
  }
  const again = action === "resend_request" || Boolean(row.link_sent_at);
  return confirmDialog({
    title: again ? `Send ${who} a new ${kind}?` : `Send ${who} their ${kind}?`,
    body: "Nothing is sent until you choose Send link.",
    points: [
      "The new link shows once, for you to copy or email to them.",
      ...(again ? ["Their old link will not work."] : []),
      ...(row.follow_up ? ["Any other open document request for this application is closed."] : []),
    ],
    confirmLabel: "Send link",
  });
}
