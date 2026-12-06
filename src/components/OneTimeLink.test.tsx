import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import OneTimeLink from "./OneTimeLink";
import OneTimeSecret from "./OneTimeSecret";
import { InviteCreatedView } from "../features/InviteMemberForm";
import ResetPasswordControl from "../features/ResetPasswordControl";
import { DataContext, type DataContextValue } from "../data/DataProvider";

/**
 * Regression: S-2 retest (c) — one-time account links displayed only 51
 * of the 64 token characters. The visible text is what a person copies or
 * clicks, so it must carry the COMPLETE link and match the href exactly.
 */

// Distinct, position-identifying hex so a truncated token can't pass.
const TOKEN = "0123456789abcdef".repeat(4);
const ACTIVATION = `https://staff.example.invalid/#/employee-activate/${TOKEN}`;
const RESET = `https://staff.example.invalid/#/set-password/${TOKEN}`;

function linksIn(html: string) {
  return [...new JSDOM(html).window.document.querySelectorAll("a.onetime-link")];
}

function assertFullLink(anchor: Element, url: string) {
  assert.equal(anchor.textContent, url, "visible link text is the complete URL");
  assert.equal(anchor.getAttribute("href"), url, "href is the complete URL");
  const shown = /([0-9a-f]+)$/.exec(anchor.textContent ?? "")?.[1] ?? "";
  assert.equal(shown.length, 64, "all 64 token characters are visible");
  assert.equal(shown, TOKEN);
}

describe("one-time link display (no truncation)", () => {
  it("OneTimeLink renders the full URL as both visible text and href", () => {
    const [anchor] = linksIn(renderToStaticMarkup(<OneTimeLink href={ACTIVATION} />));
    assertFullLink(anchor, ACTIVATION);
  });

  it("employee activation confirmation shows the complete activation link", () => {
    const html = renderToStaticMarkup(<InviteCreatedView link={ACTIVATION} emailSent={false}
      emailRequested={false} username="test.employee" agencyCode="EXAMPLE-MO" />);
    const anchors = linksIn(html);
    assert.equal(anchors.length, 1);
    assertFullLink(anchors[0], ACTIVATION);
    const doc = new JSDOM(html).window.document;
    assert.equal(doc.querySelectorAll("input").length, 0,
      "the link is not shown in a single-line input that scrolls the token out of view");
  });

  it("password-reset link stays masked until it is revealed", () => {
    // Masked by default: nothing of the token renders before Show.
    const masked = renderToStaticMarkup(<OneTimeSecret value={RESET} kind="link" hiddenLabel="Link hidden" />);
    assert.ok(!masked.includes(TOKEN.slice(0, 8)));
    assert.equal(linksIn(masked).length, 0);
  });

  it("the link styles wrap the token and never clip or ellipsize it", () => {
    const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
    const rule = /\.onetime-link\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    assert.match(rule, /overflow-wrap:\s*anywhere/);
    assert.match(rule, /word-break:\s*break-all/);
    assert.doesNotMatch(rule, /text-overflow|nowrap|overflow:\s*hidden/);
  });
});

describe("staff password reset dialog (jsdom)", () => {
  let dom: JSDOM;
  let createRoot: typeof import("react-dom/client").createRoot;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 40));

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const setGlobal = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    for (const name of [
      "HTMLElement", "HTMLCanvasElement", "Element", "Node", "ShadowRoot", "DocumentFragment",
      "HTMLInputElement", "HTMLButtonElement", "HTMLAnchorElement", "HTMLTextAreaElement", "HTMLFieldSetElement",
      "HTMLFormElement", "HTMLLabelElement", "HTMLSelectElement", "HTMLOptionElement",
      "MutationObserver", "CustomEvent", "Event", "MouseEvent", "KeyboardEvent", "FocusEvent", "NodeFilter",
    ]) setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
    setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const win = dom.window as unknown as { Element: { prototype: Record<string, unknown> } };
    win.Element.prototype.getAnimations = () => [];
    ({ createRoot } = await import("react-dom/client"));
  });

  after(() => dom.window.close());

  async function click(element: Element) {
    await React.act(async () => {
      element.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
      await settle();
    });
  }

  function button(container: Element, text: string) {
    const found = [...container.querySelectorAll("button")].find((b) => b.textContent?.trim().endsWith(text));
    assert.ok(found, `button "${text}" present`);
    return found;
  }

  it("issues a reset and shows the complete link after Show", async () => {
    const data = {
      session: { userId: "admin-user", roleKey: "administrator" },
      api: {
        listStaffPasswordResets: async () => [],
        resetMemberPassword: async () => ({ link: RESET }),
      },
    } as unknown as DataContextValue;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await React.act(async () => {
        root.render(<DataContext.Provider value={data}>
          <ResetPasswordControl userId="staff-user" name="the test staff member" roleKey="dsp" onReset={() => {}} />
        </DataContext.Provider>);
        await settle();
      });
      await click(button(container, "Reset password"));
      const reason = container.querySelector("textarea")!;
      await React.act(async () => {
        Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value")?.set?.call(reason, "Locked out");
        reason.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
        await settle();
      });
      await click(button(container, "Confirm password reset"));
      assert.ok(!container.textContent?.includes(TOKEN.slice(0, 8)), "link is masked until Show");
      await click(button(container, "Show"));
      const anchors = [...container.querySelectorAll("a.onetime-link")];
      assert.equal(anchors.length, 1);
      assertFullLink(anchors[0], RESET);
    } finally {
      await React.act(async () => root.unmount());
      container.remove();
    }
  });
});
