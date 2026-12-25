/**
 * Shift-note dictation: speech becomes text ON THE DEVICE, and only the text
 * is ever sent anywhere. If this device cannot recognise speech on the
 * device itself, dictation is simply not offered — we never fall back to a
 * recogniser that uploads audio.
 *
 *  - Phone app (iOS/Android): @capgo/capacitor-speech-recognition with
 *    `useOnDeviceRecognition: true`, only after `isOnDeviceRecognitionAvailable`
 *    says yes. On iOS the plugin then sets `requiresOnDeviceRecognition`
 *    (or uses the on-device SpeechAnalyzer on iOS 26+) and refuses rather
 *    than send audio to Apple; on Android it uses
 *    `SpeechRecognizer.createOnDeviceSpeechRecognizer`.
 *  - Browser: the Web Speech API only with `processLocally = true`
 *    (Chrome 139+ on-device recognition), only when
 *    `SpeechRecognition.available({ processLocally: true })` reports the
 *    language is on the device. Default Web Speech sends audio to a server,
 *    so it is never used.
 */
import { isNativeApp } from "../../mobile/native";

export const DICTATION_LANGUAGE = "en-US";

export type DictationSupport =
  | { available: true; engine: "native" | "web" }
  | { available: false; reason: string };

export const DICTATION_UNAVAILABLE =
  "This device can't turn speech into text on the device itself, so dictation is off here. Type your notes instead.";

/** Every message says what to do next, and typing always works. */
export const DICTATION_DENIED =
  "The microphone is off for Complyrer. Turn it on in your device settings to dictate, or type your notes instead.";
export const DICTATION_NO_MICROPHONE =
  "This device has no microphone Complyrer can use. Type your notes instead.";
export const DICTATION_FAILED = "Dictation stopped working. Tap Dictate to try again, or type your notes instead.";
export const DICTATION_PAUSED = "Dictation stopped. Tap Dictate to keep going, or type the rest.";

/** How long Stop waits for the recogniser's last words. */
const LAST_WORDS_MS = 2500;

export interface DictationSession {
  /** Stop listening; resolves with the final transcript. Never rejects. */
  stop(): Promise<string>;
  /** Turn the microphone off and drop anything still to come. Never rejects. */
  cancel(): Promise<void>;
}

export interface DictationHandlers {
  /** The transcript so far (replaces, not appends). */
  onText(text: string): void;
  /**
   * Listening ended without stop() or cancel(): the person went quiet, the
   * time limit passed ("paused"), or something went wrong ("problem"). Called
   * at most once, after the last onText. The microphone is off by then.
   */
  onEnd(message: string, kind: "paused" | "problem"): void;
}

const after = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------
// Web Speech (on-device only)
// ---------------------------------------------------------------------------

interface WebRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

interface WebRecognitionCtor {
  new (): WebRecognition;
  available?: (options: { langs: string[]; processLocally: boolean }) => Promise<string>;
  install?: (options: { langs: string[]; processLocally: boolean }) => Promise<boolean>;
}

function webRecognitionCtor(): WebRecognitionCtor | null {
  const g = globalThis as { SpeechRecognition?: WebRecognitionCtor; webkitSpeechRecognition?: WebRecognitionCtor };
  return g.SpeechRecognition ?? g.webkitSpeechRecognition ?? null;
}

// ---------------------------------------------------------------------------
// Native plugin (loaded only inside the phone app)
// ---------------------------------------------------------------------------

type SpeechPlugin = typeof import("@capgo/capacitor-speech-recognition").SpeechRecognition;

let pluginPromise: Promise<SpeechPlugin> | null = null;
function speechPlugin(): Promise<SpeechPlugin> {
  pluginPromise ??= import("@capgo/capacitor-speech-recognition").then((m) => m.SpeechRecognition);
  return pluginPromise;
}

/** Test seam: swap the native plugin and the Web Speech constructor. */
export const dictationEnv = {
  isNative: () => isNativeApp(),
  plugin: speechPlugin,
  webCtor: webRecognitionCtor,
};

/** Whether this device can dictate with on-device recognition. Never prompts. */
export async function dictationSupport(language = DICTATION_LANGUAGE): Promise<DictationSupport> {
  try {
    if (dictationEnv.isNative()) {
      const plugin = await dictationEnv.plugin();
      const { available } = await plugin.available();
      if (!available) return { available: false, reason: DICTATION_UNAVAILABLE };
      const onDevice = await plugin.isOnDeviceRecognitionAvailable({ language });
      return onDevice.available ? { available: true, engine: "native" } : { available: false, reason: DICTATION_UNAVAILABLE };
    }
    const Ctor = dictationEnv.webCtor();
    if (!Ctor || typeof Ctor.available !== "function" || !("processLocally" in Ctor.prototype)) {
      return { available: false, reason: DICTATION_UNAVAILABLE };
    }
    const state = await Ctor.available({ langs: [language], processLocally: true });
    // "downloadable" / "downloading": the language pack can be installed on
    // first use (still on-device). "unavailable": no on-device recogniser.
    return state === "available" || state === "downloadable" || state === "downloading"
      ? { available: true, engine: "web" }
      : { available: false, reason: DICTATION_UNAVAILABLE };
  } catch {
    return { available: false, reason: DICTATION_UNAVAILABLE };
  }
}

/** Start listening. Call only after dictationSupport() said available. */
export async function startDictation(
  engine: "native" | "web",
  handlers: DictationHandlers,
  language = DICTATION_LANGUAGE,
): Promise<DictationSession> {
  if (engine === "native") return startNative(handlers, language);
  return startWeb(handlers, language);
}

