import { test, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { installDom } from "../features/dashboards/dashboardTestHarness";

let rtl: typeof import("@testing-library/react");
let NavGroup: typeof import("./NavGroup").default;

before(async () => {
  installDom();
  // The shared test page has no address, so it has no session storage of its own.
  const kept = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      clear: () => kept.clear(),
    },
  });
  rtl = await import("@testing-library/react");
  NavGroup = (await import("./NavGroup")).default;
});
beforeEach(() => sessionStorage.clear());
afterEach(() => rtl.cleanup());

function group(over: Partial<Parameters<typeof NavGroup>[0]> = {}) {
  return (
    <NavGroup title="Care" userId="u1" startsOpen page="Overview" holdsPage={false} pages={2} waiting={0} {...over}>
      <button>Training</button>
      <button>Mileage</button>
    </NavGroup>
  );
}
const heading = () => rtl.screen.getByRole("button", { name: /^Care/ });
const shown = () => rtl.screen.queryByRole("button", { name: "Mileage" }) !== null;

test("the heading opens and closes its pages, and says how many are inside", () => {
  rtl.render(group());
  assert.equal(heading().getAttribute("aria-expanded"), "true");
  assert.ok(shown());
  rtl.fireEvent.click(heading());
  assert.equal(heading().getAttribute("aria-expanded"), "false");
  assert.equal(shown(), false);
  assert.match(heading().textContent!, /2 pages/);
  assert.equal(heading().querySelectorAll(".sr-only").length, 0, "the word is there to see, not only to hear");
});

test("a closed group still says work is waiting inside", () => {
  rtl.render(group({ startsOpen: false, waiting: 3 }));
  assert.match(heading().textContent!, /3 waiting/);
  assert.equal(heading().querySelectorAll(".sr-only").length, 0, "a bare 3 reads as three pages");
});

test("a closed group stays closed the next time the menu is drawn", () => {
  const first = rtl.render(group());
  rtl.fireEvent.click(heading());
  first.unmount();
  rtl.render(group());
  assert.equal(shown(), false);
});

test("arriving on a page opens its group; the reader can close it again while there", () => {
  const view = rtl.render(group({ startsOpen: false }));
  assert.equal(shown(), false);
  view.rerender(group({ startsOpen: false, page: "Mileage", holdsPage: true }));
  assert.ok(shown());
  rtl.fireEvent.click(heading());
  view.rerender(group({ startsOpen: false, page: "Mileage", holdsPage: true }));
  assert.equal(shown(), false);
  view.rerender(group({ startsOpen: false, page: "Training", holdsPage: true }));
  assert.ok(shown(), "moving to another page of the group opens it");
});
