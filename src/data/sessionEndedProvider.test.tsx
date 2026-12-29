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

  test("a save that finishes after sign-out does not bring the session back", async () => {
    const proto = (await import("./localApi")).LocalApi.prototype;
    const original = proto.getSession;
    let finish!: () => void;
    const serverStillBusy = new Promise<void>((resolve) => { finish = resolve; });
    const endNow = proto.signOut;
    proto.signOut = async () => { await serverStillBusy; };
    // Until the server finishes, the client would still hand back the session.
    proto.getSession = async () => ({ userId: "u1", agencyId: "a1", mustChangePassword: true }) as never;
    try {
      let signOut!: Promise<void>;
      await act(async () => { signOut = ctx!.signOut(); });
      await act(async () => ctx!.refresh());
      const afterLateSave = ctx!.session;
      await act(async () => { finish(); await signOut; });
      assert.equal(afterLateSave, null);
    } finally {
      proto.getSession = original;
      proto.signOut = endNow;
    }
  });

  test("a sign-out that could not finish says so, with the records already gone", async () => {
    const proto = (await import("./localApi")).LocalApi.prototype;
    const original = proto.signOut;
    proto.signOut = async () => { throw new Error("Could not complete sign-out."); };
    try {
      await act(async () => ctx!.signOut());
      assert.equal(ctx!.error, "Could not complete sign-out.");
      assert.equal(ctx!.session, null);
      assert.equal(ctx!.workspace, null);
    } finally {
      proto.signOut = original;
    }
  });

  test("the phone app does not reopen a family view left past the idle limit", async () => {
    const proto = (await import("./localApi")).LocalApi.prototype;
    const { DataContext, DataProvider } = await import("./DataProvider");
    const { createRoot } = await import("react-dom/client");
    const g = globalThis as { Capacitor?: unknown };
    const original = { getViewerHome: proto.getViewerHome, signOut: proto.signOut };
    const home = { people: [] };
    let signOuts = 0;
    let viewer: unknown;
    proto.getViewerHome = async () => home as never;
    proto.signOut = async () => { signOuts += 1; };
    g.Capacitor = { isNativePlatform: () => true };
    const ViewerProbe = () => {
      viewer = useContext(DataContext)?.viewer;
      return null;
    };
    const open = async () => {
      const appRoot = createRoot(dom.window.document.createElement("div"));
      await act(async () => {
        appRoot.render(React.createElement(DataProvider, null, React.createElement(ViewerProbe)));
      });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      const seen = viewer;
      await act(async () => appRoot.unmount());
      return seen;
    };
    try {
      dom.window.localStorage.setItem("complyrer.lastActivity", String(Date.now() - 31 * 60_000));
      assert.equal(await open(), null);
      assert.equal(signOuts, 1);
      dom.window.localStorage.setItem("complyrer.lastActivity", String(Date.now() - 60_000));
      assert.deepEqual(await open(), home);
      assert.equal(signOuts, 1);
    } finally {
      delete g.Capacitor;
      Object.assign(proto, original);
    }
  });
});
