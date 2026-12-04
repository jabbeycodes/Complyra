/**
 * Narrow tables read as one block per row (layout.css). Each cell shows its
 * column's name, taken from the table's own header so no page has to repeat
 * it, and the table roles are written out because `display: grid` on a row
 * would otherwise drop them for screen readers.
 */
const SCROLLERS = ".table-scroll table, .hub-table-scroll:not(.is-matrix) table";
const STRIPS = ".tabs, .hub-tabs-wrap, .chart-section-nav ul";
const SELECTED =
  ".tabs > .selected, .tabs > [aria-selected='true'], .hub-tabs-wrap > .selected, .chart-section-nav [aria-current]";

function set(el: Element, name: string, value: string) {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

/** The text a header cell names its column with: hidden labels do not count. */
function headerText(cell: Element): string {
  const copy = cell.cloneNode(true) as Element;
  copy.querySelectorAll(".sr-only").forEach((node) => node.remove());
  return (copy.textContent ?? "").trim();
}

/** The label a body cell shows when its row is stacked; "" for none. */
export function labelFor(labels: string[], column: number, span: number): string {
  // The first cell is the row's title, and a spanning cell belongs to no column.
  if (column === 0 || span > 1) return "";
  return labels[column] ?? "";
}

export function labelTable(table: HTMLTableElement) {
  const head = table.tHead?.rows;
  // Grouped headers cannot name a single cell, so those keep scrolling.
  if (!head || head.length !== 1) return;
  const cells = Array.from(head[0].cells);
  if (cells.some((cell) => cell.colSpan > 1)) return;
  const labels = cells.map(headerText);
  set(table, "data-stack", "");
  set(table, "role", "table");
  for (const group of [table.tHead, ...Array.from(table.tBodies), table.tFoot]) {
    if (group) set(group, "role", "rowgroup");
  }
  for (const cell of cells) set(cell, "role", "columnheader");
  set(head[0], "role", "row");
  for (const row of [...Array.from(table.tBodies), table.tFoot].flatMap((group) => Array.from(group?.rows ?? []))) {
    set(row, "role", "row");
    let column = 0;
    for (const cell of Array.from(row.cells)) {
      set(cell, "role", cell.tagName === "TH" ? "rowheader" : "cell");
      const label = labelFor(labels, column, cell.colSpan);
      if (label) set(cell, "data-label", label);
      else cell.removeAttribute("data-label");
      column += cell.colSpan;
    }
  }
}

/** Scrolls a one-row tab strip sideways, and only that, to its selected tab. */
export function revealInStrip(tab: HTMLElement) {
  const strip = tab.closest<HTMLElement>(STRIPS);
  if (!strip || strip.scrollWidth <= strip.clientWidth) return;
  const outer = strip.getBoundingClientRect();
  const inner = tab.getBoundingClientRect();
  const edge = 24;
  if (inner.left < outer.left + edge) strip.scrollLeft -= outer.left + edge - inner.left;
  else if (inner.right > outer.right - edge) strip.scrollLeft += inner.right - outer.right + edge;
}

/** Keeps every table labelled and every selected tab in view as pages change. */
export function watchLayout(root: HTMLElement): () => void {
  let frame = 0;
  const run = () => {
    frame = 0;
    root.querySelectorAll<HTMLTableElement>(SCROLLERS).forEach(labelTable);
    root.querySelectorAll<HTMLElement>(SELECTED).forEach(revealInStrip);
  };
  const observer = new MutationObserver(() => {
    if (!frame) frame = requestAnimationFrame(run);
  });
  observer.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["aria-selected", "aria-current"],
  });
  run();
  return () => {
    observer.disconnect();
    if (frame) cancelAnimationFrame(frame);
  };
}
