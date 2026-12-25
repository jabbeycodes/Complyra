/**
 * The phone form of a long section or tab row (T579 on the chart, T754 on the
 * Employee Hub): one large button naming the section you are in, which opens a
 * sheet listing every section as a full-width row. Nothing is cut by the edge
 * of the screen and every section is two taps away.
 */
import { useLayoutEffect, useState } from "react";
import { ArrowLeft, Check, List, type LucideIcon } from "lucide-react";
import MobileSheet from "../features/mobile/MobileSheet";
import "./sectionPicker.css";

/** A phone-wide window, or the mobile view at any width. */
export function usePhoneLayout(): boolean {
  const [phone, setPhone] = useState(false);
  useLayoutEffect(() => {
    const query = window.matchMedia?.("(max-width: 900px)");
    const shell = document.querySelector(".app-shell");
    const read = () =>
      setPhone(Boolean(query?.matches || shell?.classList.contains("mobile-context")));
    read();
    query?.addEventListener?.("change", read);
    // "Desktop view" drops the mobile view without leaving the page.
    const observer = new MutationObserver(read);
    if (shell) observer.observe(shell, { attributes: true, attributeFilter: ["class"] });
    return () => {
      query?.removeEventListener?.("change", read);
      observer.disconnect();
    };
  }, []);
  return phone;
}

export interface PickerSection {
  key: string;
  label: string;
  icon?: LucideIcon;
  /** Items needing attention there; 0 or absent shows nothing. */
  badge?: number;
}

export default function SectionPicker({
  className,
  label,
  sections,
  currentKey,
  back,
  onPick,
}: {
  className: string;
  /** Names the navigation and its sheet ("Chart sections"). */
  label: string;
  sections: readonly PickerSection[];
  currentKey: string;
  /** T778: a way back to where the last jump left from, named in full. */
  back?: { label: string; onBack: () => void };
  onPick: (key: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = sections.find((row) => row.key === currentKey) ?? sections[0];
  return (
    <>
      <nav className={className} aria-label={label}>
        {back && (
          <button
            type="button"
            className="section-picker-back"
            aria-label={back.label}
            title={back.label}
            onClick={back.onBack}
          >
            <ArrowLeft size={22} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          className="section-picker"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
        >
          <span className="section-picker-current">
            <small>Section</small>
            <strong>{current?.label}</strong>
          </span>
          <span className="section-picker-all">
            <List size={20} aria-hidden="true" />
            <span>Sections</span>
          </span>
        </button>
      </nav>
      {open && (
        <MobileSheet
          title={label}
          backdropLabel={`Close ${label.charAt(0).toLowerCase()}${label.slice(1)}`}
          className="section-picker-sheet"
          closeButton
          onClose={() => setOpen(false)}
        >
          <ul className="section-picker-list">
            {sections.map(({ key, label: name, icon: Icon, badge = 0 }) => (
              <li key={key}>
                <button
                  type="button"
                  className={key === currentKey ? "section-picker-row is-active" : "section-picker-row"}
                  aria-current={key === currentKey ? "location" : undefined}
                  onClick={() => {
                    setOpen(false);
                    onPick(key);
                  }}
                >
                  <span className="section-picker-name">
                    {Icon && <Icon size={20} aria-hidden="true" />}
                    {name}
                    {badge > 0 && (
                      <span className="section-picker-badge" aria-label={`${badge} need attention`}>
                        {badge}
                      </span>
                    )}
                  </span>
                  {key === currentKey && (
                    <span className="section-picker-here">
                      <Check size={18} aria-hidden="true" /> You are here
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </MobileSheet>
      )}
    </>
  );
}
