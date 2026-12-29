import { useId, useRef, useState } from "react";
import { AlertCircle, Check, Copy, EyeOff, Mail } from "lucide-react";
import { selectText } from "../../components/selectText";
import "../candidates/candidateIntake.css";
import "./consents.css";

/**
 * A freshly issued consent signing link, on the register and on the phone
 * chart. Like the other one-time links (ShareLinkBox, InviteCreatedView) the
 * whole address is wrapping text: a one-line field hid the code at its end, so
 * a link read off a phone was a dead link. Not clickable: opening it would
 * mark the packet as opened by the signer.
 *
 * Give it `key={link}`, so a replacement link never keeps the last one's
 * "copied" message.
 */
export default function SigningLinkBox({ link, onHide }: { link: string; onHide: () => void }) {
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const linkRef = useRef<HTMLElement>(null);
  const labelId = useId();

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setCopy("copied");
    } catch {
      selectText(linkRef.current);
      setCopy("failed");
    }
  }

  return <div className="cx-link" role="group" aria-labelledby={labelId}>
    <p role="status">Signing link issued. Share it only with the intended signer; anyone holding it can sign this packet until it expires.</p>
    <p className="candidate-share-label" id={labelId}><strong>Secure signing link</strong></p>
    <code className="candidate-share-url" ref={linkRef}>{link}</code>
    <div className="cx-buttons">
      <button type="button" className="button primary" onClick={() => void copyLink()}><Copy size={18} aria-hidden="true" /> Copy signing link</button>
      <a className="button" href={`mailto:?subject=${encodeURIComponent("Your ComplyRer consent packet")}&body=${encodeURIComponent("Review and sign your consent packet using this private link: " + link)}`}><Mail size={18} aria-hidden="true" /> Open email to signer</a>
      <button type="button" className="button ghost" onClick={onHide}><EyeOff size={18} aria-hidden="true" /> Hide link</button>
    </div>
    <p role="status" className="onetime-copy-status">
      {copy === "copied" && <><Check size={18} aria-hidden="true" /> Signing link copied.</>}
      {copy === "failed" && <><AlertCircle size={18} aria-hidden="true" /> This browser did not allow copying. The whole link is selected, so you can copy it yourself.</>}
    </p>
  </div>;
}
