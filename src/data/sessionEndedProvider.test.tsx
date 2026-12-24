/**
 * Partner finding (payroll journey 2026-12-21), review follow-up: the
 * "your session ended" note is for a session that ended on its own. Signing
 * out, or deleting your own account, also ends the session and must not
 * leave the note for the sign-in screen.
 */
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React, { act, useContext } from "react";
import type { Root } from "react-dom/client";
import type { DataContextValue } from "./DataProvider";

const GLOBALS = ["window", "document", "sessionStorage", "localStorage", "IS_REACT_ACT_ENVIRONMENT"] as const;

describe("session-ended note through the real DataProvider", () => {
  const saved = new Map<string, PropertyDescriptor | undefined>();
  let dom: JSDOM;
  let root: Root;
  let ctx: DataContextValue | null = null;
  let endSession: () => void = () => {};
  let restoreApi: () => void = () => {};
  let takeSessionEnded: () => boolean;

  before(async () => {
    dom = new JSDOM("<!doctype html><div id=root></div>", { url: "https://app.example.test/" });
    const values: Record<string, unknown> = {
      window: dom.window,
      document: dom.window.document,
      sessionStorage: dom.window.sessionStorage,
      localStorage: dom.window.localStorage,
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const key of GLOBALS) {
      saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: values[key] });
    }
    const { LocalApi } = await import("./localApi");
    const { DataContext, DataProvider } = await import("./DataProvider");
    ({ takeSessionEnded } = await import("../auth/sessionEndedNotice"));
    const { createRoot } = await import("react-dom/client");

    // The hosted client reports the loss while the call is still running.
    const proto = LocalApi.prototype as unknown as Record<string, unknown>;
    const original = {
      watchSessionLoss: proto.watchSessionLoss,
      signOut: proto.signOut,
      deleteMyAccount: proto.deleteMyAccount,
    };
    proto.watchSessionLoss = (onLoss: () => void) => {
      endSession = onLoss;
      return () => {};
    };
    proto.signOut = async () => endSession();
    proto.deleteMyAccount = async () => endSession();
    restoreApi = () => {
      for (const [key, value] of Object.entries(original)) {
        if (value === undefined) delete proto[key];
        else proto[key] = value;
      }
    };

    function Probe() {
      ctx = useContext(DataContext);
      return null;
    }
    root = createRoot(dom.window.document.getElementById("root")!);
    await act(async () => {
      root.render(React.createElement(DataProvider, null, React.createElement(Probe)));
    });
  });

  after(async () => {
    await act(async () => root.unmount());
    restoreApi();
    dom.window.close();
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as Record<string, unknown>)[key];
    }
  });

  beforeEach(() => {
    takeSessionEnded();
  });

  test("a session that ends on its own leaves the note", async () => {
    await act(async () => endSession());
    assert.equal(takeSessionEnded(), true);
  });

  test("deleting your own account does not", async () => {
    await act(async () => ctx!.deleteAccount());
    assert.equal(takeSessionEnded(), false);
  });

  test("signing out does not", async () => {
    await act(async () => ctx!.signOut());
    assert.equal(takeSessionEnded(), false);
  });
});
