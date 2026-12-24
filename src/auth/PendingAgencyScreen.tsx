import { useState } from "react";
import { Clock3, LogOut } from "lucide-react";
import { ComplyRerWordmark } from "../brand/ComplyrerBrand";
import { useData } from "../data/DataProvider";
import { REVIEW_CONTACT_EMAIL, reviewContactHref } from "./agencySetupForm";
import { ReviewFacts, SetupRoadmap } from "./SetupRoadmap";

export default function PendingAgencyScreen() {
  const { session, signOut, refresh } = useData();
  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState("");
  const rejected = session?.agencyStatus === "rejected";

  return (
    <div className="login-shell pending-agency">
      <div className="login-card">
        <div className="login-brand">
          <ComplyRerWordmark size={36} />
        </div>
        <h1>{rejected ? "This setup was not approved" : "Waiting for ComplyRer review"}</h1>
        {rejected ? (
          <>
            <p>
              {session?.agencyName} ({session?.agencyCode}) was not activated, and this decision is final.
              The provider code is free again, so you can sign out and send a new setup form.
            </p>
            <p>
              Think this is a mistake? Email{" "}
              <a href={reviewContactHref(session?.agencyCode)}>{REVIEW_CONTACT_EMAIL}</a> with your provider code.
            </p>
          </>
        ) : (
          <>
            <p>
              We have your setup for {session?.agencyName} ({session?.agencyCode}). There is nothing else
              you need to do now.
            </p>
            <SetupRoadmap current={3} />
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
              <Clock3 size={20} aria-hidden="true" /> {checking ? "Checking…" : "Check review status"}
            </button>
            {status && <p role="status">{status}</p>}
            <div className="setup-after">
              <ReviewFacts agencyCode={session?.agencyCode} />
            </div>
          </>
        )}
        <button className="button full" type="button" onClick={() => void signOut()}>
          <LogOut size={20} aria-hidden="true" /> Sign out
        </button>
      </div>
    </div>
  );
}
