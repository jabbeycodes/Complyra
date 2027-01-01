import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { Appointment } from "../../data/appointments";
import type { ConsultationForm, SaveConsultationFormInput } from "../../data/consultationForms";
import type { SessionUser } from "../../data/types";

/**
 * The fillable packet, rendered: a new form opens with the appointment's
 * reason, lists what signing still needs, saves a draft, and a signed form
 * opens read-only with no sign button.
 */
const appointment: Appointment = {
  id: "appt-1",
  agencyId: "a1",
  individualId: "i1",
  startsOn: "2026-11-30",
  startTime: "09:30",
  endTime: "10:15",
  timezone: "America/Chicago",
  consultant: "Dr. Priya Shah",
  specialty: "Neurology",
  reason: "Seizure follow-up",
  visitAddress: "",
  createdBy: "u1",
  createdByName: "Cameron Price",
  createdAt: "2026-11-10T14:00:00.000Z",
  updatedBy: "",
  updatedByName: "",
  updatedAt: "2026-11-10T14:00:00.000Z",
  deletedBy: "",
  deletedByName: "",
  deletedAt: null,
  completedBy: "",
  completedByName: "",
  completedAt: null,
  visitComments: "",
  consultationFileId: null,
};

const SIGNED: ConsultationForm = {
  id: "cf-1",
  agencyId: "a1",
  individualId: "i1",
  appointmentId: "appt-1",
  reasonForVisit: "Seizure follow-up",
  findings: "Stable.",
  ordersAndChanges: "",
  medicationChanges: "",
  comments: "",
  followUpRequired: false,
  followUpDate: null,
  followUpDetails: "",
  providerName: "Dr. Priya Shah",
  providerSignature: null,
  signedOn: "2026-11-30",
  status: "signed",
  filledBy: "u2",
  filledByName: "Dee Staff",
  signedBy: "u2",
  signedByName: "Dee Staff",
  signedAt: "2026-11-30T16:00:00.000Z",
  createdAt: "2026-11-30T15:00:00.000Z",
  updatedByName: "Dee Staff",
  updatedAt: "2026-11-30T16:00:00.000Z",
};

describe("fillable consultation packet (rendered)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let DataContext: typeof import("../../data/DataProvider").DataContext;
  let Panel: typeof import("./ConsultationFormPanel").default;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const setGlobal = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    setGlobal("HTMLElement", dom.window.HTMLElement);
    setGlobal("HTMLFieldSetElement", dom.window.HTMLFieldSetElement);
    setGlobal("HTMLButtonElement", dom.window.HTMLButtonElement);
    setGlobal("HTMLInputElement", dom.window.HTMLInputElement);
    setGlobal("HTMLCanvasElement", dom.window.HTMLCanvasElement);
    setGlobal("Element", dom.window.Element);
    setGlobal("Node", dom.window.Node);
    setGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ({ DataContext } = await import("../../data/DataProvider"));
    Panel = (await import("./ConsultationFormPanel")).default;
  });

  after(() => dom.window.close());

  const session = {
    userId: "u2",
    agencyId: "a1",
    roleKey: "dsp",
    fullName: "Dee Staff",
    mustChangePassword: true, // skip the rules-store read; agency defaults apply
  } as unknown as SessionUser;

  async function mount(saved: ConsultationForm | null) {
    const saves: SaveConsultationFormInput[] = [];
    const api = {
      getConsultationForm: async () => saved,
      saveConsultationForm: async (input: SaveConsultationFormInput) => {
        saves.push(input);
        return { ...SIGNED, ...input, status: input.status } as ConsultationForm;
      },
    };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(
        React.createElement(
          DataContext.Provider,
          { value: { api, session, workspace: null } as never },
          React.createElement(Panel, {
            appointment,
            individualName: "Ellis Hart",
            canFill: true,
            buildPacketFile: async () => new File(["%PDF"], "packet.pdf"),
            onComplete: async () => {},
            onClose: () => {},
          }),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    return { container, root, saves };
  }

  const button = (container: HTMLElement, text: string) =>
    [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) as
      | HTMLButtonElement
      | undefined;

  it("opens a new form with the appointment's reason and what signing still needs", async () => {
    const { container, root, saves } = await mount(null);
    const reason = container.querySelector("textarea") as HTMLTextAreaElement;
    assert.equal(reason.value, "Seizure follow-up");
    assert.match(container.textContent ?? "", /Before signing, add: findings, whether follow-up is needed/);
    assert.equal(button(container, "Sign and save to chart")?.disabled, true);
    await React.act(async () => {
      button(container, "Save draft")!.click();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    assert.equal(saves.length, 1);
    assert.equal(saves[0].status, "draft");
    assert.equal(saves[0].reasonForVisit, "Seizure follow-up");
    assert.match(container.textContent ?? "", /Draft saved/);
    root.unmount();
  });

  it("opens a signed form read-only, with no way to sign again", async () => {
    const { container, root } = await mount(SIGNED);
    assert.equal(button(container, "Sign and save to chart"), undefined);
    assert.equal(button(container, "Save draft"), undefined);
    assert.ok(button(container, "Print filled"));
    const findings = container.querySelectorAll("textarea")[1] as HTMLTextAreaElement;
    assert.equal(findings.readOnly, true);
    assert.match(container.textContent ?? "", /sign-off recorded by Dee Staff/);
    root.unmount();
  });

  it("says beside its buttons what became of the filled packet", async () => {
    dom.window.HTMLAnchorElement.prototype.click = () => {};
    URL.createObjectURL = () => "blob:packet";
    URL.revokeObjectURL = () => {};
    Object.defineProperty(navigator, "pdfViewerEnabled", { value: true, configurable: true });
    dom.window.open = () => null;
    const { container, root } = await mount(SIGNED);
    const press = (text: string) =>
      React.act(async () => {
        button(container, text)!.click();
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
    const lines = () =>
      [...container.querySelectorAll('[role="status"], [role="alert"]')].map((el) => [
        Boolean(el.closest(".chart-actions")),
        el.getAttribute("role"),
        el.textContent,
      ]);
    await press("Download filled");
    assert.deepEqual(lines(), [[true, "status", "Downloaded."]]);
    await press("Print filled");
    assert.equal(lines().length, 1, "a blocked print is said once, and replaces the last result");
    assert.deepEqual(lines()[0].slice(0, 2), [true, "alert"]);
    assert.match(String(lines()[0][2]), /^Nothing was printed\. Your browser blocked the print page\./);
    root.unmount();
  });
});
