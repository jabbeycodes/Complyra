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
 *
 * T778: the name on that button is always the card lying under the bar,
 * including cards with no row of their own, however the page was scrolled.
 * A jump goes straight there, like opening a screen; on a phone it leaves a
 * Back button that returns to the exact place the reader came from. (CSS
 * scroll-target-group would do the tracking natively, but Safari has not
 * shipped it.)
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import SectionPicker, { usePhoneLayout } from "../components/SectionPicker";
import { landOnSection } from "../navigation/scrollPlace";
import {
  activeSectionKey,
  CHART_SECTIONS,
  chartCards,
  sectionsWithCurrent,
  type ChartCard,
  type ChartSectionDef,
} from "./chartSectionList";

/**
 * How far under the bar a card's top counts as reached. A jump or a link
 * leaves the card 8 to 58px below the bar (scroll-margin-top in
 * chartRefresh.css; the bar's height follows its name), so the section jumped
 * to is the one named, and stays named through a small scroll.
 */
const REACH = 64;
/** A phone jump's gap under the bar, less than the 16px between cards. */
const JUMP_GAP = "8px";

function prefersReducedMotion() {
  return typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** The bar's height, for whatever keeps clear of it (chartRefresh.css). */
function writeBarHeight(root: HTMLElement) {
  const bar = root.querySelector(".chart-section-nav");
  if (bar) root.style.setProperty("--chart-nav-height", `${Math.round(bar.getBoundingClientRect().height)}px`);
}

export default function ChartSectionNav({ rootRef }: { rootRef: RefObject<HTMLElement | null> }) {
  const [present, setPresent] = useState<ChartSectionDef[]>([]);
  const [cards, setCards] = useState<ChartCard[]>([]);
  const [active, setActive] = useState<string | null>(null);
  /** Where the last phone jump left from: a card, and its top on screen. */
  const [origin, setOrigin] = useState<{ label: string; el: Element; top: number } | null>(null);
  const frame = useRef(0);
  // The section last picked from the bar. Two sections side by side share
  // a top, so the picked one stays marked until the page moves on from where
  // the jump landed, whatever moved it (T778: only wheel, touch and keys
  // used to count, so a scrollbar or a screen reader left the name stale).
  // T817: null while the page is still being kept on it (landOnSection): cards
  // loading above move the page then, and that is not the reader leaving.
  const picked = useRef<{ key: string; landedAt: number | null } | null>(null);
  const letGo = useRef<(() => void) | null>(null);
  useEffect(() => () => letGo.current?.(), []);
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
  // T579: one button and a sheet of rows on a phone.
  const compact = usePhoneLayout();

  // T579/T583: stick just below the page header. The header is sticky on
  // phones and its height changes (a long page title takes its own line),
  // so a fixed offset let the header cover the bar. Measure it instead,
  // and publish the result on the chart so jumped-to sections clear both.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof window === "undefined") return;
    const topbar = document.querySelector<HTMLElement>(".topbar");
    const read = () => {
      let top = 0;
      if (topbar) {
        const style = window.getComputedStyle(topbar);
        if (style.position === "sticky" || style.position === "fixed") {
          // Down, not to the nearest: a header 88.5px tall put the bar at 89,
          // and the page showed through the half pixel between them.
          top = Math.floor((parseFloat(style.top) || 0) + topbar.getBoundingClientRect().height);
        }
      }
      root.style.setProperty("--chart-nav-top", `${top}px`);
    };
    read();
    const observer =
      topbar && typeof ResizeObserver !== "undefined" ? new ResizeObserver(read) : null;
    if (topbar) observer?.observe(topbar);
    window.addEventListener("resize", read);
    return () => {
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
    const read = () => writeBarHeight(root);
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
    const bar = root.querySelector<HTMLElement>(".chart-section-nav");
    const update = () => {
      frame.current = 0;
      const found = chartCards(root, present);
      setCards((prev) =>
        prev.length === found.length &&
        prev.every((card, i) => card.key === found[i].key && card.label === found[i].label)
          ? prev
          : found.map(({ key, label, listed }) => ({ key, label, listed })),
      );
      const pick = picked.current;
      if (pick && pick.landedAt !== null && Math.abs(window.scrollY - pick.landedAt) > 2) {
        picked.current = null;
      }
      const line = (bar?.getBoundingClientRect().bottom ?? 0) + REACH;
      const spots = found.flatMap(({ key, listed, el }) => {
        const box = el.getBoundingClientRect();
        return box.height > 0 ? [{ key, listed, top: box.top, bottom: box.bottom }] : [];
      });
      setActive(picked.current?.key ?? activeSectionKey(spots, line));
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
    // A card filling in above or below moves the page under the bar too.
    const sizes = typeof ResizeObserver !== "undefined" ? new ResizeObserver(onScroll) : null;
    sizes?.observe(root);
    return () => {
      sizes?.disconnect();
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", onScroll);
      window.removeEventListener("wheel", release);
      window.removeEventListener("touchmove", release);
      window.removeEventListener("keydown", release);
      if (frame.current) cancelAnimationFrame(frame.current);
    };
  }, [present, rootRef, compact]);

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

  // Move focus with the view so keyboard and screen-reader users land
  // in the section too, without a second scroll jump.
  function focusHeading(el: Element) {
    const heading = el.querySelector<HTMLElement>("h2") ?? (el as HTMLElement);
    if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
  }

  function jump(key: string) {
    const root = rootRef.current;
    const all = root ? chartCards(root, present) : [];
    const target = all.find((card) => card.key === key);
    if (!target) return;
    const from = compact ? all.find((card) => card.key === active) : undefined;
    const back = from && from.key !== key
      ? { label: from.label, el: from.el, top: from.el.getBoundingClientRect().top }
      : null;
    // Name first, then scroll: a long name wraps the bar to a second row, and
    // a bar that changed height after the scroll left the card under it.
    flushSync(() => {
      setOrigin(back);
      setActive(key);
    });
    // The observer reports the new height only after this scroll: at 320px the
    // first jump cleared the old, taller bar and stopped 50px short.
    if (root) writeBarHeight(root);
    // The bar already has its height for this name, so no room to grow is kept.
    if (compact) root?.style.setProperty("--chart-nav-gap", JUMP_GAP);
    // Straight there: the chart is tens of thousands of pixels tall, a glide
    // only blurs, and one under way misses when a card above fills in (T817).
    const pick: { key: string; landedAt: number | null } = { key, landedAt: null };
    picked.current = pick;
    letGo.current = landOnSection(
      () => root && chartCards(root, present).find((card) => card.key === key)?.el,
      (top) => {
        pick.landedAt = top;
        root?.style.removeProperty("--chart-nav-gap");
      },
    );
    focusHeading(target.el);
  }

  function goBack() {
    if (!origin) return;
    const root = rootRef.current;
    const card = root && chartCards(root, present).find((row) => row.el === origin.el);
    picked.current = null;
    // As in jump: the bar takes its height for that name before the scroll.
    flushSync(() => {
      setOrigin(null);
      if (card) setActive(card.key);
    });
    if (!card) return;
    // From the card, not a page offset: cards above may have grown since.
    window.scrollBy({
      top: origin.el.getBoundingClientRect().top - origin.top,
      behavior: "instant",
    });
    focusHeading(origin.el);
  }

  if (compact) {
    const rows = sectionsWithCurrent(cards.length > 0 ? cards : present.map((def) => ({ ...def, listed: true })), active);
    return (
      <SectionPicker
        className="chart-section-nav is-compact"
        label="Chart sections"
        sections={rows}
        currentKey={active ?? rows[0].key}
        back={origin ? { label: `Back to ${origin.label}`, onBack: goBack } : undefined}
        // Jump once the sheet has let go of scroll and focus.
        onPick={(key) => window.setTimeout(() => jump(key), 60)}
      />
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
              onClick={() => jump(def.key)}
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
