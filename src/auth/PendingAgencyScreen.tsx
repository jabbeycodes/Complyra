import { useState } from "react";
import { Clock3, LogOut } from "lucide-react";
import { ComplyRerWordmark } from "../brand/ComplyrerBrand";
import { useData } from "../data/DataProvider";

export default function PendingAgencyScreen() {
  const { session, signOut, refresh } = useData();
  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState("");
  const rejected = session?.agencyStatus === "rejected";

  return (
    <div className="login-shell">
      <div className="login-card">
        <div className="login-brand">
          <ComplyRerWordmark size={36} />
        </div>
        <h1>{rejected ? "This setup was not approved" : "Waiting for Complyrer review"}</h1>
        <p>
          {rejected
            ? `${session?.agencyName} (${session?.agencyCode}) was not activated. Contact Complyrer if you believe this is a mistake.`
            : `${session?.agencyName} is in the review queue. Staff can use care records after Complyrer approves ${session?.agencyCode}.`}
        </p>
        {!rejected && (
          <>
            <ol>
              <li>Submitted. Your setup request is on file.</li>
              <li>In review. Review time varies.</li>
              <li>Approved. You can open the workspace and invite staff.</li>
            </ol>
            <button className="button primary full" type="button" disabled={checking} onClick={async () => {
              setChecking(true);
              setStatus("");
              try {
                await refresh();
                setStatus("Your agency is still awaiting review.");
              } catch {
                setStatus("Could not check the review status. Try again in a moment.");
              } finally {
                setChecking(false);
              }
            }}>
              <Clock3 size={16} /> {checking ? "Checking…" : "Check review status"}
            </button>
            {status && <p role="status">{status}</p>}
          </>
        )}
        <p>For a review update, email <a href="mailto:hello@complyrer.com">hello@complyrer.com</a> with your provider code.</p>
        <button className="button full" type="button" onClick={() => void signOut()}>
          <LogOut size={16} /> Sign out
        </button>
      </div>
    </div>
  );
}
