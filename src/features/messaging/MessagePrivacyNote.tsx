/**
 * T596 — the privacy reminder beside "About an Individual".
 *
 * Linking a conversation to a person puts their name in front of everyone
 * in it, and the messages that follow tend to carry health details. The
 * picker said nothing about that. This note sits under the picker on both
 * the desktop page and the phone view: icon + words (never color alone),
 * and it names the person once one is picked.
 */
import { ShieldAlert } from "lucide-react";

export function messagePrivacyText(individualName: string | null): string {
  if (individualName) {
    return `Everyone in this conversation will see it is about ${individualName}. Share only the health details they need for their work. Full records belong in ${individualName}'s chart.`;
  }
  return "Linking a person is optional. If you do, everyone in this conversation will see who it is about. Share only the health details they need for their work.";
}

export default function MessagePrivacyNote({
  individualName,
  className,
  id,
}: {
  individualName: string | null;
  className: string;
  id?: string;
}) {
  return (
    <p className={className} role="note" id={id} data-testid="message-privacy-note">
      <ShieldAlert size={18} aria-hidden="true" />
      <span>
        <strong>Private health information.</strong> {messagePrivacyText(individualName)}
      </span>
    </p>
  );
}
