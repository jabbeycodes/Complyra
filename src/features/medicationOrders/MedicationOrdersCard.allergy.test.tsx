import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { Allergy } from "../../data/planStack";

/**
 * T94 — the rendered half of the medication-order allergy gate, on the real
 * LocalApi: typing a drug that matches an active chart allergy shows an
 * alert (shield icon + words naming the drug and the allergy) and the save
 * stays disabled until the warning is acknowledged; a matching draft shows
 * the warning on its card and activation needs an override reason; every
 * draft has a Discard path behind a confirmation step.
 */

const ALLERGIES: Allergy[] = [{ allergen: "Amoxicillin", reaction: "Hives", status: "active" }];

describe("MedicationOrdersCard allergy gate (rendered)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let DataContext: typeof import("../../data/DataProvider").DataContext;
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
    setGlobal("HTMLElement", dom.window.HTMLElement);
    setGlobal("HTMLInputElement", dom.window.HTMLInputElement);
    setGlobal("HTMLTextAreaElement", dom.window.HTMLTextAreaElement);
    setGlobal("HTMLFieldSetElement", dom.window.HTMLFieldSetElement);
    setGlobal("Element", dom.window.Element);
    setGlobal("Node", dom.window.Node);
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ({ DataContext } = await import("../../data/DataProvider"));
    Card = (await import("./MedicationOrdersCard")).default;
    localApi = await import("../../data/localApi");
    seed = await import("../../data/seed");
    types = await import("../../data/types");
  });

  after(() => dom.window.close());

  async function setup() {
    const api = new localApi.LocalApi(
      new localApi.MemoryStore(structuredClone(seed.createEvergreenSeed())),
    );
    const session = await api.signIn({
      agencyCode: seed.DEMO_AGENCY_CODE,
      username: seed.DEMO_NURSE_USERNAME,
      password: types.DEMO_PASSWORD,
    });
    const workspace = await api.loadWorkspace(session);
    const person = workspace.individuals.find((p) => p.name === "Ellis Hart")!;
    await api.updateIndividualAllergies(person.id, ALLERGIES);
    return { api, session, person };
  }

  async function mount(setupResult: Awaited<ReturnType<typeof setup>>) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(
        React.createElement(
          DataContext.Provider,
          {
            value: {
              api: setupResult.api,
              session: setupResult.session,
              workspace: null,
              loading: false,
              loadStalled: false,
              error: "",
              usingHostedBackend: false,
              signIn: async () => {},
              changePassword: async () => {},
              signOut: async () => {},
              refresh: async () => {},
            } as never,
          },
          React.createElement(Card, { individualId: setupResult.person.id, allergies: ALLERGIES }),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    return { container, root };
  }

  const settle = () =>
    React.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

  function button(container: HTMLElement, label: string | RegExp) {
    return [...container.querySelectorAll("button")].find((b) =>
      typeof label === "string" ? b.textContent?.trim() === label : label.test(b.textContent ?? ""),
    ) as HTMLButtonElement | undefined;
  }

  async function click(el: Element | undefined) {
    assert.ok(el, "element present");
    await React.act(async () => {
      (el as HTMLElement).dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    });
    await settle();
  }

  async function type(el: Element | null | undefined, value: string) {
    assert.ok(el, "field present");
    const proto =
      el instanceof dom.window.HTMLTextAreaElement
        ? dom.window.HTMLTextAreaElement.prototype
        : dom.window.HTMLInputElement.prototype;
    await React.act(async () => {
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
      el.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
  }

  it("typing a drug that matches an active allergy shows an unmissable warning; save needs acknowledgment", async () => {
    const ctx = await setup();
    const { container, root } = await mount(ctx);
    await click(button(container, /New order/));
    const name = container.querySelector("form input") as HTMLInputElement;
    await type(name, "Metformin");
    assert.equal(container.querySelector(".med-allergy-alert"), null, "no noise for a non-match");

    await type(name, "Amoxicillin");
    const alert = container.querySelector('.med-allergy-alert[role="alert"]');
    assert.ok(alert, "alert shown");
    assert.ok(alert.querySelector("svg"), "icon present (never colour alone)");
    assert.match(alert.textContent ?? "", /Allergy warning/);
    assert.match(alert.textContent ?? "", /Amoxicillin matches the recorded allergy to Amoxicillin \(reaction: Hives\)/);
    const save = button(container, "Create draft order");
    assert.ok(save?.disabled, "save disabled until the warning is acknowledged");
    const ack = container.querySelector('.med-allergy-entry input[type="checkbox"]') as HTMLInputElement;
    await click(ack);
    assert.equal(button(container, "Create draft order")?.disabled, false);
    await React.act(async () => root.unmount());
    container.remove();
  });

  it("a matching draft shows the warning; activation needs an override reason; Discard is available", async () => {
    const ctx = await setup();
    await ctx.api.createMedicationOrder({
      individualId: ctx.person.id,
      medicationName: "Amoxicillin",
      dose: "500 mg",
      route: "By mouth",
      schedule: "BID",
      scheduleTimes: ["08:00", "20:00"],
      prescriberName: "Dr. Prescriber",
      reason: "Infection",
      allergyWarningAcknowledged: true,
      // D61: a script on file, so this case exercises the allergy rule only.
      prescriptionFile: new File(["%PDF-1.4"], "amoxicillin-script.pdf", { type: "application/pdf" }),
    });
    const { container, root } = await mount(ctx);
    const card = [...container.querySelectorAll("article")].find((a) =>
      a.textContent?.includes("Amoxicillin"),
    )!;
    assert.ok(card.querySelector(".med-allergy-alert"), "draft card carries the allergy warning");
    assert.ok(button(card, /Discard draft/), "Discard path exists on the draft");

    await click(button(card, "Activate"));
    const confirm = button(container, "Activate over allergy warning");
    assert.ok(confirm, "activation is labelled as an override");
    await type(container.querySelector('input[type="number"]'), "20");
    assert.ok(button(container, "Activate over allergy warning")?.disabled, "no reason, no activation");
    await type(container.querySelector(".med-allergy-entry textarea"), "Prescriber confirmed prior tolerance");
    assert.equal(button(container, "Activate over allergy warning")?.disabled, false);
    await React.act(async () => root.unmount());
    container.remove();
  });

  it("D61: a draft without a script cannot be activated until the script is chosen; the refusal names what is missing", async () => {
    const ctx = await setup();
    await ctx.api.createMedicationOrder({
      individualId: ctx.person.id,
      medicationName: "Metformin",
      dose: "500 mg",
      route: "By mouth",
      schedule: "BID",
      scheduleTimes: ["08:00"],
      prescriberName: "Dr. Prescriber",
      reason: "Glucose",
    });
    const { container, root } = await mount(ctx);
    const card = [...container.querySelectorAll("article")].find((a) =>
      a.textContent?.includes("Metformin"),
    )!;
    assert.match(card.textContent ?? "", /No script on file/);
    assert.match(card.textContent ?? "", /Waiting for the prescription \(script\)/);
    await click(button(card, "Activate"));
    assert.match(
      container.textContent ?? "",
      /This order cannot be activated yet: the prescription \(script\) for Metformin has not been uploaded/,
    );
    await type(container.querySelector('input[type="number"]'), "20");
    assert.ok(button(container, "Confirm activation")?.disabled, "no script, no activation");
    const fileInput = container.querySelector('.med-allergy-entry input[type="file"]') as HTMLInputElement;
    assert.ok(fileInput, "the script can be uploaded right in the activation step");
    const script = new dom.window.File(["%PDF-1.4"], "metformin-script.pdf", { type: "application/pdf" });
    await React.act(async () => {
      Object.defineProperty(fileInput, "files", { value: [script], configurable: true });
      fileInput.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
    assert.equal(button(container, "Confirm activation")?.disabled, false);
    await React.act(async () => root.unmount());
    container.remove();
  });

  it("D61: a Program Manager sees orders but no New order / Activate / Edit / Discard", async () => {
    const ctx = await setup();
    await ctx.api.createMedicationOrder({
      individualId: ctx.person.id,
      medicationName: "Metformin",
      dose: "500 mg",
      route: "By mouth",
      schedule: "BID",
      scheduleTimes: ["08:00"],
      prescriberName: "Dr. Prescriber",
      reason: "Glucose",
    });
    const pmSession = { ...ctx.session, roleKey: "program_manager" };
    const { container, root } = await mount({ ...ctx, session: pmSession });
    assert.match(container.textContent ?? "", /Metformin/);
    for (const label of [/New order/, /^Activate$/, /^Edit$/, /Discard draft/, /Upload script/]) {
      assert.equal(button(container, label), undefined, `no ${label} for a non-RN seat`);
    }
    await React.act(async () => root.unmount());
    container.remove();
  });

  it("discarding a draft asks for confirmation, then shows it as a discarded draft off the MAR", async () => {
    const ctx = await setup();
    const draft = await ctx.api.createMedicationOrder({
      individualId: ctx.person.id,
      medicationName: "Metformin",
      dose: "500 mg",
      route: "By mouth",
      schedule: "BID",
      scheduleTimes: ["08:00"],
      prescriberName: "Dr. Prescriber",
      reason: "Glucose",
    });
    const { container, root } = await mount(ctx);
    await click(button(container, /Discard draft/));
    assert.match(container.textContent ?? "", /Discard this draft order for Metformin\? It will never reach the MAR/);
    assert.ok(button(container, "Keep draft"), "a way back out");
    await click(button(container, "Confirm discard"));
    await settle();
    assert.match(container.textContent ?? "", /Discarded draft/);
    assert.match(container.textContent ?? "", /never reached the MAR/);
    assert.equal(button(container, "Activate"), undefined, "no Activate on a discarded order");
    const [stored] = (await ctx.api.listMedicationOrders(ctx.person.id)).filter((o) => o.id === draft.id);
    assert.equal(stored.status, "discarded");
    await React.act(async () => root.unmount());
    container.remove();
  });
});
