/**
 * Dictation is on-device or not at all: the native plugin only with its
 * on-device path, the browser only with Web Speech processLocally.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { dictationEnv, dictationSupport, startDictation, DICTATION_UNAVAILABLE } from "./dictation";

const original = { ...dictationEnv };
afterEach(() => Object.assign(dictationEnv, original));

function nativePlugin(opts: { available?: boolean; onDevice?: boolean }) {
  const starts: Array<Record<string, unknown>> = [];
  const listeners: Record<string, (e: unknown) => void> = {};
  const plugin = {
    available: async () => ({ available: opts.available ?? true }),
    isOnDeviceRecognitionAvailable: async () => ({ available: opts.onDevice ?? true }),
    requestPermissions: async () => ({ speechRecognition: "granted" }),
    addListener: async (name: string, fn: (e: unknown) => void) => {
      listeners[name] = fn;
      return { remove: async () => undefined };
    },
    start: async (o: Record<string, unknown>) => {
      starts.push(o);
      return { matches: [] };
    },
    stop: async () => undefined,
  };
  return { plugin, starts, listeners };
}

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
  const session = await startDictation("native", { onText: (t) => seen.push(t) });
  assert.equal(native.starts[0].useOnDeviceRecognition, true);
  assert.equal(native.starts[0].popup, false);
  native.listeners.partialResults({ matches: ["she brushed"] });
  native.listeners.partialResults({ accumulated: "she brushed her teeth" });
  native.listeners.partialResults({ accumulated: "she brushed her teeth", matches: ["then went to bed"] });
  assert.deepEqual(seen, ["she brushed", "she brushed her teeth", "she brushed her teeth then went to bed"]);
  assert.equal(await session.stop(), "she brushed her teeth then went to bed");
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
  const session = await startDictation("web", { onText: () => undefined });
  assert.equal(made[0].processLocally, true);
  assert.equal(made[0].continuous, true);
  (made[0].onresult as (e: unknown) => void)({
    results: [Object.assign([{ transcript: "she set the table" }], { isFinal: true })],
  });
  assert.equal(await session.stop(), "she set the table");
});
