import { useRef, useState } from "react";
import { AlertCircle, Check, Copy, Eye, EyeOff } from "lucide-react";
import { Toggle } from "@ui-sdk/react/toggle";
import { selectText } from "./selectText";

/**
 * OneTimeSecret — the ONLY way a credential is ever shown after creation.
 *
 * The person who created the account can review their chosen password
 * or hand an issued credential to its owner. This control keeps either
 * action deliberate:
 * - Masked by default with a fixed-length mask (the real value — and
 *   even its length — is not in the rendered page until revealed).
 * - "Show" is an explicit, reversible reveal; "Copy" hands the value
 *   over without ever displaying it.
 * - When the parent supplies onDone, "Done" clears the value from the
 *   screen entirely. The value also disappears whenever the surface
 *   unmounts (navigation, modal close, refresh) — it is never written
 *   to a list, summary, or read-only view.
 */
const MASK = "••••••••••";

export default function OneTimeSecret({
  value,
  onDone,
  hiddenLabel = "Password hidden",
}: {
  value: string;
  onDone?: () => void;
  hiddenLabel?: string;
}) {
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const valueRef = useRef<HTMLElement>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopyFailed(false);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable (permissions/insecure context): say so. A
      // hidden value stays hidden; Show is still the creator's own choice.
      selectText(valueRef.current);
      setCopied(false);
      setCopyFailed(true);
    }
  }

  return (
    <span className="onetime-secret">
      {revealed ? (
        <strong className="onetime-secret-value" ref={valueRef}>{value}</strong>
      ) : (
        <>
          <span className="onetime-secret-mask" aria-hidden="true">
            {MASK}
          </span>
          <span className="sr-only">{hiddenLabel}</span>
        </>
      )}
      <span className="onetime-secret-actions">
        <Toggle
          className="text-button"
          pressed={revealed}
          onPressedChange={setRevealed}
        >
          {revealed ? (
            <EyeOff size={15} aria-hidden="true" />
          ) : (
            <Eye size={15} aria-hidden="true" />
          )}{" "}
          {revealed ? "Hide" : "Show"}
        </Toggle>
        <button type="button" className="text-button" onClick={() => void copy()}>
          {copied ? (
            <Check size={15} aria-hidden="true" />
          ) : (
            <Copy size={15} aria-hidden="true" />
          )}{" "}
          {copied ? "Copied" : "Copy"}
        </button>
        {onDone && (
          <button type="button" className="text-button" onClick={onDone}>
            Done
          </button>
        )}
      </span>
      <span role="status" className={copyFailed ? "onetime-copy-status" : "sr-only"}>
        {copied && "Copied."}
        {copyFailed && (
          <>
            <AlertCircle size={18} aria-hidden="true" /> This browser did not allow copying.{" "}
            {revealed ? "Select the text above and copy it yourself." : "Choose Show, then copy it yourself."}
          </>
        )}
      </span>
    </span>
  );
}
