/**
 * Sticky section bar ("Chart sections") for the Individual chart. The chart
 * runs long (care, health, meds, behavior, consents, money, notes…), so
 * this bar lists the sections this reader can see and jumps to them. The
 * current section is marked with aria-current and a filled chip.
 *
 * T579 (phone): a sideways strip of 13 chips hid most sections off the
 * edge, and the bar stuck under a taller phone header, so it read as a
 * dark strip with no labels and MAR took eight steps to reach. On a phone
 * the bar is now one large button naming the section you are in; it opens
 * a sheet listing every section as a full-width row, so any section (MAR
 * included) is two taps away. The bar sticks just below the header's
 * measured height instead of a guessed offset.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { Check, ChevronLeft, ChevronRight, List } from "lucide-react";
import MobileSheet from "./mobile/MobileSheet";
import { activeSectionKey, CHART_SECTIONS, type ChartSectionDef } from "./chartSectionList";

const READING_LINE = 120;

function prefersReducedMotion() {
  return typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

export default function ChartSectionNav({ rootRef }: { rootRef: RefObject<HTMLElement | null> }) {
  const [present, setPresent] = useState<ChartSectionDef[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const frame = useRef(0);
  // The section last picked from the bar. Two sections side by side share
  // a top, so the picked one stays marked until the reader scrolls on
  // (wheel, touch or keys) — not by the jump's own smooth scroll.
  const picked = useRef<string | null>(null);
  // T578: on a phone the bar is one sideways row. Chips past the edge used
  // to show cut mid-word ("Medicat") with nothing saying more were there.
  // Labelled step buttons now appear on whichever side has more sections.
  const listRef = useRef<HTMLUListElement | null>(null);
  // Retest (mobile remainders): both step buttons stay in place while the
  // row overflows, and the one at an end is disabled, so the row never
  // changes width under the reader's finger (the same behaviour as the
  // platform's CSS carousel scroll buttons, which are not yet in every
  // browser we support).
  const [more, setMore] = useState({ overflow: false, before: false, after: false });
  // T579: phone layout (a phone-wide window, or the mobile view at any
  // width) and the open state of the all-sections sheet.
  const [compact, setCompact] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);

  // T579/T583: stick just below the page header. The header is sticky on
  // phones and its height changes (a long page title takes its own line),
  // so a fixed offset let the header cover the bar. Measure it instead,
  // and publish the result on the chart so jumped-to sections clear both.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof window === "undefined") return;
    const query = window.matchMedia?.("(max-width: 900px)");
    const topbar = document.querySelector<HTMLElement>(".topbar");
    const read = () => {
      setCompact(Boolean(query?.matches || root.closest(".mobile-context")));
      let top = 8;
      if (topbar) {
        const style = window.getComputedStyle(topbar);
        if (style.position === "sticky" || style.position === "fixed") {
          top = Math.round((parseFloat(style.top) || 0) + topbar.getBoundingClientRect().height + 8);
        }
      }
      root.style.setProperty("--chart-nav-top", `${top}px`);
    };
    read();
    query?.addEventListener?.("change", read);
    const observer =
      topbar && typeof ResizeObserver !== "undefined" ? new ResizeObserver(read) : null;
    if (topbar) observer?.observe(topbar);
    window.addEventListener("resize", read);
    return () => {
      query?.removeEventListener?.("change", read);
      observer?.disconnect();
      window.removeEventListener("resize", read);
      root.style.removeProperty("--chart-nav-top");
    };
  }, [rootRef]);

  // T746: where the bar ends, for a card that keeps something in view under
  // it (the MAR's person and allergy band). Its height changes with wrapping.
  const barShown = present.length > 0;
  useEffect(() => {
    const root = rootRef.current;
    const bar = root?.querySelector<HTMLElement>(".chart-section-nav");
    if (!root || !bar) return;
    const read = () =>
      root.style.setProperty("--chart-nav-height", `${Math.round(bar.getBoundingClientRect().height)}px`);
    read();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(read) : null;
    observer?.observe(bar);
    return () => {
      observer?.disconnect();
      root.style.removeProperty("--chart-nav-height");
    };
  }, [rootRef, barShown, compact]);

  // Sections load on their own schedule; re-read the list as they appear.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const read = () => {
      const found = CHART_SECTIONS.filter((def) => root.querySelector(def.selector));
      setPresent((prev) =>
        prev.length === found.length && prev.every((row, i) => row.key === found[i].key)
          ? prev
          : found,
      );
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [rootRef]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || present.length === 0) return;
    const update = () => {
      frame.current = 0;
      const tops = present.flatMap((def) => {
        const el = root.querySelector(def.selector);
        return el ? [{ key: def.key, top: el.getBoundingClientRect().top }] : [];
      });
      // While a jump from the bar is in flight (or has landed beside a
      // neighbour with the same top), the picked section stays marked.
      const next = picked.current ?? activeSectionKey(tops, READING_LINE);
      setActive(next);
    };
    const onScroll = () => {
      if (!frame.current) frame.current = requestAnimationFrame(update);
    };
    // The reader scrolling on their own ends the pick.
    const release = () => {
      if (picked.current) {
        picked.current = null;
        onScroll();
      }
    };
    update();
    window.addEventListener("wheel", release, { passive: true });
    window.addEventListener("touchmove", release, { passive: true });
    window.addEventListener("keydown", release);
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", onScroll);
      window.removeEventListener("wheel", release);
      window.removeEventListener("touchmove", release);
      window.removeEventListener("keydown", release);
      if (frame.current) cancelAnimationFrame(frame.current);
    };
  }, [present, rootRef]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const measure = () => {
      const max = list.scrollWidth - list.clientWidth;
      const next = {
        overflow: max > 1,
        before: max > 1 && list.scrollLeft > 1,
        after: max > 1 && list.scrollLeft < max - 1,
      };
      setMore((prev) =>
        prev.overflow === next.overflow && prev.before === next.before && prev.after === next.after
          ? prev
          : next,
      );
    };
    measure();
    list.addEventListener("scroll", measure, { passive: true });
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(list);
    window.addEventListener("resize", measure);
    return () => {
      list.removeEventListener("scroll", measure);
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [present, compact]);

  if (present.length < 3) return null;

  function step(direction: -1 | 1) {
    const list = listRef.current;
    if (!list) return;
    list.scrollBy({
      left: direction * Math.max(120, list.clientWidth * 0.7),
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }

  function jump(def: ChartSectionDef) {
    const el = rootRef.current?.querySelector<HTMLElement>(def.selector);
    if (!el) return;
    el.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
    // Move focus with the view so keyboard and screen-reader users land
    // in the section too, without a second scroll jump.
    const heading = el.querySelector<HTMLElement>("h2") ?? el;
    if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
    picked.current = def.key;
    setActive(def.key);
  }

  if (compact) {
    const current = present.find((def) => def.key === active) ?? present[0];
    return (
      <>
        <nav className="chart-section-nav is-compact" aria-label="Chart sections">
          <button
            type="button"
            className="chart-section-picker"
            aria-haspopup="dialog"
            aria-expanded={sheetOpen}
            onClick={() => setSheetOpen(true)}
          >
            <span className="chart-section-picker-current">
              <small>Section</small>
              <strong>{current.label}</strong>
            </span>
            <span className="chart-section-picker-all">
              <List size={20} aria-hidden="true" />
              Sections
            </span>
          </button>
        </nav>
        {sheetOpen && (
          <MobileSheet
            title="Chart sections"
            backdropLabel="Close chart sections"
            className="chart-section-sheet"
            onClose={() => setSheetOpen(false)}
          >
            <ul className="chart-section-sheet-list">
              {present.map((def) => (
                <li key={def.key}>
                  <button
                    type="button"
                    className={def.key === current.key ? "chart-section-row is-active" : "chart-section-row"}
                    aria-current={def.key === current.key ? "location" : undefined}
                    onClick={() => {
                      setSheetOpen(false);
                      // Jump once the sheet has let go of scroll and focus.
                      window.setTimeout(() => jump(def), 60);
                    }}
                  >
                    <span>{def.label}</span>
                    {def.key === current.key && (
                      <span className="chart-section-row-here">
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

  return (
    <nav
      className="chart-section-nav"
      aria-label="Chart sections"
      data-more-before={more.before ? "" : undefined}
      data-more-after={more.after ? "" : undefined}
    >
      {more.overflow && (
        <button
          type="button"
          className="chart-section-step"
          aria-label="Earlier sections"
          disabled={!more.before}
          onClick={() => step(-1)}
        >
          <ChevronLeft size={20} aria-hidden="true" />
        </button>
      )}
      <ul ref={listRef}>
        {present.map((def) => (
          <li key={def.key}>
            <button
              type="button"
              className={def.key === active ? "chart-section-chip is-active" : "chart-section-chip"}
              aria-current={def.key === active ? "location" : undefined}
              onClick={() => jump(def)}
            >
              {def.label}
            </button>
          </li>
        ))}
      </ul>
      {more.overflow && (
        <button
          type="button"
          className="chart-section-step"
          aria-label="More sections"
          disabled={!more.after}
          onClick={() => step(1)}
        >
          <ChevronRight size={20} aria-hidden="true" />
        </button>
      )}
    </nav>
  );
}
