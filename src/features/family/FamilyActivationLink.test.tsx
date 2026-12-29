/**
 * Phase 8 regression (partner QA run 2, 2026-12-07): a family activation
 * link landed on the staff Sign in page. The token was issued whole (64
 * hex), but the chart showed the link in a one-line field that cut it off
 * at 53 characters of the token, and a cut-short link fell through to the
 * staff app with no explanation. These tests pin the whole path:
 *   • the chart shows and copies the WHOLE link (64-char token);
 *   • "New link" shows a new banner in that grant's row;
 *   • a 64-char link opens the activation form;
 *   • a cut-short (53-char) link shows an explicit error — never staff sign-in;
 *   • a used / expired link dead-ends when it is OPENED (F8-3).
 * Test people are generic.
 */
import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { ReactNode } from "react";
import type { DataContextValue } from "../../data/DataProvider";
import type { FamilyAccessGrant, FamilyAccessLink } from "../../data/familyAccess";

const TOKEN_A = "a1".repeat(32);
const TOKEN_B = "b2".repeat(32);

describe("family activation link (QA run 2 regression)", () => {
  let dom: JSDOM;
  let rtl: typeof import("@testing-library/react");
  let React: typeof import("react");
  let DataContext: typeof import("../../data/DataProvider").DataContext;
  let FamilyAccessCard: typeof import("./FamilyAccessCard").default;
  let PublicFamilyActivation: typeof import("./PublicFamilyActivation").default;
  let activation: typeof import("./PublicFamilyActivation");
  let familyAccess: typeof import("../../data/familyAccess");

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
    setGlobal("location", dom.window.location);
    for (const name of [
      "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLAnchorElement", "HTMLSelectElement",
      "HTMLTextAreaElement", "HTMLFormElement", "Element", "Node", "Text", "DocumentFragment", "ShadowRoot",
      "MutationObserver", "CustomEvent", "Event", "MouseEvent", "KeyboardEvent", "FocusEvent", "InputEvent",
      "NodeFilter", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
    ]) {
      const value = (dom.window as unknown as Record<string, unknown>)[name];
      setGlobal(name, typeof value === "function" && /^[a-z]/.test(name) ? (value as () => void).bind(dom.window) : value);
    }
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    // What the ui-sdk password input needs from the browser (same shims as PasswordField.test).
    const win = dom.window as unknown as {
      HTMLElement: { prototype: Record<string, unknown> };
      Element: { prototype: Record<string, unknown> };
    };
    win.HTMLElement.prototype.showPopover = function () {};
    win.HTMLElement.prototype.hidePopover = function () {};
    win.Element.prototype.getAnimations = () => [];
    win.Element.prototype.checkVisibility = () => true;
    win.Element.prototype.getClientRects = () => [];
    dom.window.document.elementFromPoint = () => null;
    dom.window.document.elementsFromPoint = () => [];
    setGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    for (const name of ["HTMLFieldSetElement", "HTMLLabelElement", "HTMLOptionElement", "HTMLDataListElement"]) {
      setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
    }
    rtl = await import("@testing-library/react");
    React = await import("react");
    ({ DataContext } = await import("../../data/DataProvider"));
    FamilyAccessCard = (await import("./FamilyAccessCard")).default;
    activation = await import("./PublicFamilyActivation");
    PublicFamilyActivation = activation.default;
    familyAccess = await import("../../data/familyAccess");
    // The waits below poll the real condition (findBy*); RTL's default
    // 1 s ceiling is what failed under the full parallel suite — the
    // Copy link test took 1.4 s to see "Copied" on a CPU-starved runner.
    // Node runs each test file in its own process, so this stays local.
    rtl.configure({ asyncUtilTimeout: 5000 });
  });

  // Each test also unmounts as its last line, but a failed assertion
  // skipped that and left its card mounted: the next test then clicked
  // the leftover card's "New link" (wired to the previous fake API) and
  // found two "New link" buttons — one timing miss became three failures.
  afterEach(() => rtl.cleanup());

  after(() => {
    rtl.cleanup();
    dom.window.close();
  });

  function grantRow(overrides: Partial<FamilyAccessGrant> = {}): FamilyAccessGrant {
    return {
      id: "grant-1", individualId: "person-1", personName: "A Relative", relationshipKind: "parent",
      username: "a.relative", grantedAt: "2026-12-07T19:58:18Z", grantedByName: "A Manager",
      activatedAt: null, revokedAt: null, revokedByName: "", revokeReason: "",
      linkExpiresAt: "2099-01-01T00:00:00Z", ...overrides,
    };
  }

  function fakeApi() {
    const calls: string[] = [];
    let rows: FamilyAccessGrant[] = [];
    const issue = (token: string): FamilyAccessLink => ({
      relationshipId: "grant-1", token, username: "a.relative", agencyCode: "TEST-MO",
    });
    const api = {
      listFamilyAccess: async () => {
        calls.push("list");
        return rows;
      },
      grantFamilyAccess: async () => {
        calls.push("grant");
        rows = [grantRow()];
        return issue(TOKEN_A);
      },
      renewFamilyAccessLink: async (id: string) => {
        calls.push(`renew:${id}`);
        return issue(TOKEN_B);
      },
      updateFamilyAccess: async () => {},
      revokeFamilyAccess: async () => {},
    };
    return { api, calls, setRows: (next: FamilyAccessGrant[]) => { rows = next; } };
  }

  function withData(api: unknown, children: ReactNode) {
    const value = { api, session: { userId: "manager", roleKey: "house_manager" } } as unknown as DataContextValue;
    return React.createElement(DataContext.Provider, { value }, children);
  }

  it("issues and shows the WHOLE link: the field holds the full 64-character token, not a cut-off display", async () => {
    const { api, calls } = fakeApi();
    const view = rtl.render(withData(api, React.createElement(FamilyAccessCard, { individualId: "person-1", personName: "Test Person" })));
    await rtl.waitFor(() => assert.ok(calls.includes("list")));
    rtl.fireEvent.click(view.getByRole("button", { name: /Give family access/ }));
    rtl.fireEvent.change(view.getByLabelText(/Their name/), { target: { value: "A Relative" } });
    rtl.fireEvent.change(view.getByLabelText(/Username they will sign in with/), { target: { value: "a.relative" } });
    rtl.fireEvent.click(view.getByRole("button", { name: "Give access" }));
    const field = (await view.findByLabelText(/One-time link/)) as HTMLTextAreaElement;
    assert.equal(field.tagName, "TEXTAREA", "a wrapping field, not a one-line input that cuts the link off");
    assert.equal(field.value, familyAccess.familyActivationUrl(TOKEN_A));
    assert.equal(familyAccess.familyActivationToken(new URL(field.value).hash), TOKEN_A);
    assert.equal(familyAccess.familyActivationToken(new URL(field.value).hash)?.length, familyAccess.FAMILY_TOKEN_LENGTH);
    view.unmount();
  });

  it("Copy link copies the whole link, and says so plainly when the browser blocks copying", async () => {
    const { api, calls } = fakeApi();
    const copied: string[] = [];
    Object.defineProperty(dom.window.navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text: string) => { copied.push(text); } },
    });
    const view = rtl.render(withData(api, React.createElement(FamilyAccessCard, { individualId: "person-1", personName: "Test Person" })));
    await rtl.waitFor(() => assert.ok(calls.includes("list")));
    rtl.fireEvent.click(view.getByRole("button", { name: /Give family access/ }));
    rtl.fireEvent.change(view.getByLabelText(/Their name/), { target: { value: "A Relative" } });
    rtl.fireEvent.change(view.getByLabelText(/Username they will sign in with/), { target: { value: "a.relative" } });
    rtl.fireEvent.click(view.getByRole("button", { name: "Give access" }));
    await view.findByLabelText(/One-time link/);
    rtl.fireEvent.click(view.getByRole("button", { name: /Copy link/ }));
    await view.findByRole("button", { name: /Copied/ });
    assert.deepEqual(copied, [familyAccess.familyActivationUrl(TOKEN_A)]);

    Object.defineProperty(dom.window.navigator, "clipboard", {
      configurable: true,
      value: { writeText: async () => { throw new Error("blocked"); } },
    });
    rtl.fireEvent.click(view.getByRole("button", { name: /Copied|Copy link/ }));
    const alert = await view.findByText(/did not allow copying/);
    assert.ok(alert, "a blocked copy is never silent");
    view.unmount();
  });

  /** Clicks "Copy link" in the same task that puts it on screen, before React runs the panel's effects. */
  function clickCopyOnAppear() {
    let clicks = 0;
    const observer = new dom.window.MutationObserver(() => {
      const button = [...document.querySelectorAll("button")].find((item) => item.textContent?.trim() === "Copy link");
      if (!button) return;
      observer.disconnect();
      clicks += 1;
      button.click();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => clicks;
  }

  function recordClipboard() {
    const copied: string[] = [];
    Object.defineProperty(dom.window.navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text: string) => { copied.push(text); } },
    });
    return copied;
  }

  it("a Copy link tap the instant the link appears still ends on Copied", async () => {
    const { api, setRows } = fakeApi();
    setRows([grantRow()]);
    const copied = recordClipboard();
    const view = rtl.render(withData(api, React.createElement(FamilyAccessCard, { individualId: "person-1", personName: "Test Person" })));
    const newLink = await view.findByRole("button", { name: /New link/ });
    const clicks = clickCopyOnAppear();
    rtl.fireEvent.click(newLink);
    await rtl.waitFor(() => assert.equal(copied.length, 1));
    await rtl.act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    assert.equal(clicks(), 1);
    assert.deepEqual(copied, [familyAccess.familyActivationUrl(TOKEN_B)]);
    assert.ok(view.queryByRole("button", { name: "Copied" }), "the link was copied, so the button must say so");
    view.unmount();
  });

  it("Copied stays when the list finishes reloading after a new person is given access", async () => {
    const { api, calls } = fakeApi();
    const copied = recordClipboard();
    const view = rtl.render(withData(api, React.createElement(FamilyAccessCard, { individualId: "person-1", personName: "Test Person" })));
    await rtl.waitFor(() => assert.ok(calls.includes("list")));
    let finishReload = () => {};
    api.listFamilyAccess = () => new Promise((resolve) => { finishReload = () => resolve([grantRow()]); });
    rtl.fireEvent.click(view.getByRole("button", { name: /Give family access/ }));
    rtl.fireEvent.change(view.getByLabelText(/Their name/), { target: { value: "A Relative" } });
    rtl.fireEvent.change(view.getByLabelText(/Username they will sign in with/), { target: { value: "a.relative" } });
    rtl.fireEvent.click(view.getByRole("button", { name: "Give access" }));
    rtl.fireEvent.click(await view.findByRole("button", { name: "Copy link" }));
    await view.findByRole("button", { name: "Copied" });
    await rtl.act(async () => { finishReload(); });
    assert.ok(await view.findByText(/Username a\.relative · given by/), "the new person is now listed");
    assert.ok(view.queryByRole("button", { name: "Copied" }), "the reload must not take Copied away");
    assert.equal(copied.length, 1);
    view.unmount();
  });

  it("a replacement link starts at Copy link, never the last link's Copied", async () => {
    const { api, setRows } = fakeApi();
    setRows([grantRow()]);
    const copied = recordClipboard();
    const tokens = [TOKEN_A, TOKEN_B];
    api.renewFamilyAccessLink = async () => ({
      relationshipId: "grant-1", token: tokens.shift()!, username: "a.relative", agencyCode: "TEST-MO",
    });
    const view = rtl.render(withData(api, React.createElement(FamilyAccessCard, { individualId: "person-1", personName: "Test Person" })));
    rtl.fireEvent.click(await view.findByRole("button", { name: /New link/ }));
    rtl.fireEvent.click(await view.findByRole("button", { name: "Copy link" }));
    await view.findByRole("button", { name: "Copied" });
    rtl.fireEvent.click(await view.findByRole("button", { name: /New link/ }));
    await view.findByDisplayValue(familyAccess.familyActivationUrl(TOKEN_B));
    assert.ok(view.queryByRole("button", { name: "Copy link" }), "the new link has not been copied yet");
    assert.deepEqual(copied, [familyAccess.familyActivationUrl(TOKEN_A)]);
    view.unmount();
  });

  it("shows the username format hint at the field (dots, no hyphens)", async () => {
    const { api, calls } = fakeApi();
    const view = rtl.render(withData(api, React.createElement(FamilyAccessCard, { individualId: "person-1", personName: "Test Person" })));
    await rtl.waitFor(() => assert.ok(calls.includes("list")));
    rtl.fireEvent.click(view.getByRole("button", { name: /Give family access/ }));
    const input = view.getByLabelText(/Username they will sign in with/);
    const hint = document.getElementById(input.getAttribute("aria-describedby") ?? "");
    assert.ok(hint);
    assert.match(hint.textContent ?? "", /dots/);
    assert.match(hint.textContent ?? "", /hyphens/);
    view.unmount();
  });

  it("offers Sibling as a relationship kind", async () => {
    const { api, calls } = fakeApi();
    const view = rtl.render(withData(api, React.createElement(FamilyAccessCard, { individualId: "person-1", personName: "Test Person" })));
    await rtl.waitFor(() => assert.ok(calls.includes("list")));
    rtl.fireEvent.click(view.getByRole("button", { name: /Give family access/ }));
    const select = view.getByLabelText(/Relationship to Test Person/) as HTMLSelectElement;
    assert.ok([...select.options].some((option) => option.value === "sibling" && option.text === "Sibling"));
    view.unmount();
  });

  it("New link on a waiting grant calls the server and shows the new banner in that grant's row", async () => {
    const { api, calls, setRows } = fakeApi();
    setRows([grantRow()]);
    const view = rtl.render(withData(api, React.createElement(FamilyAccessCard, { individualId: "person-1", personName: "Test Person" })));
    const button = await view.findByRole("button", { name: /New link/ });
    rtl.fireEvent.click(button);
    const field = (await view.findByLabelText(/One-time link/)) as HTMLTextAreaElement;
    assert.ok(calls.includes("renew:grant-1"));
    assert.equal(field.value, familyAccess.familyActivationUrl(TOKEN_B));
    const row = field.closest("li");
    assert.ok(row, "the banner sits in the grant's own row, next to the button that was pressed");
    assert.match(row.textContent ?? "", /A Relative/);
    view.unmount();
  });

  it("a New link failure is shown in that grant's row, never swallowed", async () => {
    const { api, setRows } = fakeApi();
    setRows([grantRow()]);
    api.renewFamilyAccessLink = async () => { throw new Error("Activation is currently in progress."); };
    const view = rtl.render(withData(api, React.createElement(FamilyAccessCard, { individualId: "person-1", personName: "Test Person" })));
    rtl.fireEvent.click(await view.findByRole("button", { name: /New link/ }));
    const alert = await view.findByText("Activation is currently in progress.");
    assert.ok(alert.closest("li"), "the error is next to the button that was pressed");
    view.unmount();
  });

  it("a whole 64-character link opens the activation form", async () => {
    const hash = `#/family-activate/${TOKEN_A}`;
    const route = familyAccess.familyActivationRoute(hash);
    assert.deepEqual(route, { token: TOKEN_A, complete: true });
    const view = rtl.render(React.createElement(PublicFamilyActivation, { token: route!.token, checkLink: async () => "ready" as const }));
    assert.ok(await view.findByLabelText(/Choose a password/));
    assert.equal(view.queryByText(/Sign in to ComplyRer|Provider code/), null);
    view.unmount();
  });

  it("a cut-short (53-character) link shows an explicit error — never the staff sign-in page", async () => {
    const hash = `#/family-activate/${TOKEN_A.slice(0, 53)}`;
    assert.equal(familyAccess.familyActivationToken(hash), undefined, "the strict token check still refuses it");
    const route = familyAccess.familyActivationRoute(hash);
    assert.ok(route, "but the address still belongs to the family page, not the staff app");
    assert.equal(route.complete, false);
    let checked = false;
    const view = rtl.render(React.createElement(PublicFamilyActivation, {
      token: route.token,
      checkLink: async () => { checked = true; return "ready" as const; },
    }));
    assert.ok(view.getByText(activation.LINK_INCOMPLETE));
    assert.equal(view.queryByLabelText(/Choose a password/), null, "no password form for a broken link");
    assert.equal(checked, false, "a cut-short link is refused without a server call");
    view.unmount();
  });

  it("a used or expired link dead-ends when it is OPENED, before any password form (F8-3)", async () => {
    const view = rtl.render(React.createElement(PublicFamilyActivation, { token: TOKEN_A, checkLink: async () => "unavailable" as const }));
    assert.ok(await view.findByText(activation.LINK_UNAVAILABLE));
    assert.equal(view.queryByLabelText(/Choose a password/), null);
    view.unmount();
  });
});
