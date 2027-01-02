/**
 * T167 / F-T121-1 regression (partner QA, test Individual's chart): the
 * allergy editor opened with an Active row that read as "Tree nuts" (the
 * example placeholder of a pre-seeded blank row) while the chart said
 * "No allergies on file". These tests pin:
 *   • the editor opens EMPTY for a chart with no allergies (no rows, no inputs);
 *   • the editor opens with EXACTLY the recorded rows for a chart with allergies;
 *   • saving an untouched editor records nothing (onSave never called);
 *   • a real edit still saves.
 * Test people are generic.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { Allergy } from "../data/planStack";

describe("allergy editor opens with exactly the recorded allergies (T167)", () => {
  let dom: JSDOM;
  let rtl: typeof import("@testing-library/react");
  let React: typeof import("react");
  let AllergyForm: typeof import("./HealthCard").AllergyForm;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", {
      pretendToBeVisual: true,
      url: "https://secure.example/",
    });
    const setGlobal = (name: string, value: unknown) => {
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    };
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    for (const name of [
      "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLSelectElement", "HTMLFormElement",
      "HTMLFieldSetElement", "HTMLLabelElement", "HTMLOptionElement", "Element", "Node", "Text",
      "DocumentFragment", "MutationObserver", "CustomEvent", "Event", "MouseEvent", "KeyboardEvent",
      "FocusEvent", "InputEvent", "SubmitEvent", "NodeFilter", "getComputedStyle",
      "requestAnimationFrame", "cancelAnimationFrame",
    ]) {
      const value = (dom.window as unknown as Record<string, unknown>)[name];
      setGlobal(name, typeof value === "function" && /^[a-z]/.test(name) ? (value as () => void).bind(dom.window) : value);
    }
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    rtl = await import("@testing-library/react");
    React = await import("react");
    ({ AllergyForm } = await import("./HealthCard"));
  });

  after(() => {
    rtl.cleanup();
    dom.window.close();
  });

  function mount(initial: Allergy[]) {
    rtl.cleanup();
    const saves: Allergy[][] = [];
    let cancels = 0;
    const view = rtl.render(
      React.createElement(AllergyForm, {
        initial,
        onSave: async (rows: Allergy[]) => {
          saves.push(rows);
        },
        onCancel: () => {
          cancels += 1;
        },
      }),
    );
    const form = view.getByRole("form", { name: "Edit allergies" }) as HTMLFormElement;
    return { view, form, saves, cancels: () => cancels };
  }

  function allergenInputs(form: HTMLFormElement) {
    return [...form.querySelectorAll<HTMLInputElement>("fieldset.allergy-row input")].filter(
      (_, i) => i % 2 === 0,
    );
  }

  it("opens empty for a chart with no allergies — no row, no example allergen", () => {
    const { form } = mount([]);
    assert.equal(form.querySelectorAll("fieldset.allergy-row").length, 0, "no pre-seeded row");
    assert.equal(form.querySelectorAll("select").length, 0, "no Active status control");
    assert.ok(!form.innerHTML.includes("Tree nuts"), "no example allergen anywhere in the editor");
    assert.match(form.textContent ?? "", /No allergies on file/);
  });

  it("opens with exactly the recorded rows for a chart with allergies", () => {
    const recorded: Allergy[] = [
      { allergen: "Penicillin", reaction: "Hives", status: "active" },
      { allergen: "Latex", reaction: "", status: "resolved" },
    ];
    const { form } = mount(recorded);
    const rows = form.querySelectorAll("fieldset.allergy-row");
    assert.equal(rows.length, 2);
    const inputs = [...form.querySelectorAll<HTMLInputElement>("fieldset.allergy-row input")];
    assert.deepEqual(
      inputs.map((input) => input.value),
      ["Penicillin", "Hives", "Latex", ""],
    );
    assert.deepEqual(
      [...form.querySelectorAll<HTMLSelectElement>("select")].map((s) => s.value),
      // Severity, then status: a severity nobody recorded opens as "Not recorded" (T689).
      ["", "active", "", "resolved"],
    );
  });

  it("saving an untouched empty editor records nothing", async () => {
    const { form, saves, cancels } = mount([]);
    await rtl.act(async () => {
      rtl.fireEvent.submit(form);
    });
    assert.equal(saves.length, 0, "no save call");
    assert.equal(cancels(), 1, "the editor just closes");
  });

  it("saving an untouched editor with recorded allergies records nothing", async () => {
    const { form, saves, cancels } = mount([
      { allergen: "Penicillin", reaction: "Hives", status: "active" },
    ]);
    await rtl.act(async () => {
      rtl.fireEvent.submit(form);
    });
    assert.equal(saves.length, 0);
    assert.equal(cancels(), 1);
  });

  it("an added allergen row is required, and a real edit saves", async () => {
    const { view, form, saves } = mount([]);
    await rtl.act(async () => {
      rtl.fireEvent.click(view.getByRole("button", { name: "Add allergen" }));
    });
    const [input] = allergenInputs(form);
    assert.ok(input, "Add allergen creates a row");
    assert.equal(input.required, true, "allergen is required — a half-filled row is not silently dropped");
    assert.equal(input.placeholder, "", "no example allergen as placeholder");
    await rtl.act(async () => {
      rtl.fireEvent.change(input, { target: { value: "Sulfa" } });
    });
    await rtl.act(async () => {
      rtl.fireEvent.submit(form);
    });
    assert.equal(saves.length, 1);
    assert.deepEqual(saves[0], [{ allergen: "Sulfa", reaction: "", status: "active" }]);
  });
});
