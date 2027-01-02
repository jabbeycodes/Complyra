/**
 * Shared jsdom harness for the dashboard surface tests: installs the DOM
 * globals, renders an element inside the real DataContext and readiness
 * providers, and lets async loads settle.
 */
import { JSDOM } from "jsdom";
import type { ReactElement } from "react";
import type { ComplyraApi, WorkspaceView } from "../../data/localApi";
import type { SessionUser } from "../../data/types";

export function installDom(): JSDOM {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
  const setGlobal = (name: string, value: unknown) => {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  };
  setGlobal("window", dom.window);
  setGlobal("document", dom.window.document);
  setGlobal("navigator", dom.window.navigator);
  for (const name of [
    "HTMLElement", "HTMLCanvasElement", "Element", "Node", "ShadowRoot", "DocumentFragment",
    "HTMLInputElement", "HTMLButtonElement", "HTMLAnchorElement", "HTMLSelectElement",
    "HTMLTextAreaElement", "HTMLFieldSetElement", "HTMLFormElement", "HTMLLabelElement",
    "HTMLOptionElement", "HTMLDataListElement", "MutationObserver", "CustomEvent", "Event",
    "MouseEvent", "KeyboardEvent", "FocusEvent", "InputEvent", "NodeFilter", "getComputedStyle",
    "SVGElement",
    // A suggestion list listens with the page's own abort signal while it is open.
    "AbortController", "AbortSignal",
  ]) {
    setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
  }
  setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
  setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
  dom.window.Element.prototype.getAnimations = () => [];
  dom.window.Element.prototype.scrollIntoView = () => {};
  dom.window.scrollTo = () => {};
  setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return dom;
}

/**
 * An empty result of any shape: an empty list whose unknown fields are
 * themselves empty results, with no `then` so it never looks like a promise.
 */
export function emptyResult(): unknown {
  return new Proxy([] as unknown[], {
    get(target, prop) {
      if (prop === "then") return undefined;
      if (prop in target) return Reflect.get(target, prop);
      return typeof prop === "string" ? emptyResult() : undefined;
    },
  });
}

export function apiWith(known: Record<string, (...args: unknown[]) => Promise<unknown>>): ComplyraApi {
  return new Proxy({} as ComplyraApi, {
    get(_target, prop: string) {
      if (prop in known) return known[prop];
      return async () => emptyResult();
    },
  });
}

export async function renderWithData(
  element: ReactElement,
  value: { api: ComplyraApi; session: SessionUser; workspace: WorkspaceView },
  readinessStore: Record<string, unknown> = {
    listReadinessRequirements: async () => [],
    getComplianceEvidence: async () => ({ certificates: [], trainings: [], documents: [] }),
  },
) {
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { DataContext } = await import("../../data/DataProvider");
  const Hooks = await import("../readiness/useStaffReadiness");
  const h = React.createElement;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await React.act(async () => {
    root.render(
      h(
        Hooks.ReadinessDepsContext.Provider,
        { value: { api: null, store: readinessStore } as never },
        h(
          DataContext.Provider,
          {
            value: {
              ...value,
              loading: false,
              error: "",
              usingHostedBackend: true,
              loadStalled: false,
              signIn: async () => {},
              changePassword: async () => {},
              signOut: async () => {},
              deleteAccount: async () => {},
              refresh: async () => {},
            } as never,
          },
          element,
        ),
      ),
    );
  });
  await settle();
  return {
    container,
    settle,
    cleanup: async () => {
      await React.act(async () => root.unmount());
      container.remove();
    },
  };
}

export async function settle(rounds = 8) {
  const React = await import("react");
  for (let i = 0; i < rounds; i += 1) {
    await React.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
  }
}

export async function click(el: Element | null | undefined) {
  if (!el) throw new Error("click target missing");
  const React = await import("react");
  await React.act(async () => {
    (el as HTMLElement).click();
  });
  await settle(2);
}
