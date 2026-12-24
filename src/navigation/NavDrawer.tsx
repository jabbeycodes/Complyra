/**
 * The navigation drawer's open state and the few pieces that follow it.
 *
 * T738: the state lived in the App component, so one tap on the menu button
 * rendered the whole page on screen again before the drawer could move. On an
 * Individual's chart (thousands of elements) the tap looked ignored. It is a
 * small store now, and only the pieces below render when it changes.
 */
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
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
  useEffect(() => {
    document.body.classList.toggle("nav-open", isOpen);
    return () => document.body.classList.remove("nav-open");
  }, [isOpen]);
  // Signing out or returning to the phone shell removes it; it comes back closed.
  useEffect(() => () => setDrawerOpen(false), []);
  return (
    <>
      {isOpen && (
        <button
          className="mobile-backdrop"
          aria-label="Close navigation"
          onClick={() => setDrawerOpen(false)}
        />
      )}
      <aside className={`sidebar ${isOpen ? "mobile-open" : ""}`}>{children}</aside>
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