async function startNative(handlers: DictationHandlers, language: string): Promise<DictationSession> {
  const plugin = await dictationEnv.plugin();
  const permission = await plugin.requestPermissions().catch(() => null);
  if (permission?.speechRecognition !== "granted") throw new Error(DICTATION_DENIED);

  let accumulated = "";
  let current = "";
  const text = () => [accumulated, current].filter(Boolean).join(" ").trim();
  /** stop() or cancel() was called, or onEnd has been reported. */
  let closed = false;
  let sessionId: number | undefined;
  let markStopped = () => {};
  const stopped = new Promise<void>((resolve) => {
    markStopped = resolve;
  });
  const handles: Array<{ remove(): Promise<void> }> = [];
  const cleanup = async () => {
    await Promise.all(handles.splice(0).map((handle) => handle.remove().catch(() => undefined)));
  };
  const end = (message: string, kind: "paused" | "problem") => {
    if (closed) return;
    closed = true;
    void cleanup();
    handlers.onEnd(message, kind);
  };

  try {
    handles.push(
      await plugin.addListener("partialResults", (event) => {
        if (typeof event.accumulated === "string") accumulated = event.accumulated;
        if (event.matches?.[0] !== undefined) current = event.matches[0];
        else if (event.accumulated !== undefined) current = "";
        handlers.onText(text());
      }),
    );
    handles.push(
      await plugin.addListener("listeningState", (event) => {
        if (event.state === "startingListening" || event.state === "started") sessionId = event.sessionId;
        // A late "stopped" from an earlier session is not this one ending.
        if (event.state !== "stopped" || event.sessionId !== sessionId) return;
        markStopped();
        if (event.reason === "error") end(DICTATION_FAILED, "problem");
        else end(DICTATION_PAUSED, "paused");
      }),
    );
    await plugin.start({
      language,
      partialResults: true,
      addPunctuation: true,
      // The guarantee: on-device or not at all (the plugin refuses otherwise).
      useOnDeviceRecognition: true,
      // Android 13+: keep listening across pauses for a ~2-minute shift summary.
      keepListeningMs: 120_000,
      popup: false,
    });
  } catch (e) {
    closed = true;
    await cleanup();
    // It can fail after the microphone came up. Not waited for: the message matters more.
    void plugin.stop().catch(() => undefined);
    // The plugin's own wording is for developers; only a refusal is told apart.
    throw new Error(/denied|permission/i.test((e as Error)?.message ?? "") ? DICTATION_DENIED : DICTATION_UNAVAILABLE);
  }
  return {
    async stop() {
      if (!closed) {
        closed = true;
        await plugin.stop().catch(() => undefined);
        // Android answers stop() before the last words arrive; "stopped" follows them.
        await Promise.race([stopped, after(LAST_WORDS_MS)]);
      }
      await cleanup();
      return text();
    },
    async cancel() {
      if (closed) return;
      closed = true;
      await cleanup();
      await plugin.stop().catch(() => undefined);
    },
  };
}

/** Web Speech error codes that end dictation for a reason worth telling. */
const WEB_PROBLEMS: Record<string, string> = {
  "not-allowed": DICTATION_DENIED,
  "service-not-allowed": DICTATION_DENIED,
  "audio-capture": DICTATION_NO_MICROPHONE,
  "language-not-supported": DICTATION_UNAVAILABLE,
};

async function startWeb(handlers: DictationHandlers, language: string): Promise<DictationSession> {
  const Ctor = dictationEnv.webCtor();
  if (!Ctor || !("processLocally" in Ctor.prototype)) throw new Error(DICTATION_UNAVAILABLE);
  const options = { langs: [language], processLocally: true };
  const state = await Ctor.available?.(options).catch(() => "unavailable");
  if (state !== "available") {
    // Install the on-device language pack (user gesture already happened).
    const installed = await Promise.race([
      Ctor.install?.(options).catch(() => false) ?? Promise.resolve(false),
      after(30_000).then(() => false),
    ]);
    if (!installed) throw new Error(DICTATION_UNAVAILABLE);
  }
  const rec = new Ctor();
  rec.lang = language;
  rec.continuous = true;
  rec.interimResults = true;
  // The guarantee: never the server recogniser.
  rec.processLocally = true;
  let finalText = "";
  let interim = "";
  const text = () => `${finalText} ${interim}`.replace(/\s+/g, " ").trim();
  /** stop() or cancel() was called, or onEnd has been reported. */
  let closed = false;
  let cancelled = false;
  let problem = "";
  let markStopped = () => {};
  const stopped = new Promise<void>((resolve) => {
    markStopped = resolve;
  });
  rec.onresult = (event) => {
    if (cancelled) return;
    finalText = "";
    interim = "";
    for (let i = 0; i < event.results.length; i++) {
      const result = event.results[i];
      const t = result[0]?.transcript ?? "";
      if (result.isFinal) finalText += ` ${t}`;
      else interim += ` ${t}`;
    }
    handlers.onText(text());
  };
  // The browser always follows an error with `end`; that is where it is told.
  rec.onerror = (event) => {
    if (event.error && event.error !== "no-speech" && event.error !== "aborted") {
      problem = WEB_PROBLEMS[event.error] ?? DICTATION_FAILED;
    }
  };
  rec.onend = () => {
    markStopped();
    if (closed) return;
    closed = true;
    if (problem) handlers.onEnd(problem, "problem");
    else handlers.onEnd(DICTATION_PAUSED, "paused");
  };
  try {
    rec.start();
  } catch {
    throw new Error(DICTATION_FAILED);
  }
  return {
    async stop() {
      if (!closed) {
        closed = true;
        rec.stop();
        await Promise.race([stopped, after(LAST_WORDS_MS)]);
      }
      return text();
    },
    async cancel() {
      cancelled = true;
      if (closed) return;
      closed = true;
      rec.abort();
    },
  };
}
