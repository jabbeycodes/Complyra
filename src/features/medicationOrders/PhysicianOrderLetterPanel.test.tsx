import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { DataContext } from "../../data/DataProvider";
import { defaultLetterText, emptyPhysician, type PhysicianOrderRequest } from "../../data/physicianOrderLetter";
import PhysicianOrderLetterPanel from "./PhysicianOrderLetterPanel";

/**
 * Uploading the signed copy is two calls: file the scan, then close the
 * letter. If the second fails, the renewal must not read as renewed, and
 * trying again must not file the same scan twice.
 */
describe("Physician order letter: uploading the signed copy", () => {
  let dom: JSDOM;
  let done: (() => Promise<void>) | undefined;

  before(() => {
    dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost" });
    for (const [name, value] of Object.entries({
      window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
      HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
    })) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  });
  afterEach(async () => { await done?.(); done = undefined; });
  after(() => dom.window.close());

  async function show(closeFails: number) {
    const letter = {
      id: "letter", status: "awaiting_signature", items: [], printedAt: "2026-12-01T10:00:00Z",
      physician: { ...emptyPhysician(), name: "Test physician" },
      letter: defaultLetterText({ name: "Test user", title: "", agencyName: "Test agency" }),
    } as unknown as PhysicianOrderRequest;
    const uploads: { mode?: string }[] = [];
    let closes = 0;
    const api = {
      listPhysicianOrderRequests: async () => [letter],
      uploadRenewalEvidence: async (input: { mode?: string }) => { uploads.push(input); },
      recordPhysicianOrderSigned: async () => {
        closes += 1;
        if (closes <= closeFails) throw new Error("Connection lost.");
        return letter;
      },
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    done = async () => { await act(async () => root.unmount()); container.remove(); };
    await act(async () => root.render(
      <DataContext.Provider value={{
        api, refresh: async () => {},
        session: { userId: "manager", fullName: "Test user", agencyName: "Test agency", roleKey: "program_manager", permissions: { "documents.review": true } },
        workspace: { individuals: [{ id: "person", name: "Test person", dateOfBirth: "1980-01-01" }], branding: {} },
      } as never}>
        <PhysicianOrderLetterPanel individualId="person" renewalId="renewal" orders={[]} onSigned={async () => {}} />
      </DataContext.Provider>,
    ));
    const choose = async (file: File) => {
      const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
      Object.defineProperty(input, "files", { value: [file], configurable: true });
      await act(async () => { input.dispatchEvent(new dom.window.Event("change", { bubbles: true })); });
    };
    const upload = async () => {
      const button = [...container.querySelectorAll("button")].find((b) => /Upload signed copy/.test(b.textContent ?? ""))!;
      await act(async () => { button.click(); await new Promise((resolve) => setTimeout(resolve, 20)); });
    };
    const alertText = () => container.querySelector("[role=alert]")?.textContent ?? "";
    return { uploads, closes: () => closes, choose, upload, alertText };
  }
  const scan = (name = "signed.pdf") => new File(["%PDF-1.4"], name, { type: "application/pdf" });

  it("files the scan as evidence, so only closing the letter moves the renewal", async () => {
    const page = await show(0);
    await page.choose(scan());
    await page.upload();
    assert.deepEqual(page.uploads.map((u) => u.mode), ["evidence"]);
    assert.equal(page.closes(), 1);
    assert.equal(page.alertText(), "");
  });

  it("says the letter may be open when closing fails, and does not file the scan again", async () => {
    const page = await show(1);
    await page.choose(scan());
    await page.upload();
    assert.match(page.alertText(), /signed copy is filed, but the letter could not be confirmed as closed/);
    assert.match(page.alertText(), /Connection lost\./);
    await page.upload();
    assert.equal(page.uploads.length, 1);
    assert.equal(page.closes(), 2);
    assert.equal(page.alertText(), "");
  });

  it("files a different scan chosen after a failure", async () => {
    const page = await show(1);
    await page.choose(scan());
    await page.upload();
    await page.choose(scan("signed-again.pdf"));
    await page.upload();
    assert.equal(page.uploads.length, 2);
  });
});
