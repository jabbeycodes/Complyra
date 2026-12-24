/**
 * Dictation is on-device or not at all: the native plugin only with its
 * on-device path, the browser only with Web Speech processLocally.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  dictationEnv,
  dictationSupport,
  startDictation,
  DICTATION_DENIED,
  DICTATION_FAILED,
  DICTATION_NO_MICROPHONE,
  DICTATION_PAUSED,
  DICTATION_UNAVAILABLE,
} from "./dictation";

const original = { ...dictationEnv };
afterEach(() => Object.assign(dictationEnv, original));

function nativePlugin(opts: { available?: boolean; onDevice?: boolean; permission?: string; startError?: string }) {
  const removed: string[] = [];
  let stops = 0;
  const starts: Array<Record<string, unknown>> = [];
  const listeners: Record<string, (e: unknown) => void> = {};
  const plugin = {
    available: async () => ({ available: opts.available ?? true }),
    isOnDeviceRecognitionAvailable: async () => ({ available: opts.onDevice ?? true }),
    requestPermissions: async () => ({ speechRecognition: opts.permission ?? "granted" }),
    addListener: async (name: string, fn: (e: unknown) => void) => {
      listeners[name] = fn;
      return { remove: async () => void removed.push(name) };
    },
    start: async (o: Record<string, unknown>) => {
      if (opts.startError) throw new Error(opts.startError);
      starts.push(o);
      listeners.listeningState?.({ state: "started", sessionId: 7, reason: "userStart" });
      return { matches: [] };
    },
    stop: async () => {
      stops += 1;
    },
  };
  return { plugin, starts, listeners, removed, stops: () => stops };
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const noEnd = () => assert.fail("onEnd is only for listening that ends by itself");

test("phone: offered only when on-device recognition is available", async () => {
  dictationEnv.isNative = () => true;
  dictationEnv.plugin = async () => nativePlugin({ onDevice: false }).plugin as never;
  assert.deepEqual(await dictationSupport(), { available: false, reason: DICTATION_UNAVAILABLE });
  dictationEnv.plugin = async () => nativePlugin({ available: false }).plugin as never;
  assert.equal((await dictationSupport()).available, false);
  dictationEnv.plugin = async () => nativePlugin({}).plugin as never;
  assert.deepEqual(await dictationSupport(), { available: true, engine: "native" });
});

test("phone: always starts with useOnDeviceRecognition and streams the transcript", async () => {
  const native = nativePlugin({});
  dictationEnv.isNative = () => true;
  dictationEnv.plugin = async () => native.plugin as never;
  const seen: string[] = [];
  const session = await startDictation("native", { onText: (t) => seen.push(t), onEnd: noEnd });
  assert.equal(native.starts[0].useOnDeviceRecognition, true);
  assert.equal(native.starts[0].popup, false);
  native.listeners.partialResults({ matches: ["she brushed"] });
  native.listeners.partialResults({ accumulated: "she brushed her teeth" });
  native.listeners.partialResults({ accumulated: "she brushed her teeth", matches: ["then went to bed"] });
  assert.deepEqual(seen, ["she brushed", "she brushed her teeth", "she brushed her teeth then went to bed"]);
  // As on Android: stop() is answered first, then the last words, then "stopped".
  const stopping = session.stop();
  await tick();
  native.listeners.partialResults({ accumulated: "she brushed her teeth", matches: ["then went to bed early"] });
  native.listeners.listeningState({ state: "stopped", sessionId: 7, reason: "userStop" });
  assert.equal(await stopping, "she brushed her teeth then went to bed early", "the last words are kept");
  assert.deepEqual(native.removed.sort(), ["listeningState", "partialResults"]);
});

test("browser: never the server recognizer — needs processLocally and an on-device language", async () => {
  dictationEnv.isNative = () => false;
  dictationEnv.webCtor = () => null;
  assert.equal((await dictationSupport()).available, false, "no Web Speech");

  class ServerOnly {
    static available = async () => "available";
  }
  dictationEnv.webCtor = () => ServerOnly as never;
  assert.equal((await dictationSupport()).available, false, "no processLocally property");

  class Local {
    processLocally = false;
    static available = async (o: { processLocally: boolean }) => (o.processLocally ? "unavailable" : "available");
  }
  Object.defineProperty(Local.prototype, "processLocally", { value: false, writable: true });
  dictationEnv.webCtor = () => Local as never;
  assert.equal((await dictationSupport()).available, false, "on-device language not available");

  const made: Array<Record<string, unknown>> = [];
  class OnDevice {
    lang = "";
    continuous = false;
    interimResults = false;
    onresult: ((e: unknown) => void) | null = null;
    onerror = null;
    onend: (() => void) | null = null;
    static available = async (o: { processLocally: boolean }) => (o.processLocally ? "available" : "unavailable");
    constructor() {
      made.push(this as unknown as Record<string, unknown>);
    }
    start() {}
    stop() {
      this.onend?.();
    }
    abort() {}
  }
  Object.defineProperty(OnDevice.prototype, "processLocally", { value: false, writable: true });
  dictationEnv.webCtor = () => OnDevice as never;
  assert.deepEqual(await dictationSupport(), { available: true, engine: "web" });
  const session = await startDictation("web", { onText: () => undefined, onEnd: noEnd });
  assert.equal(made[0].processLocally, true);
  assert.equal(made[0].continuous, true);
  (made[0].onresult as (e: unknown) => void)({
    results: [Object.assign([{ transcript: "she set the table" }], { isFinal: true })],
  });
  assert.equal(await session.stop(), "she set the table");
});

test("phone: a refused microphone says how to turn it on and that typing works; nothing starts", async () => {
  dictationEnv.isNative = () => true;
  for (const native of [nativePlugin({ permission: "denied" }), nativePlugin({ startError: "User denied microphone access." })]) {
    dictationEnv.plugin = async () => native.plugin as never;
    await assert.rejects(startDictation("native", { onText: noEnd, onEnd: noEnd }), { message: DICTATION_DENIED });
    assert.equal(native.starts.length, 0);
  }
  assert.match(DICTATION_DENIED, /device settings.*type your notes instead/);
});

test("phone: the plugin's developer wording never reaches the screen", async () => {
  const native = nativePlugin({ startError: "On-device recognition is not available for language: en-US" });
  dictationEnv.isNative = () => true;
  dictationEnv.plugin = async () => native.plugin as never;
  await assert.rejects(startDictation("native", { onText: noEnd, onEnd: noEnd }), { message: DICTATION_UNAVAILABLE });
  assert.deepEqual(native.removed.sort(), ["listeningState", "partialResults"], "no listener is left behind");
});

test("phone: a start that fails after the microphone came up turns it off", async () => {
  const native = nativePlugin({ startError: "Recognizer busy" });
  dictationEnv.isNative = () => true;
  dictationEnv.plugin = async () => native.plugin as never;
  await assert.rejects(startDictation("native", { onText: noEnd, onEnd: noEnd }), { message: DICTATION_UNAVAILABLE });
  assert.equal(native.stops(), 1);
});

test("phone: listening that ends by itself is reported once, and its listeners are removed", async () => {
  dictationEnv.isNative = () => true;
  for (const [reason, message, kind] of [
    ["silence", DICTATION_PAUSED, "paused"],
    ["results", DICTATION_PAUSED, "paused"],
    ["error", DICTATION_FAILED, "problem"],
  ]) {
    const native = nativePlugin({});
    dictationEnv.plugin = async () => native.plugin as never;
    const ends: string[][] = [];
    const session = await startDictation("native", { onText: () => undefined, onEnd: (...end) => ends.push(end) });
    native.listeners.partialResults({ matches: ["she ate dinner"] });
    native.listeners.listeningState({ state: "stopped", sessionId: 6, reason });
    assert.deepEqual(ends, [], "an earlier session's late stop is not this one ending");
    native.listeners.listeningState({ state: "stopped", sessionId: 7, reason });
    native.listeners.listeningState({ state: "stopped", sessionId: 7, reason });
    assert.deepEqual(ends, [[message, kind]]);
    assert.equal(await session.stop(), "she ate dinner");
    assert.equal(native.stops(), 0, "already stopped");
    assert.equal(native.removed.length, 2);
  }
});

/** A browser recogniser with the on-device path, driven by hand. */
function webRecognizer(opts: { state?: string; install?: () => Promise<boolean>; startError?: boolean } = {}) {
  const made: Array<{
    aborted: boolean;
    onresult: ((e: unknown) => void) | null;
    onerror: ((e: unknown) => void) | null;
    onend: (() => void) | null;
  }> = [];
  class Recognizer {
    aborted = false;
    onresult = null;
    onerror = null;
    onend: (() => void) | null = null;
    static available = async () => opts.state ?? "available";
    static install = opts.install;
    constructor() {
      made.push(this);
    }
    start() {
      if (opts.startError) throw new Error("InvalidStateError");
    }
    stop() {}
    abort() {
      this.aborted = true;
      this.onend?.();
    }
  }
  Object.defineProperty(Recognizer.prototype, "processLocally", { value: false, writable: true });
  dictationEnv.isNative = () => false;
  dictationEnv.webCtor = () => Recognizer as never;
  return made;
}

