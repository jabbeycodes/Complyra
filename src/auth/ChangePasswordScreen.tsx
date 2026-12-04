import { useState } from "react";
import { ComplyRerWordmark } from "../brand/ComplyrerBrand";
import { LockKeyhole } from "lucide-react";
import { useData } from "../data/DataProvider";
import PasswordField from "../components/PasswordField";

export default function ChangePasswordScreen() {
  const { session, changePassword, signOut } = useData();
  const [currentPassword, setCurrentPassword] = useState("");
  const [nextPassword, setNextPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <div className="login-shell">
      <div className="login-card">
        <div className="login-brand">
          <ComplyRerWordmark size={36} />
        </div>
        <h1>Choose your own password</h1>
        <p>
          {session?.agencyProvisionedBy === "self" && session.roleKey === "administrator"
            ? "Replace the temporary password for your agency setup"
            : "Replace the temporary password for your account"} ({session?.agencyCode} / {session?.username}) before opening the workspace.
        </p>
        <form
          noValidate
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            if (!currentPassword) {
              setError("Enter your temporary password.");
              return;
            }
            if (nextPassword.length < 8) {
              setError("Use at least 8 characters for your new password.");
              return;
            }
            if (nextPassword === currentPassword) {
              setError("Choose a new password different from your temporary password.");
              return;
            }
            if (nextPassword !== confirmPassword) {
              setError("The new passwords do not match.");
              return;
            }
            setBusy(true);
            setError("");
            try {
              await changePassword(currentPassword, nextPassword);
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <PasswordField
            label="Temporary password"
            value={currentPassword}
            onChange={setCurrentPassword}
            autoComplete="current-password"
            required
          />
          <PasswordField
            label="New password"
            value={nextPassword}
            onChange={setNextPassword}
            autoComplete="new-password"
            minLength={8}
            required
          />
          <PasswordField
            label="Confirm new password"
            value={confirmPassword}
            onChange={setConfirmPassword}
            autoComplete="new-password"
            minLength={8}
            required
          />
          <p className="form-help">Use at least 8 characters and a password different from your temporary password.</p>
          {error && (
            <p className="inline-error" role="alert">
              {error}
            </p>
          )}
          <button className="button primary full" type="submit" disabled={busy}>
            <LockKeyhole size={17} /> {busy ? "Saving…" : "Save new password"}
          </button>
        </form>
        <div className="login-demo">
          <button type="button" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}
