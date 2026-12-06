/**
 * OneTimeLink — renders a one-time account link (employee activation,
 * staff password reset, candidate application) as the COMPLETE link.
 *
 * These links end in a 64-character hex token with no break
 * opportunities. Shown in a single-line <input> or inside a clipping
 * container (`.modal-body { overflow-x: hidden }`), only part of the
 * token was visible, and copying or retyping the visible text produced
 * a dead link. This component keeps the visible text and the href
 * identical to the full URL and lets the token wrap (`.onetime-link`
 * in styles.css) instead of overflowing. Never slice, ellipsize, or
 * truncate the value here.
 */
export default function OneTimeLink({ href, label }: { href: string; label?: string }) {
  return (
    <a
      className="onetime-link"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label ? `${label}: ${href}` : undefined}
    >
      {href}
    </a>
  );
}