test("browser: each way listening can end by itself is told in plain words, once", async () => {
  for (const [error, message, kind] of [
    ["not-allowed", DICTATION_DENIED, "problem"],
    ["service-not-allowed", DICTATION_DENIED, "problem"],
    ["audio-capture", DICTATION_NO_MICROPHONE, "problem"],
    ["language-not-supported", DICTATION_UNAVAILABLE, "problem"],
    ["network", DICTATION_FAILED, "problem"],
    ["no-speech", DICTATION_PAUSED, "paused"],
    [undefined, DICTATION_PAUSED, "paused"],
  ]) {
    const made = webRecognizer();
    const ends: string[][] = [];
    await startDictation("web", { onText: () => undefined, onEnd: (...end) => ends.push(end) });
    if (error) made[0].onerror?.({ error });
    made[0].onend?.();
    assert.deepEqual(ends, [[message, kind]], String(error));
    assert.match(String(message), /type (your notes|the rest)/i, "always says typing works");
  }
});

test("browser: stop waits for the last words; cancel turns the microphone off and drops them", async () => {
  const made = webRecognizer();
  const stopped = await startDictation("web", { onText: () => undefined, onEnd: noEnd });
  const stopping = stopped.stop();
  made[0].onresult?.({ results: [Object.assign([{ transcript: "she set the table" }], { isFinal: true })] });
  made[0].onend?.();
  assert.equal(await stopping, "she set the table");

  const cancelled = await startDictation("web", { onText: noEnd, onEnd: noEnd });
  await cancelled.cancel();
  assert.equal(made[1].aborted, true);
  made[1].onresult?.({ results: [Object.assign([{ transcript: "late" }], { isFinal: true })] });
});

test("browser: a language pack that cannot be installed, or a recogniser that will not start, is not a dead end", async () => {
  for (const install of [undefined, async () => false, async () => Promise.reject(new Error("NotAllowedError"))]) {
    const made = webRecognizer({ state: "downloadable", install });
    await assert.rejects(startDictation("web", { onText: noEnd, onEnd: noEnd }), { message: DICTATION_UNAVAILABLE });
    assert.equal(made.length, 0, "never falls back to a recogniser that uploads audio");
  }
  webRecognizer({ startError: true });
  await assert.rejects(startDictation("web", { onText: noEnd, onEnd: noEnd }), { message: DICTATION_FAILED });
});
