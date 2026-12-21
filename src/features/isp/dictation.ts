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

export interface DictationSession {
  /** Stop listening; resolves with the final transcript. */
  stop(): Promise<string>;
  cancel(): Promise<void>;
}

export interface DictationHandlers {
  /** The transcript so far (replaces, not appends). */
  onText(text: string): void;
  onEnd?(text: string): void;
  onError?(message: string): void;
}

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
  const permission = await plugin.requestPermissions();
  if (permission.speechRecognition !== "granted") {
    throw new Error("Allow the microphone and speech recognition for Complyrer in Settings to dictate.");
  }
  let accumulated = "";
  let current = "";
  const text = () => [accumulated, current].filter(Boolean).join(" ").trim();
  const partial = await plugin.addListener("partialResults", (event) => {
    if (typeof event.accumulated === "string") accumulated = event.accumulated;
    if (event.matches?.[0] !== undefined) current = event.matches[0];
    else if (event.accumulated !== undefined) current = "";
    handlers.onText(text());
  });
  const errors = await plugin.addListener("error", (event) => {
    handlers.onError?.(event.message || "Dictation stopped.");
  });
  try {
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
    await partial.remove();
    await errors.remove();
    throw new Error((e as Error).message || DICTATION_UNAVAILABLE);
  }
  const cleanup = async () => {
    await partial.remove();
    await errors.remove();
  };
  return {
    async stop() {
      try {
        await plugin.stop();
      } finally {
        await cleanup();
      }
      handlers.onEnd?.(text());
      return text();
    },
    async cancel() {
      try {
        await plugin.stop();
      } finally {
        await cleanup();
      }
    },
  };
}

async function startWeb(handlers: DictationHandlers, language: string): Promise<DictationSession> {
  const Ctor = dictationEnv.webCtor();
  if (!Ctor || !("processLocally" in Ctor.prototype)) throw new Error(DICTATION_UNAVAILABLE);
  const state = await Ctor.available?.({ langs: [language], processLocally: true });
  if (state !== "available") {
    // Install the on-device language pack (user gesture already happened).
    const installed = await Promise.race([
      Ctor.install?.({ langs: [language], processLocally: true }) ?? Promise.resolve(false),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 30_000)),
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
  let ended: (() => void) | null = null;
  const endedPromise = new Promise<void>((resolve) => {
    ended = resolve;
  });
  rec.onresult = (event) => {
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
  rec.onerror = (event) => {
    if (event.error && event.error !== "no-speech" && event.error !== "aborted") {
      handlers.onError?.(event.error === "not-allowed" ? "Allow the microphone to dictate." : "Dictation stopped.");
    }
  };
  rec.onend = () => ended?.();
  rec.start();
  return {
    async stop() {
      rec.stop();
      await Promise.race([endedPromise, new Promise((r) => setTimeout(r, 2000))]);
      handlers.onEnd?.(text());
      return text();
    },
    async cancel() {
      rec.abort();
    },
  };
}
