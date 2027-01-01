/**
 * A medication that matches an allergy on the chart must never read as a
 * routine dose. Rendered on the on-hand list, the chart MAR and the phone MAR:
 * an unreviewed conflict says "Do not give" and Given asks first; an RN's
 * recorded override says who reviewed it. Also the allergy save's question.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { AllergyConflictError, medicationAllergyAlert } from "../data/medicationAllergy";
import { projectMedInventory } from "../data/medInventory";
import { centralTodayIso } from "../data/menuRecords";
import type { MedInventoryView, SessionUser } from "../data/types";
import type { WorkspaceIndividual } from "./mobile/types";

const TODAY = centralTodayIso();
const ALLERGIES = [{ allergen: "Penicillin", reaction: "Hives", status: "active" as const }];
const REVIEW = { reason: "Prescriber confirmed tolerance", byName: "Nurse One", at: null, allergens: ["Penicillin"] };

function viewOf(id: string, name: string, review: typeof REVIEW | null = null): MedInventoryView {
  const view = projectMedInventory({
    med: {
      id, agencyId: "a", individualId: "ind-1", name, strength: "500 mg", kind: "scheduled", controlled: false,
      pillsPerDay: 1, remainingPills: 30, lastDeliveryOn: null, lastCountdownOn: null,
    },
    inventory: null, deliveries: [], prnDoses: [], doseExceptions: [],
    allergyAlert: medicationAllergyAlert(name, ALLERGIES, review), today: TODAY,
  });
  return { ...view, doseTimes: ["08:00"] };
}

let views: MedInventoryView[] = [];
let marked: Record<string, unknown>[] = [];
const api = new Proxy(
  {
    getMedInventory: async () => views,
    getStaffTrainingProfile: async () => ({ clearedForInRatio: true }),
    markMedDose: async (input: Record<string, unknown>) => void marked.push(input),
  } as Record<string, (input: never) => Promise<unknown>>,
  { get: (target, prop: string) => target[prop] ?? (async () => []) },
);
const session = { userId: "u", agencyId: "a", roleKey: "house_manager", fullName: "Manager One" } as unknown as SessionUser;
const PERSON = {
  id: "ind-1", name: "Person A", site: "Home A", siteId: "s1", profile: { allergies: ALLERGIES },
} as unknown as WorkspaceIndividual;

describe("a medication that matches an allergy never reads as routine", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let DataContext: typeof import("../data/DataProvider").DataContext;
  let MobileMar: typeof import("./mobile/MobileMar").default;
  let MarCard: typeof import("./MarCard").default;
  let MedInventoryCard: typeof import("./medInventory/MedInventoryCard").default;
  let ConfirmDialogHost: typeof import("../components/ConfirmDialog").ConfirmDialogHost;
  let ui: typeof import("./medAllergy");

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const setGlobal = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    for (const name of [
      "HTMLElement", "HTMLCanvasElement", "Element", "Node", "ShadowRoot", "DocumentFragment",
      "HTMLInputElement", "HTMLButtonElement", "HTMLAnchorElement", "HTMLSelectElement",
      "HTMLTextAreaElement", "HTMLFieldSetElement", "HTMLFormElement", "HTMLLabelElement",
      "HTMLOptionElement", "HTMLDataListElement", "MutationObserver", "CustomEvent", "Event",
      "MouseEvent", "KeyboardEvent", "FocusEvent", "NodeFilter", "AbortController", "AbortSignal",
    ]) {
      setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
    }
    setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
    setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const element = dom.window.Element.prototype as unknown as Record<string, unknown>;
    element.getAnimations = () => [];
    // A promise, as current browsers return: an effect must not hand it back.
    element.scrollIntoView = () => Promise.resolve();
    element.checkVisibility = () => true;
    element.showPopover = () => {};
    element.hidePopover = () => {};
    setGlobal("matchMedia", (query: string) => ({
      matches: false, media: query, addEventListener() {}, removeEventListener() {},
    }));
    setGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ({ DataContext } = await import("../data/DataProvider"));
    MedInventoryCard = (await import("./medInventory/MedInventoryCard")).default;
    ({ ConfirmDialogHost } = await import("../components/ConfirmDialog"));
    ui = await import("./medAllergy");
    MobileMar = (await import("./mobile/MobileMar")).default;
    MarCard = (await import("./MarCard")).default;
  });
  after(() => dom.window.close());


  const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
  async function mount(node: import("react").ReactNode) {
    marked = [];
    document.body.replaceChildren();
    const container = document.createElement("div");
    document.body.appendChild(container);
    await React.act(async () => {
      createRoot(container).render(
        <DataContext.Provider value={{ api, session, workspace: null, loading: false, error: "", refresh: async () => {} } as never}>
          {node}
          <ConfirmDialogHost />
        </DataContext.Provider>,
      );
      await settle();
    });
    return container;
  }
  const press = async (name: RegExp) => {
    const button = [...document.querySelectorAll("button")].find((b) => name.test(b.textContent ?? ""));
    assert.ok(button, `button ${name}: ${document.body.textContent}`);
    await React.act(async () => {
      button.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
      await settle();
    });
  };

  it("on hand: says do not give, names the allergy, and leaves other medications alone", async () => {
    views = [viewOf("m1", "Amoxicillin"), viewOf("m2", "Metformin")];
    const [conflict, plain] = (await mount(<MedInventoryCard individualId="ind-1" />)).querySelectorAll("article");
    assert.match(conflict.textContent!, /Do not give: allergy on the chart.*Penicillin \(reaction: Hives\)/);
    assert.match(conflict.textContent!, /call the nurse/);
    assert.doesNotMatch(plain.textContent!, /Do not give/);
  });

  it("an RN's recorded override reads as reviewed, with the reason", async () => {
    views = [viewOf("m1", "Amoxicillin", REVIEW)];
    const text = (await mount(<MedInventoryCard individualId="ind-1" />)).textContent!;
    assert.match(text, /Reviewed by Nurse One: Prescriber confirmed tolerance/);
    assert.doesNotMatch(text, /Do not give/);
  });

  it("chart MAR: the dose is flagged and Given asks before anything is recorded", async () => {
    views = [viewOf("m1", "Amoxicillin")];
    const card = await mount(<MarCard individualId="ind-1" individualName="Person A" profile={PERSON.profile} />);
    assert.match(card.querySelector(".mar-list")!.textContent!, /Do not give: allergy on the chart/);
    assert.match(card.querySelector(".mar-supply")!.textContent!, /Do not give: allergic to Penicillin/);
    await press(/^Given$/);
    assert.equal(marked.length, 0, "one tap records nothing");
    await press(/^Go back$/);
    assert.equal(marked.length, 0);
    await press(/^Given$/);
    await press(/^It was already given$/);
    assert.deepEqual(marked.map((m) => [m.status, m.allergyConfirmed]), [["given", true]]);
  });

  it("phone MAR: flagged on the pass, the row and the dose form, which does not start on Given", async () => {
    views = [viewOf("m1", "Amoxicillin")];
    await mount(<MobileMar api={api as never} session={session} people={[PERSON]} onOpenChart={() => {}} />);
    await press(/Person A/);
    assert.match(document.querySelector(".msh-tl-med")!.textContent!, /Do not give: allergic to Penicillin/);
    await press(/Scheduled time/);
    assert.match(document.querySelector(".msh-med-row")!.textContent!, /Do not give: allergic to Penicillin/);
    await press(/Amoxicillin/);
    const form = document.querySelector("form.msh-form")!;
    assert.match(form.textContent!, /Do not give: allergy on the chart/);
    assert.match(form.textContent!, /Pills affected/, "opens on Held, which asks for a reason");
  });

  it("saving an allergy asks once, saves only when confirmed, and passes other errors on", async () => {
    const conflict = new AllergyConflictError("allergy", [
      { allergen: "Penicillin", reaction: "", basis: "class", matchedOn: "", medicationId: "m1", message: "Amoxicillin matches." },
    ]);
    const saves: (string[] | undefined)[] = [];
    const save = async (ids?: string[]) => {
      saves.push(ids);
      if (!ids) throw conflict;
    };
    assert.equal(await ui.saveCheckingMedications(save, async () => false), false);
    assert.deepEqual(saves, [undefined]);
    assert.equal(await ui.saveCheckingMedications(save, async (ask) => ask.points![0] === conflict.conflicts[0].message), true);
    assert.deepEqual(saves.at(-1), ["m1"]);
    await assert.rejects(ui.saveCheckingMedications(async () => { throw new Error("offline"); }, async () => true), /offline/);
  });
});
