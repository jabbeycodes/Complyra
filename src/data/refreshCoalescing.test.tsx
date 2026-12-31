/**
 * #672 follow-up: scheduling saves reload the workspace without waiting for
 * it, so several reloads can be asked for at once. Each one is dozens of
 * queries. Reloads that overlap share one follow-up read, that read always
 * starts after the last request, and an older answer never replaces a newer
 * one.
 */
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React, { act, useContext } from "react";
import type { Root } from "react-dom/client";
import { REFRESH_WAIT_MS, type DataContextValue } from "./DataProvider";

const GLOBALS = ["window", "document", "sessionStorage", "localStorage", "IS_REACT_ACT_ENVIRONMENT"] as const;
const SESSION = { userId: "u1", agencyId: "a1", agencyStatus: "active", mustChangePassword: false };
const EMPTY = {
  sites: [], staff: [], deactivatedStaff: [], individuals: [], planStacks: [], requirements: [], plans: [], activity: [],
};

interface Read {
  /** What was saved on the server when this read started. */
  saw: string;
  answer: () => Promise<void>;
  fail: (message: string) => Promise<void>;
}

describe("overlapping workspace refreshes", () => {
  const savedGlobals = new Map<string, PropertyDescriptor | undefined>();
  let dom: JSDOM;
  let root: Root;
  let proto: Record<string, unknown>;
  let original: Record<string, unknown>;
  let ctx: DataContextValue;
  let server = "";
  let reads: Read[] = [];
  let mount: () => Promise<void>;

  const onScreen = () => (ctx.workspace as unknown as { stamp: string } | null)?.stamp ?? null;
  const settle = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
  /** Ask for a refresh and record how it ends, the way a caller sees it. */
  function ask() {
    const outcome = { state: "pending" };
    void ctx.refresh().then(
      () => { outcome.state = "done"; },
      (err: Error) => { outcome.state = `failed: ${err.message}`; },
    );
    return outcome;
  }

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
      savedGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: values[key] });
    }
    const { LocalApi } = await import("./localApi");
    const { DataContext, DataProvider } = await import("./DataProvider");
    const { createRoot } = await import("react-dom/client");
    proto = LocalApi.prototype as unknown as Record<string, unknown>;
    original = {
      getSession: proto.getSession, loadWorkspace: proto.loadWorkspace, signOut: proto.signOut, signIn: proto.signIn,
    };
    proto.getSession = async () => ({ ...SESSION });
    proto.signOut = async () => {};
    proto.signIn = async () => ({ ...SESSION, userId: "u2" });
    proto.loadWorkspace = () =>
      new Promise((resolve, reject) => {
        const saw = server;
        reads.push({
          saw,
          answer: () => act(async () => { resolve({ ...EMPTY, stamp: saw }); await new Promise((r) => setImmediate(r)); }),
          fail: (message) => act(async () => { reject(new Error(message)); await new Promise((r) => setImmediate(r)); }),
        });
      });
    function Probe() {
      ctx = useContext(DataContext)!;
      return null;
    }
    mount = async () => {
      root = createRoot(dom.window.document.getElementById("root")!);
      await act(async () => root.render(React.createElement(DataProvider, null, React.createElement(Probe))));
      await settle();
    };
  });

  beforeEach(async () => {
    server = "opened";
    reads = [];
    await mount();
    assert.equal(reads.length, 1);
    await reads[0].answer();
    assert.equal(onScreen(), "opened");
    reads = [];
  });

  afterEach(async () => {
    await act(async () => root.unmount());
  });

  after(() => {
    Object.assign(proto, original);
    dom.window.close();
    for (const [key, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as Record<string, unknown>)[key];
    }
  });

  test("refreshes asked for together read the workspace once", async () => {
    server = "saved";
    const asked = [ask(), ask(), ask(), ask()];
    await settle();
    assert.equal(reads.length, 1);
    await reads[0].answer();
    assert.equal(onScreen(), "saved");
    assert.deepEqual(asked.map((row) => row.state), ["done", "done", "done", "done"]);
  });

  test("saves made during a read share one more read, started after the last save", async () => {
    server = "first";
    ask();
    await settle();
    const later = [];
    for (const change of ["second", "third", "fourth"]) {
      server = change;
      later.push(ask());
      await settle();
    }
    assert.equal(reads.length, 1, "nothing new starts while a read is running");
    await reads[0].answer();
    assert.equal(reads.length, 2, "three later saves share one read");
    assert.equal(reads[1].saw, "fourth");
    assert.deepEqual(later.map((row) => row.state), ["pending", "pending", "pending"]);
    await reads[1].answer();
    assert.equal(onScreen(), "fourth");
    assert.deepEqual(later.map((row) => row.state), ["done", "done", "done"]);
  });

  test("a save made while the shared read is running gets its own read", async () => {
    ask();
    await settle();
    ask();
    await reads[0].answer();
    server = "last";
    const last = ask();
    await reads[1].answer();
    assert.equal(last.state, "pending");
    assert.equal(reads.length, 3);
    await reads[2].answer();
    assert.equal(onScreen(), "last");
    assert.equal(last.state, "done");
  });

  test("a failed shared read reaches everyone who asked, and keeps the records on screen", async () => {
    ask();
    await settle();
    const later = [ask(), ask()];
    await reads[0].answer();
    await reads[1].fail("The connection dropped.");
    assert.deepEqual(later.map((row) => row.state), [
      "failed: The connection dropped.", "failed: The connection dropped.",
    ]);
    assert.equal(onScreen(), "opened");
    server = "retried";
    ask();
    await settle();
    await reads[2].answer();
    assert.equal(onScreen(), "retried");
  });

  test("a read that fails does not stop the one waiting behind it", async () => {
    ask();
    await settle();
    server = "saved";
    const later = ask();
    await reads[0].fail("The connection dropped.");
    await reads[1].answer();
    assert.equal(later.state, "done");
    assert.equal(onScreen(), "saved");
  });

  test("a read that never answers holds the next one only briefly, and cannot overwrite it", async (t) => {
    ask();
    await settle();
    t.mock.timers.enable({ apis: ["setTimeout"] });
    server = "saved";
    const later = ask();
    await settle();
    await act(async () => t.mock.timers.tick(REFRESH_WAIT_MS));
    await settle();
    assert.equal(reads.length, 2);
    await reads[1].answer();
    assert.equal(later.state, "done");
    assert.equal(onScreen(), "saved");
    await reads[0].answer();
    assert.equal(onScreen(), "saved", "the older answer landing last changes nothing");
  });

  test("signing out drops a waiting refresh, and signing in again reads at once", async () => {
    ask();
    await settle();
    const waiting = ask();
    await act(async () => ctx.signOut());
    server = "next person";
    let signedIn!: Promise<void>;
    await act(async () => { signedIn = ctx.signIn({} as never); });
    await settle();
    assert.equal(reads.length, 2, "sign-in does not wait for the last person's read");
    server = "next person, saved";
    const saved = ask();
    await reads[0].answer();
    assert.equal(onScreen(), null, "the last person's answer is never shown");
    assert.equal(waiting.state, "done");
    await reads[1].answer();
    await signedIn;
    assert.equal(reads.length, 3, "the dropped refresh did not read, the new save did");
    await reads[2].answer();
    assert.equal(saved.state, "done");
    assert.equal(onScreen(), "next person, saved");
  });
});
