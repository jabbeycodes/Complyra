/** Why a save is refused when a check could not be read, and the way to read it again. */
export function UnreadChecksNotice({
  message,
  retrying,
  onRetry,
  phone = false,
}: {
  /** From unreadChecksMessage; null shows nothing. */
  message: string | null;
  retrying: boolean;
  onRetry: () => void;
  phone?: boolean;
}) {
  if (!message) return null;
  const retry = (
    <button type="button" className={phone ? "msh-chip-button" : "button"} disabled={retrying} onClick={onRetry}>
      {retrying ? "Checking…" : "Try again"}
    </button>
  );
  return phone ? (
    <div className="msh-alert" role="alert">
      {message}
      <div className="msh-sched-actions">{retry}</div>
    </div>
  ) : (
    <div className="coverage-check is-block" role="alert">
      {message} {retry}
    </div>
  );
}
