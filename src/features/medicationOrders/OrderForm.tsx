import { useEffect, useRef, type FocusEvent, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { confirmDialog } from "../../components/ConfirmDialog";
import { pageMovesItself } from "../mobile/useScrollCollapse";
import "./orderForms.css";

const FIELDS = ":is(input, select, textarea):not(:disabled)";

/** An open list takes Escape for itself: it closes, and the form stays. */
const OPEN_LIST = '[role="listbox"], [role="combobox"][aria-expanded="true"]';

const focusIsLost = () => !document.activeElement || document.activeElement === document.body;

/**
 * Focus only brings the first field into sight; the form's heading could stay
 * behind the page header (T804). A form with a pinned Save row that runs past
 * the screen starts at the top of it, so as much of it shows as can. How far
 * down "the top" is comes from scroll-margin-top in orderForms.css.
 */
function showStart(form: HTMLElement) {
  const row = form.querySelector(":scope > .clear-of-nav");
  const pinned = !!row && getComputedStyle(row).position === "sticky";
  if (pinned && form.getBoundingClientRect().bottom > window.innerHeight) {
    form.scrollIntoView?.({ block: "start", behavior: "instant" });
  } else {
    form.firstElementChild?.scrollIntoView?.({ block: "nearest", behavior: "instant" });
  }
}

/**
 * A form that opens in place from a button on the medication order cards.
 * The keyboard follows it, the way it does for the group rename form:
 * opening puts focus in the first field and Escape closes it. The card puts
 * focus back with useReturnFocus.
 */
export default function OrderForm({
  as: Tag = "form",
  className,
  label,
  busy,
  unsaved = false,
  onSubmit,
  onClose,
  children,
}: {
  /** "div" where the content holds a form of its own. */
  as?: "form" | "div";
  className: string;
  label?: string;
  busy: boolean;
  /** Escape asks first: a long entry is not lost to one key. */
  unsaved?: boolean;
  onSubmit?: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLElement | null>(null);
  // Where focus last was in here; null once the person moves elsewhere.
  const last = useRef<HTMLElement | null>(null);

  const focusFirst = () =>
    (box.current?.querySelector<HTMLElement>(FIELDS) ??
      box.current?.querySelector<HTMLElement>("button:not(:disabled)"))?.focus();

  useEffect(() => {
    pageMovesItself();
    focusFirst();
    if (box.current) showStart(box.current);
  }, []);

  // Saving disables the pressed button, which drops focus on the page body.
  // When the form is still open afterwards (the save was refused), take it back.
  useEffect(() => {
    if (busy || !last.current || !focusIsLost()) return;
    if (last.current.isConnected && !last.current.matches(":disabled")) last.current.focus();
    else focusFirst();
  }, [busy]);

  async function escape() {
    // Text a TimeField cannot read yet is not in the caller's draft, but it was typed.
    const halfTyped = box.current?.querySelector("[data-not-read]");
    if (
      (unsaved || halfTyped) &&
      !(await confirmDialog({
        title: "Close without saving?",
        body: "What you entered here will not be kept.",
        confirmLabel: "Close without saving",
        cancelLabel: "Keep editing",
      }))
    )
      return;
    onClose();
  }

  return (
    <Tag
      ref={(node: HTMLElement | null) => {
        box.current = node;
      }}
      className={`order-form ${className}`}
      role={Tag === "div" ? "group" : undefined}
      aria-label={label}
      onSubmit={
        onSubmit &&
        ((event: FormEvent) => {
          event.preventDefault();
          onSubmit();
        })
      }
      onFocus={(event: FocusEvent<HTMLElement>) => {
        last.current = event.target;
      }}
      onBlur={(event: FocusEvent<HTMLElement>) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) last.current = null;
      }}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
        if ((event.target as HTMLElement).closest(OPEN_LIST)) return;
        event.stopPropagation();
        if (!busy) void escape();
      }}
    >
      {children}
    </Tag>
  );
}

/**
 * Puts focus back when an OrderForm closes. Call it together with the state
 * change that closes the form, with element ids in order of preference: the
 * button that opened it, then what stands in when that button is gone (a
 * discontinued order has no Discontinue button). It waits for `busy` to end,
 * as a disabled button cannot take focus, and never pulls focus away from
 * somewhere the person has gone since.
 */
export function useReturnFocus(busy: boolean) {
  const wanted = useRef<string[]>([]);
  useEffect(() => {
    if (busy || wanted.current.length === 0) return;
    const targets = wanted.current.map((id) => document.getElementById(id));
    wanted.current = [];
    if (focusIsLost()) targets.find((el) => el && !el.matches(":disabled"))?.focus();
  });
  return (...ids: string[]) => {
    wanted.current = ids;
  };
}
