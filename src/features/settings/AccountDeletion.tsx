/**
 * Settings → Your account → Delete my account (App Store Guideline 5.1.1(v)).
 *
 * The person starts deletion here. Complyrer serves a regulated industry, so
 * the request goes to the Complyrer operator, who finishes it within 30 days.
 * The dialog says plainly what is deleted and what the agency must keep.
 */
import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { Modal } from "../../components";
import { useData } from "../../data/DataProvider";
import {
  ACCOUNT_DELETION_DAYS,
  ACCOUNT_DELETION_REASON_MAX,
  deletionDueDate,
  formatDeletionDate,
  type AccountDeletionRequest,
} from "../../data/accountDeletion";

function errorText(err: unknown, fallback: string) {
  return err instanceof Error && err.message ? err.message : fallback;
}

export default function AccountDeletion() {
  const { api, session } = useData();
  const [request, setRequest] = useState<AccountDeletionRequest | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let live = true;
    api
      .getMyAccountDeletionRequest()
      .then((row) => {
        if (live) setRequest(row);
      })
      .catch(() => {
        // Not knowing is fine: the button still lets them ask, and asking
        // again returns the open request rather than a duplicate.
      })
      .finally(() => {
        if (live) setLoaded(true);
      });
    return () => {
      live = false;
    };
  }, [api]);

  const pending = request?.status === "pending";

  return (
    <>
      <div className="settings-row">
        <span>
          <strong>Delete my account</strong>
          <small>
            {pending && request
              ? `Requested ${formatDeletionDate(request.requestedAt)}. Complyrer will finish it by ${formatDeletionDate(deletionDueDate(request.requestedAt))}.`
              : "Ask Complyrer to delete your login and personal profile."}
          </small>
        </span>
        {pending ? (
          <span className="muted" role="status">Requested</span>
        ) : (
          <button
            className="button danger"
            type="button"
            disabled={!loaded}
            onClick={() => setOpen(true)}
          >
            <Trash2 size={16} aria-hidden /> Delete my account
          </button>
        )}
      </div>
      {open && session && (
        <DeleteAccountDialog
          agencyName={session.agencyName}
          onClose={() => setOpen(false)}
          onRequested={(row) => {
            setRequest(row);
            setOpen(false);
          }}
          send={(reason) => api.requestAccountDeletion(reason)}
        />
      )}
    </>
  );
}

export function DeleteAccountDialog({
  agencyName,
  onClose,
  onRequested,
  send,
}: {
  agencyName: string;
  onClose: () => void;
  onRequested: (request: AccountDeletionRequest) => void;
  send: (reason: string) => Promise<AccountDeletionRequest>;
}) {
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return (
    <Modal title="Delete your account" onClose={onClose}>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (!confirmed || busy) return;
          setBusy(true);
          setError("");
          try {
            onRequested(await send(reason));
          } catch (err) {
            setError(errorText(err, "Could not send your request. Try again."));
          } finally {
            setBusy(false);
          }
        }}
      >
        <p>
          Complyrer will delete your account within {ACCOUNT_DELETION_DAYS} days
          of your request. You can keep using the app until then.
        </p>
        <p>
          <strong>Deleted:</strong> your login, your personal profile and your
          saved signature.
        </p>
        <p>
          <strong>Kept by {agencyName}:</strong> records the agency must hold by
          law, such as signed acknowledgments, medication records, shift notes
          and audit history.
        </p>
        <p className="form-help">
          The request is noted in your agency's activity log. If you only want
          to stop working for this agency, your administrator can remove your
          access instead.
        </p>
        <label className="form-label">
          Anything we should know? (optional)
          <textarea
            value={reason}
            maxLength={ACCOUNT_DELETION_REASON_MAX}
            rows={3}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          I understand my account will be deleted and this cannot be undone.
        </label>
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
        <button className="button danger full" type="submit" disabled={!confirmed || busy}>
          {busy ? "Sending request…" : "Request account deletion"}
        </button>
        <button className="button full" type="button" onClick={onClose} disabled={busy}>
          Keep my account
        </button>
      </form>
    </Modal>
  );
}
