import { test } from "node:test";
import assert from "node:assert/strict";
import {
  installScrollPlace,
  keyEntries,
  landOnSection,
  movedByPerson,
  openAtSection,
  readPlaces,
  rememberPlace,
  returningToPlace,
  stateEntryKey,
  watchOpenedByLink,
} from "./scrollPlace";

test("T727: a place is kept per entry, newest last, and the oldest drop off", () => {
  const places = new Map<string, number>();
  for (let i = 0; i < 70; i += 1) rememberPlace(places, `entry-${i}`, i);
  assert.equal(places.size, 60);
  assert.equal(places.has("entry-9"), false);
  rememberPlace(places, "entry-10", 480.6);
  assert.equal([...places.keys()].at(-1), "entry-10");
  assert.equal(places.get("entry-10"), 481);
  rememberPlace(places, "entry-10", -30);
  assert.equal(places.get("entry-10"), 0, "a rubber-band overscroll is the top");
});

test("T727: places survive a reload and unreadable storage counts as none", () => {
  const places = new Map([["a", 500], ["b", 0]]);
  assert.deepEqual(readPlaces(JSON.stringify([...places])), places);
  for (const bad of [null, "", "{", "{}", '[["a"],["b","x"],3]']) assert.equal(readPlaces(bad).size, 0);
});

test("T727: without the Navigation API, each visit to a screen is its own entry", () => {
  let made = 0;
  // The part of History this uses, with one entry per push.
  const entries: unknown[] = [{ mobileView: "home" }];
  const history = {
    get state() {
      return entries.at(-1);
    },
    pushState: (state: unknown) => void entries.push(state),
    replaceState: (state: unknown) => void entries.splice(-1, 1, state),
  } as unknown as History;
  keyEntries(history, () => `k${(made += 1)}`);
  const key = () => stateEntryKey("#/overview", history.state);
  const home = key();
  history.pushState({ mobileView: "tasks" }, "");
  history.pushState({ mobileView: "home" }, "");
  assert.notEqual(key(), home, "Home opened again is not the Home that was left");
  const again = key();
  history.replaceState(null, "", "#/scheduling");
  assert.equal(key(), again, "an address rewritten in place keeps its place");
  assert.equal(stateEntryKey("#/overview", null), "#/overview");
});

test("T727: only a move the app or a shorter page did not make counts as the person's", () => {
  assert.equal(movedByPerson(500, 500, 900), false, "where the app put it");
  assert.equal(movedByPerson(14, 500, 14), false, "the rows are gone while they load again");
  assert.equal(movedByPerson(300, 500, 900), true, "scrolled up");
  assert.equal(movedByPerson(12, 0, 14), true, "scrolled down a page still loading");
});

test("T727: a followed link opens a new screen; Back and Forward return to one", () => {
  const navigation = new EventTarget();
  const openedByLink = watchOpenedByLink({} as History, navigation);
  const move = (navigationType: string) =>
    navigation.dispatchEvent(Object.assign(new Event("currententrychange"), { navigationType }));
  move("push");
  assert.equal(openedByLink(), true, "a link");
  move("traverse");
  assert.equal(openedByLink(), false, "Back, straight after a link");
  move("push");
  move("replace");
  assert.equal(openedByLink(), false, "an address rewritten in place");
});

test("T727: without the Navigation API, a link's entry is new once and a return after that", () => {
  let made = 0;
  let state: unknown = { mobileView: "home" };
  const history = {
    get state() {
      return state;
    },
    pushState: (next: unknown) => void (state = next),
    replaceState: (next: unknown) => void (state = next),
  } as unknown as History;
  keyEntries(history, () => `k${(made += 1)}`);
  const openedByLink = watchOpenedByLink(history, undefined);
  const home = state;
  assert.equal(openedByLink(), false, "the entry the page arrived on");
  // The browser makes a link's entry itself, with no state.
  state = null;
  assert.equal(openedByLink(), true);
  const linked = state;
  assert.notEqual(stateEntryKey("#/a", linked), stateEntryKey("#/a", home));
  state = home;
  assert.equal(openedByLink(), false, "Back");
  state = linked;
  assert.equal(openedByLink(), false, "Forward to the link's screen");
});

/** A page Back has just returned to, still kept at its place. MAR is at 4000. */
function returnedPage(t: { after: (fn: () => void) => void }) {
  const page = Object.assign(new EventTarget(), {
    scrollY: 0,
    innerHeight: 900,
    history: { scrollRestoration: "auto" },
    navigation: Object.assign(new EventTarget(), { currentEntry: { key: "chart" } }),
    scrollTo: ({ top }: { top: number }) => void (page.scrollY = top),
  });
  const mar = { scrollIntoView: () => void (page.scrollY = 4000) };
  const fakes: Record<string, unknown> = {
    window: page,
    document: Object.assign(new EventTarget(), {
      documentElement: { style: {}, scrollHeight: 20000 },
      body: {},
      getElementById: (id: string) => (id === "chart-mar" ? mar : null),
    }),
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
  };
  for (const [name, value] of Object.entries(fakes)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => {
      if (before) Object.defineProperty(globalThis, name, before);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  // Runs before the globals go back: the hold is the module's own.
  const letGo = () => page.dispatchEvent(new Event("click"));
  installScrollPlace();
  page.dispatchEvent(new Event("popstate"));
  assert.equal(returningToPlace(), true);
  return { page, letGo };
}

test("T817: a jump the reader asked for wins over the place Back returned to", (t) => {
  const { page, letGo } = returnedPage(t);
  const released: number[] = [];
  landOnSection("chart-mar", (top) => released.push(top));
  assert.equal(page.scrollY, 4000, "the page is on the section");
  assert.equal(returningToPlace(), false, "and no longer kept at the old place");
  letGo();
  assert.deepEqual(released, [4000], "the caller hears where it landed, once");
});

test("T817: a section in the address does not move a page Back returned to", (t) => {
  const { page, letGo } = returnedPage(t);
  openAtSection("chart-mar");
  assert.equal(page.scrollY, 0);
  assert.equal(returningToPlace(), true);
  letGo();
  openAtSection("chart-mar");
  assert.equal(page.scrollY, 4000, "opened, not returned to: the section wins");
  letGo();
});

test("T837: a screen that closes after Back took over does not disturb the returned place", (t) => {
  const { page, letGo } = returnedPage(t);
  letGo();
  const leaveChart = landOnSection("chart-mar");
  page.dispatchEvent(new Event("popstate"));
  const { style } = document.documentElement;
  assert.equal(style.overflowAnchor, "none", "the browser does not move the page while rows arrive");
  leaveChart();
  assert.equal(style.overflowAnchor, "none");
  assert.equal(returningToPlace(), true);
  letGo();
  assert.equal(style.overflowAnchor, "", "handed back");
});
