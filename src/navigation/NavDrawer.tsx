/**
 * The navigation drawer's open state and the few pieces that follow it.
 *
 * T738: the state lived in the App component, so one tap on the menu button
 * rendered the whole page on screen again before the drawer could move. On an
 * Individual's chart (thousands of elements) the tap looked ignored. It is a
 * small store now, and only the pieces below render when it changes.
 */
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { Menu } from "lucide-react";

let open = false;
const listeners = new Set<() => void>();

export function setDrawerOpen(next: boolean): void {
  if (open === next) return;
  open = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function useDrawerOpen(): boolean {
  return useSyncExternalStore(subscribe, () => open, () => false);
}

/** The sidebar and, while it is open as a drawer, the backdrop behind it. */
export function NavDrawer({ children }: { children: ReactNode }) {
  const isOpen = useDrawerOpen();
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    document.body.classList.toggle("nav-open", isOpen);
    return () => document.body.classList.remove("nav-open");
  }, [isOpen]);
  // Signing out or returning to the phone shell removes it; it comes back closed.
  useEffect(() => () => setDrawerOpen(false), []);
  // T835: a menu item closes it through navigate(). Back, Forward and a
  // followed or typed address change the page without navigate(), which left
  // the menu over the new page, so it closes on those here.
  useEffect(() => {
    const close = () => setDrawerOpen(false);
    window.addEventListener("popstate", close);
    window.addEventListener("hashchange", close);
    return () => {
      window.removeEventListener("popstate", close);
      window.removeEventListener("hashchange", close);
    };
  }, []);
  // A window widened to the docked sidebar has no drawer left to close, and the
  // page stayed locked behind it. The styles decide where the drawer ends, and
  // they hide its close button there: that button losing its box is the signal.
  useEffect(() => {
    const button = panel.current?.querySelector(".sidebar-close");
    if (!isOpen || !button) return;
    const watch = new ResizeObserver(() => {
      if (button.getClientRects().length === 0) setDrawerOpen(false);
    });
    watch.observe(button);
    return () => watch.disconnect();
  }, [isOpen]);
  return (
    <>
      {isOpen && (
        <button
          className="mobile-backdrop"
          aria-label="Close navigation"
          onClick={() => setDrawerOpen(false)}
        />
      )}
      <aside ref={panel} className={`sidebar ${isOpen ? "mobile-open" : ""}`}>{children}</aside>
    </>
  );
}

export function DrawerMenuButton() {
  const isOpen = useDrawerOpen();
  return (
    <button
      className="icon-button mobile-menu"
      onClick={() => setDrawerOpen(true)}
      aria-label="Open navigation"
      aria-expanded={isOpen}
    >
      <Menu size={21} />
    </button>
  );
}

/** The bottom navigation steps aside while the drawer is open. */
export function WhileDrawerClosed({ children }: { children: ReactNode }) {
  return useDrawerOpen() ? null : children;
}
