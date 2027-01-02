import { test, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { installDom } from "../features/dashboards/dashboardTestHarness";

/**
 * The phone navigation folds when the reader scrolls down. A chart opened at a
 * section lands on it, then lands again as the cards above it load, and the bar
 * took that second move for the reader's and folded with nobody scrolling.
 */
let act: typeof import("react").act;
let unmount: () => void;
let folded: () => boolean;
let place: typeof import("./scrollPlace");
/** The page: how far down it can go, and where its section is now. */
let end = 0;
let section = 0;
let resized: () => void = () => {};
/** Observing the page also reports its first size, once it is laid out. */
let firstSize = false;

const frame = () => act(() => new Promise<void>((done) => window.requestAnimationFrame(() => done())));
/** Where the page is put, by anyone. The browser reports it once, and only if it moved. */
let moved = false;
function put(top: number) {
  const to = Math.max(0, Math.min(top, end));
  if (to === window.scrollY) return;
  Object.defineProperty(window, "scrollY", { value: to, configurable: true, writable: true });
  moved = true;
}
/** The next frame: the browser reports a move, and the navigation reads it. */
async function settled() {
  if (firstSize) resized();
  firstSize = false;
  if (moved) window.dispatchEvent(new Event("scroll"));
  moved = false;
  await frame();
}
async function read(top: number) {
  put(top);
  await settled();
}
async function cardsLoad(change: () => void) {
  change();
  resized();
  await settled();
}

before(async () => {
  installDom();
  Object.defineProperty(globalThis, "ResizeObserver", {
    configurable: true,
    value: class {
      constructor(report: () => void) {
        resized = report;
      }
      observe() {
        firstSize = true;
      }
      disconnect() {
        resized = () => {};
      }
    },
  });
  window.scrollTo = ((to: ScrollToOptions) => put(to.top ?? 0)) as typeof window.scrollTo;
  Object.defineProperty(document.documentElement, "scrollHeight", { get: () => end + window.innerHeight });
  Object.defineProperty(window.history, "scrollRestoration", { value: "auto", writable: true });
  place = await import("./scrollPlace");
  place.installScrollPlace();
});

beforeEach(async () => {
  end = 9000;
  section = 1500;
  Object.defineProperty(window, "scrollY", { value: 0, configurable: true, writable: true });
  moved = false;
  firstSize = false;
  const react = await import("react");
  act = react.act;
  const { render } = await import("@testing-library/react");
  const { useScrollCollapse } = await import("../features/mobile/useScrollCollapse");
  let collapsed = false;
  const Bar = () => {
    collapsed = useScrollCollapse().collapsed;
    return null;
  };
  ({ unmount } = render(<Bar />));
  folded = () => collapsed;
  // The reader's first small scroll: the navigation knows where the page is.
  await read(5);
});
afterEach(() => {
  window.dispatchEvent(new Event("click"));
  unmount();
});

const land = async () => {
  place.landOnSection(() => ({ scrollIntoView: () => put(section) }) as unknown as Element);
  await settled();
};

test("a landing, and landing again as cards load above, leaves the navigation open", async () => {
  await land();
  assert.equal(window.scrollY, 1500);
  assert.equal(folded(), false, "the first landing");
  await cardsLoad(() => (section = 4500));
  assert.equal(window.scrollY, 4500, "still on the section");
  assert.equal(folded(), false, "the second landing");
});

test("the reader's first scroll after a landing folds it, also when a card loaded below", async () => {
  await land();
  await cardsLoad(() => (end += 3000));
  assert.equal(window.scrollY, 1500, "the page grew and did not move");
  await read(1800);
  assert.equal(folded(), true);
  await read(1600);
  assert.equal(folded(), false, "and a scroll up brings it back");
});

test("Back to a page whose rows arrive slowly leaves the navigation open", async () => {
  await read(3000);
  await read(2500);
  assert.equal(folded(), false);
  end = 400;
  put(0);
  window.dispatchEvent(new Event("popstate"));
  await settled();
  assert.equal(window.scrollY, 400, "as far as the short page goes");
  await cardsLoad(() => (end = 9000));
  assert.equal(window.scrollY, 2500, "the place it was left at");
  assert.equal(folded(), false);
});

test("a landing further up brings a folded navigation back, as it did", async () => {
  await read(3000);
  assert.equal(folded(), true);
  await land();
  assert.equal(window.scrollY, 1500);
  assert.equal(folded(), false);
});
