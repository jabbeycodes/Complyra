import { useEffect, useRef, useState } from "react";
import type { ComplyraApi } from "./localApi";

/**
 * Tells the other tabs of this browser that something was saved, so they read
 * it again. The message names no record and carries none: each tab reads for
 * itself, under its own sign-in.
 *
 * "workspace": the shared workspace changed. "doses": only the medication
 * record did (doses, PRN, counts), which the workspace does not carry. The
 * others name the records that only some screens read for themselves.
 */
const KINDS = ["workspace", "doses", "health", "behavior", "consents", "houseCard", "spending", "orderLetters", "certificates", "shiftNotes"] as const;
export type SavedKind = (typeof KINDS)[number];

const CHANNEL = "complyrer-saved";

/** Whose saves this tab sends and listens for. Null when signed out. */
let who: string | null = null;
let channel: BroadcastChannel | null = null;
/**
 * The demo keeps its records in localStorage, and a channel message can reach
 * the other tab before they do: it would read the old ones and stay there. So
 * the demo also tells through localStorage, where events keep their order.
 */
let recordsInStorage = false;
const listeners = new Set<(kind: SavedKind) => void>();
/** Saved here, not sent yet. */
const unsent = new Set<SavedKind>();
/** Saved elsewhere while nobody was looking at this tab. */
const unread = new Set<SavedKind>();
/** Goes up with every save this tab makes or hears about. */
let saves = 0;

/**
 * How many saves this tab has made or been told of. Compare two readings to
 * know whether anything was saved in between.
 */
export function savesSoFar() {
  return saves;
}

function receive(message: unknown) {
  const saved = message as { kind?: SavedKind; who?: string } | null;
  if (!who || saved?.who !== who || !saved.kind || !KINDS.includes(saved.kind)) return;
  saves++;
  unread.add(saved.kind);
  readUnread();
}

function readUnread() {
  if (document.visibilityState === "hidden") return;
  const kinds = [...unread];
  unread.clear();
  for (const kind of kinds) for (const listener of [...listeners]) listener(kind);
}

/** Browsers without BroadcastChannel (before March 2022) get the storage event. */
function onStorage(event: StorageEvent) {
  if (event.key === CHANNEL && event.newValue) receive(JSON.parse(event.newValue));
}

/** Listen and send as this account (`agency:user`); null stops both. `demo`: see recordsInStorage. */
export function shareSavesAs(next: string | null, demo = false) {
  if (next === who) return;
  who = next;
  recordsInStorage = demo;
  unsent.clear();
  unread.clear();
  channel?.close();
  channel = null;
  window.removeEventListener("storage", onStorage);
  document.removeEventListener("visibilitychange", readUnread);
  if (!who) return;
  document.addEventListener("visibilitychange", readUnread);
  const noChannel = typeof BroadcastChannel === "undefined";
  if (noChannel || recordsInStorage) window.addEventListener("storage", onStorage);
  if (!noChannel) {
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (event) => receive(event.data);
  }
}

/** Call once a save has succeeded. Saves made together are told together. */
export function tellOtherTabs(kind: SavedKind) {
  saves++;
  if (!who) return;
  if (unsent.size === 0) setTimeout(send);
  unsent.add(kind);
}

function send() {
  if (!who || unsent.size === 0) return;
  // A workspace read brings the medication record with it.
  if (unsent.has("workspace")) unsent.delete("doses");
  const messages = [...unsent].map((kind) => ({ kind, who }));
  unsent.clear();
  for (const message of messages) {
    channel?.postMessage(message);
    if (channel && !recordsInStorage) continue;
    try {
      localStorage.setItem(CHANNEL, JSON.stringify(message));
      localStorage.removeItem(CHANNEL);
    } catch {
      // Storage is full or blocked: the other tabs catch up on their next reload.
    }
  }
}

/** Runs `read` when another tab saved. */
export function useOnSavedElsewhere(read: (kind: SavedKind) => void) {
  const latest = useRef(read);
  latest.current = read;
  useEffect(() => {
    const listener = (kind: SavedKind) => latest.current(kind);
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, []);
}

/** Changes each time another tab saves this kind: a dependency for the effect that reads it. */
export function useSavesElsewhere(of: SavedKind): number {
  const [saves, setSaves] = useState(0);
  useOnSavedElsewhere((kind) => { if (kind === of) setSaves((count) => count + 1); });
  return saves;
}
export const useDosesSavedElsewhere = () => useSavesElsewhere("doses");

/** Saves to records the workspace does not carry, so no workspace reload tells of them. */
const OWN_SAVES: Partial<Record<SavedKind, (keyof ComplyraApi)[]>> = {
  // The settings page saves these without reloading the workspace.
  workspace: ["updateSignatureSettings"],
  doses: [
    "markMedDose", "addMedDoseException", "logPrnDose", "recordPrnFollowup", "recordMedDelivery", "markMedCountUnknown",
    "adjustMedInventory",
  ],
  health: ["addHealthTrackEntry", "correctHealthTrackEntry", "voidHealthTrackEntry", "reviewHealthTrackEntry"],
  behavior: ["saveBehaviorPlan"],
  consents: [
    "saveConsent", "activateConsent", "revokeConsent", "saveConsentTypes", "createRightsPacket", "signRightsPacket",
    "filePaperRightsPacket", "createConsentPacket", "generateConsentPacket", "sendConsentPacket", "filePaperConsentPacket",
    "signConsentPacket",
  ],
  houseCard: ["createHouseCardEntry", "voidHouseCardEntry", "closeHouseCardMonth"],
  spending: ["createPersonalSpendingEntry", "voidPersonalSpendingEntry", "closePersonalSpendingMonth"],
  orderLetters: [
    "addPhysicianOrder", "discontinuePhysicianOrder", "savePhysicianOrderRequest", "markPhysicianOrderRequestPrinted",
    "recordPhysicianOrderSigned", "voidPhysicianOrderRequest",
  ],
  certificates: [
    "addCertificate", "uploadCertificateFile", "updateCertificate", "deleteCertificate", "submitCertificate",
    "decideCertificateSubmission",
  ],
  // The phone saves these without reloading the workspace; the bell counts it.
  shiftNotes: ["saveShiftNote"],
};
const KIND_OF = new Map<PropertyKey, SavedKind>(
  KINDS.flatMap((kind) => (OWN_SAVES[kind] ?? []).map((method) => [method, kind] as const)),
);

/** The same api, telling the other tabs about each of those saves that succeeds. */
export function tellingSaves<T extends object>(api: T): T {
  const telling = new Map<PropertyKey, { member: unknown; method: unknown }>();
  return new Proxy(api, {
    get(target, field) {
      const member: unknown = Reflect.get(target, field, target);
      const kind = KIND_OF.get(field);
      if (typeof member !== "function" || !kind) return member;
      const known = telling.get(field);
      if (known?.member === member) return known.method;
      const method = async (...args: unknown[]) => {
        const saved = await member(...args);
        tellOtherTabs(kind);
        return saved;
      };
      telling.set(field, { member, method });
      return method;
    },
  });
}
