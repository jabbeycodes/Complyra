import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

/**
 * Starting an order from the Medication orders page. The page listed orders
 * but had no way to begin one. An RN now picks the Individual there and the
 * chart opens with its own order form already open: one form, one role rule.
 * Every other seat keeps the page read-only, and the section name that opens
 * the form gives nobody a form the chart itself would not.
 */
describe("New order from the Medication orders page", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let DataContext: typeof import("../../data/DataProvider").DataContext;
  let Page: typeof import("./MedicationOrdersPage").default;
  let Card: typeof import("./MedicationOrdersCard").default;
  let localApi: typeof import("../../data/localApi");
  let seed: typeof import("../../data/seed");
  let types: typeof import("../../data/types");

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const setGlobal = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    for (const name of [
      "HTMLElement", "HTMLInputElement", "HTMLSelectElement", "HTMLTextAreaElement",
      "HTMLFieldSetElement", "Element", "Node",
    ]) setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
    setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ({ DataContext } = await import("../../data/DataProvider"));
    Page = (await import("./MedicationOrdersPage")).default;
    Card = (await import("./MedicationOrdersCard")).default;
    localApi = await import("../../data/localApi");
    seed = await import("../../data/seed");
    types = await import("../../data/types");
  });

  after(() => dom.window.close());

  /** The nurse's own API and people; `roleKey` changes only the seat on screen. */
  async function setup(roleKey = "nurse") {
    const api = new localApi.LocalApi(
      new localApi.MemoryStore(structuredClone(seed.createEvergreenSeed())),
    );
    const nurse = await api.signIn({
      agencyCode: seed.DEMO_AGENCY_CODE,
      username: seed.DEMO_NURSE_USERNAME,
      password: types.DEMO_PASSWORD,
    });
    const workspace = await api.loadWorkspace(nurse);
    return { api, workspace, session: { ...nurse, roleKey } };
  }

  async function mount(on: Awaited<ReturnType<typeof setup>>, element: import("react").ReactElement) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(
        React.createElement(
          DataContext.Provider,
          { value: { ...on, loading: false, error: "", refresh: async () => {} } as never },
          element,
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    return {
      container,
      unmount: async () => {
        await React.act(async () => root.unmount());
        container.remove();
      },
    };
  }

  const button = (container: HTMLElement, label: string) =>
    [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);

  const press = (el: HTMLElement | undefined) => {
    assert.ok(el, "button present");
    return React.act(async () => el.click());
  };

  async function mountPage(roleKey?: string) {
    const on = await setup(roleKey);
    const opened: unknown[][] = [];
    const view = await mount(
      on,
      React.createElement(Page, {
        individuals: on.workspace.individuals,
        onOpenPerson: (...args: unknown[]) => void opened.push(args),
      }),
    );
    return { ...view, opened, on };
  }

  it("an RN picks the Individual and that chart opens on the new order form", async () => {
    const { container, opened, on, unmount } = await mountPage();
    await press(button(container, "New order"));
    const picker = container.querySelector("select")!;
    assert.equal(picker.labels?.[0]?.firstChild?.textContent?.trim(), "Individual");
    assert.ok(document.activeElement === picker, "the picker takes focus");
    assert.equal(picker.options.length, on.workspace.individuals.length + 1);

    const person = on.workspace.individuals.find((row) => row.name === "Ellis Hart")!;
    await React.act(async () => {
      picker.value = person.id;
      picker.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
    await press(button(container, "Open order form"));
    assert.deepEqual(opened, [[{ individualId: person.id }, "chart-new-med-order"]]);
    await unmount();
  });

  it("opens no chart until an Individual is chosen, and Cancel puts the button back", async () => {
    const { container, opened, unmount } = await mountPage();
    await press(button(container, "New order"));
    await press(button(container, "Open order form"));
    assert.deepEqual(opened, []);
    await press(button(container, "Cancel"));
    assert.ok(!container.querySelector("select"), "no select on screen");
    assert.ok(document.activeElement === button(container, "New order"), "focus returns to New order");
    await unmount();
  });

  for (const roleKey of ["administrator", "program_manager", "house_manager", "auditor"]) {
    it(`${roleKey} reads the page and is offered no New order`, async () => {
      const { container, unmount } = await mountPage(roleKey);
      assert.match(container.textContent ?? "", /Draft orders awaiting RN activation/);
      assert.ok(!button(container, "New order"), "no New order button");
      await unmount();
    });
  }

  it("a DSP gets neither the page nor New order", async () => {
    const { container, unmount } = await mountPage("dsp");
    assert.match(container.textContent ?? "", /don't have access to medication orders/);
    assert.ok(!button(container, "New order"), "no New order button");
    await unmount();
  });

  async function mountCard(roleKey?: string) {
    const on = await setup(roleKey);
    const person = on.workspace.individuals.find((row) => row.name === "Ellis Hart")!;
    return mount(on, React.createElement(Card, { individualId: person.id, startNew: true }));
  }

  it("the chart's own form is open, in its first field, when the RN arrives", async () => {
    const { container, unmount } = await mountCard();
    const form = container.querySelector('form[aria-label="New medication order"]');
    assert.ok(form, "the order form is open");
    assert.ok(document.activeElement === form.querySelector("input"), "the first field has focus");
    assert.ok(container.querySelector("#chart-new-med-order"), "the section the address names is there");
    await unmount();
  });

  for (const roleKey of ["dsp", "administrator", "program_manager", "house_manager", "auditor"]) {
    it(`the same link opens no order form for ${roleKey}`, async () => {
      const { container, unmount } = await mountCard(roleKey);
      assert.ok(!container.querySelector("form"), "no form on screen");
      assert.ok(!button(container, "New order"), "no New order button");
      await unmount();
    });
  }
});
