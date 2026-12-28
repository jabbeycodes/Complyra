import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

/** The home list shared by "Select your home" and Event Reports with no home. */
const homes = (count: number) =>
  Array.from({ length: count }, (_, n) => ({
    id: `s${n}`,
    name: `Fixture Home ${n}`,
    program: "Residential",
    address: `${n} Fixture St`,
  }));

describe("MobileHomePicker", () => {
  let dom: JSDOM;
  before(() => {
    dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost/" });
    Object.assign(globalThis, {
      window: dom.window,
      document: dom.window.document,
      HTMLElement: dom.window.HTMLElement,
      IS_REACT_ACT_ENVIRONMENT: true,
    });
  });
  after(() => dom.window.close());

  async function show(count: number, currentId: string | null = null) {
    const { act, createElement } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { default: MobileHomePicker } = await import("./MobileHomePicker");
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const picked: string[] = [];
    await act(async () => {
      root.render(
        createElement(MobileHomePicker, {
          sites: homes(count),
          agencyName: "Fixture Agency",
          currentId,
          onPick: (id: string) => picked.push(id),
        }),
      );
    });
    return { host, picked, act, close: () => act(async () => root.unmount()) };
  }

  it("lists every home, marks the current one and reports the pick", async () => {
    const { host, picked, act, close } = await show(2, "s1");
    const rows = [...host.querySelectorAll("button")];
    assert.equal(rows.length, 2);
    assert.doesNotMatch(rows[0].textContent ?? "", /Current home/);
    assert.match(rows[1].textContent ?? "", /Fixture Home 1.*Current home/);
    await act(async () => rows[0].click());
    assert.deepEqual(picked, ["s0"]);
    assert.equal(host.querySelector('input[type="search"]'), null);
    await close();
  });

  it("offers a search once the list is long", async () => {
    const { host, close } = await show(7);
    assert.ok(host.querySelector('input[type="search"][aria-label="Search homes"]'));
    await close();
  });

  it("with no home at all, says so and who to ask, not that a search failed", async () => {
    const { host, close } = await show(0);
    assert.match(host.textContent ?? "", /No home is linked to your account yet\. Ask your administrator/);
    assert.doesNotMatch(host.textContent ?? "", /match your search/);
    await close();
  });
});
