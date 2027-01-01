import { useEffect, useRef, useState } from "react";

/**
 * Tells the other tabs of this browser that something was saved, so they read
 * it again. The message names no record and carries none: each tab reads for
 * itself, under its own sign-in.
 *
 * "workspace": the shared workspace changed. "doses": only the medication
 * record did (doses, PRN, counts), which the workspace does not carry.
 */
export type SavedKind = "workspace" | "doses";

const CHANNEL = "complyrer-saved";

/** Whose saves this tab sends and listens for. Null when signed out. */
let who: string | null = null;
let channel: BroadcastChannel | null = null;
const listeners = new Set<(kind: SavedKind) => void>();
/** Saved here, not sent yet. */
const unsent = new Set<SavedKind>();
/** Saved elsewhere while nobody was looking at this tab. */
const unread = new Set<SavedKind>();

function receive(message: unknown) {
  const saved = message as { kind?: SavedKind; who?: string } | null;
  if (!who || saved?.who !== who || (saved.kind !== "workspace" && saved.kind !== "doses")) return;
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

/** Listen and send as this account (`agency:user`); null stops both. */
export function shareSavesAs(next: string | null) {
  if (next === who) return;
  who = next;
  unsent.clear();
  unread.clear();
  channel?.close();
  channel = null;
  window.removeEventListener("storage", onStorage);
  document.removeEventListener("visibilitychange", readUnread);
  if (!who) return;
  document.addEventListener("visibilitychange", readUnread);
  if (typeof BroadcastChannel === "undefined") {
    window.addEventListener("storage", onStorage);
  } else {
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (event) => receive(event.data);
  }
}

/** Call once a save has succeeded. Saves made together are told together. */
export function tellOtherTabs(kind: SavedKind) {
  if (!who) return;
  if (unsent.size === 0) setTimeout(send);
  unsent.add(kind);
}

function send() {
  if (!who || unsent.size === 0) return;
  // A workspace read brings the medication record with it.
  const message = { kind: unsent.has("workspace") ? "workspace" : "doses", who };
  unsent.clear();
  if (channel) {
    channel.postMessage(message);
    return;
  }
  try {
    localStorage.setItem(CHANNEL, JSON.stringify(message));
    localStorage.removeItem(CHANNEL);
  } catch {
    // Storage is full or blocked: the other tabs catch up on their next reload.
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

/** Changes each time another tab saves to the medication record: a dependency for the effect that reads it. */
export function useDosesSavedElsewhere(): number {
  const [saves, setSaves] = useState(0);
  useOnSavedElsewhere((kind) => { if (kind === "doses") setSaves((count) => count + 1); });
  return saves;
}

/** Saves to the medication record that do not reload the workspace themselves. */
const DOSE_SAVES = new Set<PropertyKey>([
  "markMedDose", "addMedDoseException", "logPrnDose", "recordPrnFollowup", "recordMedDelivery", "markMedCountUnknown",
  "adjustMedInventory",
]);

/** The same api, telling the other tabs about each dose save that succeeds. */
export function tellingDoseSaves<T extends object>(api: T): T {
  const telling = new Map<PropertyKey, { member: unknown; method: unknown }>();
  return new Proxy(api, {
    get(target, field) {
      const member: unknown = Reflect.get(target, field, target);
      if (typeof member !== "function" || !DOSE_SAVES.has(field)) return member;
      const known = telling.get(field);
      if (known?.member === member) return known.method;
      const method = async (...args: unknown[]) => {
        const saved = await member(...args);
        tellOtherTabs("doses");
        return saved;
      };
      telling.set(field, { member, method });
      return method;
    },
  });
}
