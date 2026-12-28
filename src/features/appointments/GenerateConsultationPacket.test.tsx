import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { Appointment } from "../../data/appointments";
import type { SessionUser } from "../../data/types";
import type { WorkspaceView } from "../../data/localApi";
import type { PrintOutcome } from "../../data/openFile";

/**
 * X10 (live test of the hosted app): "Generate consultation packet" was a
 * visual no-op — no file appeared and nothing on screen said whether it
 * worked. These tests pin the repaired behaviour:
 * - clicking it runs the real packet builder and hands the PDF to the
 *   download path, on an anchor that is attached to the document (a
 *   detached anchor's click is ignored by some browsers);
 * - a line beside the buttons says what happened, in the words every other
 *   printable uses (printableDoneMessage);
 * - a failure, or a print page the browser blocked, is said there once,
 *   never as a success and never in a banner far up the page.
 */

const appointment: Appointment = {
  id: "appt-1",
  agencyId: "a1",
  individualId: "i1",
  startsOn: "2026-11-30",
  startTime: "09:30",
  endTime: "10:15",
  timezone: "America/Chicago",
  consultant: "The neurologist",
  specialty: "Neurology",
  reason: "Seizure follow-up",
  visitAddress: "",
  createdBy: "u1",
  createdByName: "The house manager",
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

describe("Generate consultation packet (X10)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let AppointmentActions: typeof import("./appointmentUi").AppointmentActions;
  let generateConsultationPacket: typeof import("./generateConsultationPacket").generateConsultationPacket;
  let emptyProfile: typeof import("../../data/planStack").emptyProfile;
  const clicks: { download: string; connected: boolean; href: string }[] = [];

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", {
      pretendToBeVisual: true,
      url: "https://app.test/",
    });
    const setGlobal = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    for (const name of [
      "HTMLElement",
      "HTMLCanvasElement",
      "Element",
      "Node",
      "ShadowRoot",
      "DocumentFragment",
      "HTMLInputElement",
      "HTMLButtonElement",
      "HTMLAnchorElement",
      "HTMLSelectElement",
      "HTMLTextAreaElement",
      "HTMLFieldSetElement",
      "MutationObserver",
      "CustomEvent",
      "Event",
      "MouseEvent",
      "KeyboardEvent",
      "FocusEvent",
      "NodeFilter",
    ]) {
      setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
    }
    setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
    setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    setGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const win = dom.window as unknown as {
      HTMLElement: { prototype: Record<string, unknown> };
      Element: { prototype: Record<string, unknown> };
      HTMLAnchorElement: { prototype: { click: () => void } };
    };
    win.HTMLElement.prototype.showPopover = function () {};
    win.HTMLElement.prototype.hidePopover = function () {};
    win.Element.prototype.getAnimations = () => [];
    win.Element.prototype.scrollIntoView = function () {};
    win.Element.prototype.checkVisibility = () => true;
    win.Element.prototype.getClientRects = () => [];
    dom.window.document.elementFromPoint = () => null;
    dom.window.document.elementsFromPoint = () => [];
    // The download path: record what the browser would be asked to save.
    win.HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      clicks.push({ download: this.download, connected: this.isConnected, href: this.href });
    };
    URL.createObjectURL = () => "blob:https://app.test/packet";
    URL.revokeObjectURL = () => {};

    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ({ AppointmentActions } = await import("./appointmentUi"));
    ({ generateConsultationPacket } = await import("./generateConsultationPacket"));
    ({ emptyProfile } = await import("../../data/planStack"));
  });

  after(() => dom.window.close());
  beforeEach(() => {
    clicks.length = 0;
  });

  const settle = () => new Promise((resolve) => setTimeout(resolve, 40));

  async function mount(onGenerate: (a: Appointment, mode: "download" | "print") => Promise<PrintOutcome>) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(
        <AppointmentActions
          appointment={appointment}
          canManage={false}
          canComplete={false}
          onGenerate={onGenerate}
          onComplete={async () => {}}
          onOpenFile={async () => {}}
        />,
      );
      await settle();
    });
    const named = (text: string) =>
      [...container.querySelectorAll("button")].find((b) => b.textContent?.includes(text)) as HTMLButtonElement;
    /** The result lines beside the buttons, as "role: words". */
    const lines = () =>
      [...container.querySelectorAll(".chart-actions .print-download-note")].map(
        (line) => `${line.getAttribute("role")}: ${line.textContent}`,
      );
    return { container, root, lines, button: named("Generate consultation packet"), print: named("Print packet") };
  }

  async function unmount(root: { unmount: () => void }, container: Element) {
    await React.act(async () => {
      root.unmount();
    });
    container.remove();
  }

  /** The real packet path, over a small fixture. */
  function realGenerate(recorded: string[]) {
    const session = {
      userId: "u1",
      agencyId: "a1",
      agencyName: "The agency",
      fullName: "The house manager",
      roleKey: "house_manager",
    } as unknown as SessionUser;
    const workspace = {
      sites: [{ id: "s1", program: "Residential services" }],
      branding: { logoUrl: null },
    } as unknown as WorkspaceView;
    const profile = emptyProfile({
      id: "i1",
      agencyId: "a1",
      siteId: "s1",
      fullName: "Individual A",
      dateOfBirth: "1984-03-12",
    });
    return (a: Appointment, mode: "download" | "print") =>
      generateConsultationPacket({
        recordGenerated: async (id) => {
          recorded.push(id);
        },
        session,
        workspace,
        person: { name: "Individual A", dateOfBirth: "1984-03-12", site: "Home A", siteId: "s1" },
        profile,
        appointment: a,
        medications: [],
        mode,
      });
  }

  it("builds the real packet and hands it to the download path on an attached link", async () => {
    const recorded: string[] = [];
    const { container, root, button, lines } = await mount(realGenerate(recorded));
    assert.ok(button, "the Generate button renders");
    await React.act(async () => {
      button.click();
      await settle();
      await settle();
    });
    assert.deepEqual(recorded, ["appt-1"], "the generation is recorded once");
    assert.equal(clicks.length, 1, "exactly one file is handed to the browser");
    assert.match(clicks[0].download, /\.pdf$/, "the download is the packet PDF");
    assert.equal(clicks[0].connected, true, "the download link is attached to the page when clicked");
    assert.deepEqual(lines(), ["status: Downloaded."], "a confirmation shows beside the button");
    await unmount(root, container);
  });

  it("shows that it is working while the packet is built", async () => {
    let release!: () => void;
    const pending = new Promise<PrintOutcome>((resolve) => {
      release = () => resolve("download");
    });
    const { container, root, button } = await mount(() => pending);
    await React.act(async () => {
      button.click();
      await settle();
    });
    assert.equal(button.disabled, true, "the button is disabled while generating");
    assert.match(button.textContent ?? "", /Generating/);
    await React.act(async () => {
      release();
      await settle();
    });
    assert.equal(button.disabled, false);
    assert.match(button.textContent ?? "", /Generate consultation packet/);
    await unmount(root, container);
  });

  it("says nothing was printed when the browser blocks the print page", async () => {
    const recorded: string[] = [];
    Object.defineProperty(navigator, "pdfViewerEnabled", { value: true, configurable: true });
    dom.window.open = () => null;
    const { container, root, print, lines } = await mount(realGenerate(recorded));
    await React.act(async () => {
      print.click();
      await settle();
    });
    assert.equal(lines().length, 1, "it is said once");
    assert.match(lines()[0], /^alert: Nothing was printed\. Your browser blocked the print page\./);
    assert.deepEqual(recorded, [], "a packet that was never made is not recorded as generated");
    await unmount(root, container);
  });

  it("surfaces a failure as a visible error", async () => {
    const { container, root, button, lines } = await mount(async () => {
      throw new Error("Individual not found.");
    });
    await React.act(async () => {
      button.click();
      await settle();
    });
    assert.deepEqual(lines(), ["alert: Individual not found."], "the reason shows beside the button");
    assert.equal(clicks.length, 0, "no file on failure");
    await unmount(root, container);
  });
});
