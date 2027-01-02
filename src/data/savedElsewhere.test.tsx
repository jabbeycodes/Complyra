/**
 * A save in one tab reaches the other tabs of the same signed-in person. The
 * real data provider with a held workspace read; the other tab is a second
 * BroadcastChannel, which is all one tab ever sees of another.
 */
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React, { act, useContext } from "react";
import type { Root } from "react-dom/client";
import type { DataContextValue } from "./DataProvider";

const GLOBALS = ["window", "document", "sessionStorage", "localStorage", "IS_REACT_ACT_ENVIRONMENT"] as const;
const CHANNEL = "complyrer-saved";
const SESSION = { userId: "u1", agencyId: "a1", agencyStatus: "active", mustChangePassword: false, fullName: "Someone" };
const SAVED = { kind: "workspace", who: "a1:u1" };
const EMPTY = {
  sites: [], staff: [], deactivatedStaff: [], individuals: [], planStacks: [], requirements: [], plans: [], activity: [],
};

interface Read {
  answer: () => Promise<void>;
  fail: () => Promise<void>;
}

describe("a save in another tab", () => {
  const savedGlobals = new Map<string, PropertyDescriptor | undefined>();
  let dom: JSDOM;
  let root: Root;
  let proto: Record<string, unknown>;
  let original: Record<string, unknown>;
  let ctx: DataContextValue;
  let server = "";
  let reads: Read[] = [];
  let loseSession: () => void = () => {};
  let otherTab: BroadcastChannel;
  let heard: unknown[] = [];
  let visibility: DocumentVisibilityState = "visible";
  let mount: () => Promise<void>;

  const onScreen = () => (ctx.workspace as unknown as { stamp: string } | null)?.stamp ?? null;
  /** Channel messages arrive on their own task, so give them one. */
  const settle = (ms = 40) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
  const savedInOtherTab = async (change: string, message: unknown = SAVED) => {
    server = change;
    otherTab.postMessage(message);
    await settle();
  };
  const show = async (next: DocumentVisibilityState) => {
    visibility = next;
    await act(async () => { dom.window.document.dispatchEvent(new dom.window.Event("visibilitychange")); });
    await settle();
  };

  before(async () => {
    dom = new JSDOM("<!doctype html><div id=root></div>", { url: "https://app.example.test/" });
    Object.defineProperty(dom.window.document, "visibilityState", { configurable: true, get: () => visibility });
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
      getSession: proto.getSession, loadWorkspace: proto.loadWorkspace, signOut: proto.signOut,
      watchSessionLoss: proto.watchSessionLoss, markMedDose: proto.markMedDose,
    };
    proto.getSession = async () => ({ ...SESSION });
    proto.signOut = async () => {};
    proto.markMedDose = async () => {};
    proto.watchSessionLoss = (onLoss: () => void) => { loseSession = onLoss; return () => {}; };
    proto.loadWorkspace = () =>
      new Promise((resolve, reject) => {
        const saw = server;
        reads.push({
          answer: () => act(async () => { resolve({ ...EMPTY, stamp: saw }); await new Promise((r) => setImmediate(r)); }),
          fail: () => act(async () => { reject(new Error("offline")); await new Promise((r) => setImmediate(r)); }),
        });
      });
    function Probe() {
      ctx = useContext(DataContext)!;
      return null;
    }
    mount = async () => {
      root = createRoot(dom.window.document.getElementById("root")!);
      await act(async () => root.render(React.createElement(DataProvider, null, React.createElement(Probe))));
      await settle(5);
    };
  });

  beforeEach(async () => {
    server = "opened";
    visibility = "visible";
    reads = [];
    heard = [];
    otherTab = new BroadcastChannel(CHANNEL);
    otherTab.onmessage = (event) => heard.push((event as MessageEvent).data);
    await mount();
    await reads[0].answer();
    assert.equal(onScreen(), "opened");
    reads = [];
  });

  afterEach(async () => {
    otherTab.close();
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

  test("a save here tells the other tabs once, and says nothing about the record", async () => {
    void ctx.refresh();
    void ctx.refresh();
    await settle();
    assert.deepEqual(heard, [SAVED]);
  });

  test("a dose saved here is told without reloading the workspace anywhere", async () => {
    await act(async () => { await ctx.api.markMedDose({} as never); });
    await settle();
    assert.deepEqual(heard, [{ kind: "doses", who: "a1:u1" }]);
    otherTab.postMessage(heard[0]);
    await settle();
    assert.equal(reads.length, 0);
  });

  test("a save that is refused is not told", async () => {
    proto.markMedDose = async () => { throw new Error("Already given"); };
    try {
      await assert.rejects(ctx.api.markMedDose({} as never));
    } finally {
      proto.markMedDose = async () => {};
    }
    await settle();
    assert.deepEqual(heard, []);
  });

  test("the workspace is read again and shown, and is not told back", async () => {
    await savedInOtherTab("allergy saved");
    assert.equal(reads.length, 1);
    assert.equal(onScreen(), "opened", "the old view stays up while the new one loads");
    await reads[0].answer();
    assert.equal(onScreen(), "allergy saved");
    await settle();
    assert.deepEqual(heard, [], "two tabs must not keep answering each other");
  });

  test("a run of saves shares one follow-up read", async () => {
    await savedInOtherTab("first");
    for (const change of ["second", "third", "fourth"]) await savedInOtherTab(change);
    assert.equal(reads.length, 1);
    await reads[0].answer();
    assert.equal(reads.length, 2);
    await reads[1].answer();
    assert.equal(onScreen(), "fourth");
    assert.equal(reads.length, 2);
  });

  test("a tab nobody is looking at waits, then reads once when it is opened", async () => {
    await show("hidden");
    await savedInOtherTab("first");
    await savedInOtherTab("second");
    assert.equal(reads.length, 0);
    await show("visible");
    assert.equal(reads.length, 1);
    await reads[0].answer();
    assert.equal(onScreen(), "second");
    await show("hidden");
    await show("visible");
    assert.equal(reads.length, 1, "nothing new was saved");
  });

  test("a save by another account is ignored", async () => {
    await savedInOtherTab("not ours", { kind: "workspace", who: "a1:u2" });
    await savedInOtherTab("not ours", "nonsense");
    assert.equal(reads.length, 0);
  });

  test("after a sign-out in another tab, a late save or a late read brings nothing back", async () => {
    await savedInOtherTab("being read");
    assert.equal(reads.length, 1);
    await act(async () => { loseSession(); });
    assert.equal(ctx.session, null);
    await reads[0].answer();
    assert.equal(onScreen(), null);
    await savedInOtherTab("saved after");
    assert.equal(reads.length, 1);
    assert.equal(ctx.session, null);
    assert.equal(onScreen(), null);
  });

  test("kept roles, rules and settings are dropped before the other tab's save is read", async () => {
    const order: string[] = [];
    const load = proto.loadWorkspace as () => unknown;
    proto.forgetReferenceData = () => { order.push("forget"); };
    proto.loadWorkspace = () => { order.push("read"); return load(); };
    try {
      await savedInOtherTab("role saved");
      assert.deepEqual(order, ["forget", "read"]);
    } finally {
      delete proto.forgetReferenceData;
      proto.loadWorkspace = load;
    }
  });

  test("signature methods saved here are told, though the workspace is not reloaded here", async () => {
    const save = proto.updateSignatureSettings;
    proto.updateSignatureSettings = async () => ({});
    try {
      await act(async () => { await ctx.api.updateSignatureSettings({} as never); });
      await settle();
      assert.deepEqual(heard, [SAVED]);
      assert.equal(reads.length, 0);
    } finally {
      proto.updateSignatureSettings = save;
    }
  });

  test("a rule or setting found changed elsewhere is read and shown, and told to nobody", async () => {
    let changed = () => {};
    let stopped = false;
    await act(async () => root.unmount());
    proto.watchReferenceData = (onChange: () => void) => { changed = onChange; return () => { stopped = true; }; };
    try {
      await mount();
      await reads[0].answer();
      reads = [];
      server = "changed elsewhere";
      await act(async () => { changed(); });
      await settle();
      assert.equal(reads.length, 1);
      await reads[0].answer();
      assert.equal(onScreen(), "changed elsewhere");
      assert.deepEqual(heard, []);
      await act(async () => root.unmount());
      assert.equal(stopped, true);
      await mount();
    } finally {
      delete proto.watchReferenceData;
    }
  });

  test("a save heard while hidden is forgotten at sign-out", async () => {
    await show("hidden");
    await savedInOtherTab("heard");
    await act(async () => { await ctx.signOut(); });
    await show("visible");
    assert.equal(reads.length, 0);
    assert.equal(ctx.session, null);
  });

  test("a read that fails keeps what is on screen", async () => {
    await savedInOtherTab("saved");
    assert.equal(reads.length, 1);
    await reads[0].fail();
    assert.equal(onScreen(), "opened");
    assert.equal(ctx.error, "");
  });

  test("in the demo, a message that overtakes the saved records is followed by one that cannot", async () => {
    const proto = dom.window.Storage.prototype;
    const setItem = proto.setItem;
    const written: string[] = [];
    proto.setItem = function (key, value) {
      if (key === CHANNEL) written.push(value);
      setItem.call(this, key, value);
    };
    try {
      void ctx.refresh();
      await settle();
      await reads[0].answer();
      assert.deepEqual(heard, [SAVED]);
      assert.deepEqual(written.map((message) => JSON.parse(message)), [SAVED], "told behind the records too");
      assert.equal(dom.window.localStorage.getItem(CHANNEL), null, "nothing is left behind");
    } finally {
      proto.setItem = setItem;
    }
    // The message first, while this tab still holds the old records.
    reads = [];
    await savedInOtherTab("opened");
    await reads[0].answer();
    assert.equal(onScreen(), "opened");
    server = "saved";
    await act(async () => {
      dom.window.dispatchEvent(new dom.window.StorageEvent("storage", { key: CHANNEL, newValue: written[0] }));
    });
    await settle();
    assert.equal(reads.length, 2);
    await reads[1].answer();
    assert.equal(onScreen(), "saved");
  });

  test("without BroadcastChannel, the storage event carries it", async () => {
    await act(async () => root.unmount());
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "BroadcastChannel")!;
    Object.defineProperty(globalThis, "BroadcastChannel", { configurable: true, writable: true, value: undefined });
    const proto = dom.window.Storage.prototype;
    const setItem = proto.setItem;
    const written: string[] = [];
    proto.setItem = function (key, value) {
      if (key === CHANNEL) written.push(value);
      setItem.call(this, key, value);
    };
    try {
      reads = [];
      await mount();
      await reads[0].answer();
      void ctx.refresh();
      await settle();
      await reads[1].answer();
      assert.equal(written.length, 1);
      assert.equal(dom.window.localStorage.getItem(CHANNEL), null, "nothing is left behind");
      server = "saved";
      await act(async () => {
        dom.window.dispatchEvent(new dom.window.StorageEvent("storage", { key: CHANNEL, newValue: written[0] }));
      });
      await settle();
      assert.equal(reads.length, 3);
      await reads[2].answer();
      assert.equal(onScreen(), "saved");
    } finally {
      proto.setItem = setItem;
      Object.defineProperty(globalThis, "BroadcastChannel", descriptor);
    }
  });
});
