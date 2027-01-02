/** Settings for the sample workspace in this browser. The hosted app does not show this. */
import { RotateCcw, ShieldAlert } from "lucide-react";
import Disclosure from "../../components/Disclosure";

export default function SampleWorkspaceSettings({
  canReset,
  onReset,
}: {
  canReset: boolean;
  onReset: () => void;
}) {
  return (
    <section className="panel settings-section" aria-label="Sample workspace">
      {/* A privacy warning, not a secondary detail: it stays in view, where
          someone about to enter real records can read it (#112). */}
      <div className="settings-row sample-data-warning">
        <ShieldAlert size={20} aria-hidden="true" />
        <span>
          <strong>Fictional records only</strong>
          <small>This preview is not set up to store real care data. Do not enter real people or records.</small>
        </span>
      </div>
      {canReset && (
        <Disclosure label="Advanced" summary="Workspace reset">
          <button type="button" className="button danger" onClick={onReset}>
            <RotateCcw size={16} /> Reset sample workspace
          </button>
        </Disclosure>
      )}
    </section>
  );
}
