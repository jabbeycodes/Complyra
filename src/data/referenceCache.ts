import type { SupabaseClient } from "@supabase/supabase-js";
import { PhotoLinks } from "./photoLinks";

/**
 * Keeps reference data (roles, requirements, agency rules and settings) in
 * this tab's memory, so opening a screen again, or reloading the workspace
 * after a save, does not ask for what nobody changed.
 *
 * Stale-while-revalidate: a fresh copy is used as it is; an older one is shown
 * while it is checked in the background; one past its limit is waited for.
 *
 * Only for what screens show. The signed-in person's own permissions, and
 * rules that decide whether a save is allowed, are always read.
 *
 * Nothing is written to the device. The copies belong to one signed-in person
 * and are dropped when that person, their role or their home changes, and on
 * sign-out. Each save that changes one drops it: see HostedApi.changing.
 */
const MINUTE = 60_000;
const CONFIG = { fresh: 5 * MINUTE, limit: 30 * MINUTE };
const KEPT_FOR = {
  // Shown next to records that change with them, so they are checked sooner.
  roles: { fresh: MINUTE, limit: 30 * MINUTE },
  // Colleagues complete these all day, so an old one is never shown.
  requirements: { fresh: MINUTE, limit: MINUTE },
  identity: CONFIG,
  programs: CONFIG,
  monthlyDue: CONFIG,
  branding: CONFIG,
  logo: CONFIG,
  rules: CONFIG,
  signatureSettings: CONFIG,
} as const;
export type ReferenceKind = keyof typeof KEPT_FOR;

/** What a Supabase read resolves to. One with an error is never kept. */
interface Answer { data: unknown; error: unknown }

interface Kept {
  at: number;
  answer: Answer;
  /** The background check that is running. */
  checking: boolean;
}

/** Who the copies belong to. Any difference in `as` drops them all. */
interface Owner { userId: string; agencyId: string; as: string }

export class ReferenceCache {
  private owner: Owner | null = null;
  private readonly kept = new Map<ReferenceKind, Kept>();
  private readonly asking = new Map<ReferenceKind, Promise<Answer>>();
  private readonly listeners = new Set<() => void>();
  private readonly photoLinks = new PhotoLinks();

  /** Called with each look-up of the signed-in person. */
  belongTo(owner: Owner) {
    if (this.owner?.as !== owner.as || this.owner.userId !== owner.userId || this.owner.agencyId !== owner.agencyId) {
      this.clear();
    }
    this.owner = owner;
  }

  /** The browser's sign-in changed to this account (undefined: signed out). */
  signedInAs(userId: string | undefined) {
    if (!userId || userId !== this.owner?.userId) this.clear();
  }

  /** Sign-out, or another person. */
  clear() {
    this.owner = null;
    this.photoLinks.clear();
    this.forgetAll();
  }

  /** Nobody is known to be signed in, or it is another agency's: links that are not kept. */
  photoLinksFor(agencyId: string): PhotoLinks {
    return this.owner?.agencyId === agencyId ? this.photoLinks : new PhotoLinks();
  }

  /** Another tab's save. Photo links stay: no save changes the file behind one. */
  forgetAll() {
    this.kept.clear();
    this.asking.clear();
  }

  /** A read already on its way may hold the old values: it is not kept. */
  forget(...kinds: ReferenceKind[]) {
    for (const kind of kinds) {
      this.kept.delete(kind);
      this.asking.delete(kind);
    }
  }

  async read<T extends Answer>(agencyId: string, kind: ReferenceKind, ask: () => PromiseLike<T>): Promise<T> {
    // Nobody is known to be signed in, or it is another agency's: just ask.
    if (this.owner?.agencyId !== agencyId) return ask();
    const kept = this.kept.get(kind);
    const age = kept ? Date.now() - kept.at : Infinity;
    const { fresh, limit } = KEPT_FOR[kind];
    if (!kept || age >= limit || age < 0) return this.ask(kind, ask);
    if (age >= fresh && !kept.checking) {
      kept.checking = true;
      void this.check(kind, kept, ask);
    }
    return kept.answer as T;
  }

  /** Runs when a background check finds that something changed. */
  onChange(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** Asks the server. Screens that ask at the same time share the answer. */
  private ask<T extends Answer>(kind: ReferenceKind, ask: () => PromiseLike<T>): Promise<T> {
    const running = this.asking.get(kind);
    if (running) return running as Promise<T>;
    const at = Date.now();
    const asked = Promise.resolve(ask()).then((answer) => {
      // Forgotten while it was on its way: the caller gets it, nobody else does.
      if (this.asking.get(kind) === asked && !answer.error) this.kept.set(kind, { at, answer, checking: false });
      return answer;
    }).finally(() => {
      if (this.asking.get(kind) === asked) this.asking.delete(kind);
    });
    this.asking.set(kind, asked);
    return asked;
  }

  private async check(kind: ReferenceKind, old: Kept, ask: () => PromiseLike<Answer>) {
    try {
      const { data } = await this.ask(kind, ask);
      const now = this.kept.get(kind);
      // Forgotten meanwhile, or the check failed and the old copy stays.
      if (!now || now === old) return;
      if (JSON.stringify(data) !== JSON.stringify(old.answer.data)) for (const listener of [...this.listeners]) listener();
    } catch {
      // The next read tries again.
    } finally {
      old.checking = false;
    }
  }
}

const caches = new WeakMap<SupabaseClient, ReferenceCache>();

/** The browser has one client, so HostedApi and the rules store share one cache. */
export function referenceCacheFor(client: SupabaseClient): ReferenceCache {
  let cache = caches.get(client);
  if (!cache) caches.set(client, (cache = new ReferenceCache()));
  return cache;
}

/** The agency-wide rules, for screens. */
export function readAgencyRules(client: SupabaseClient, agencyId: string) {
  return referenceCacheFor(client).read(agencyId, "rules", () =>
    client.rpc("effective_rules", { p_agency_id: agencyId, p_site_id: null }));
}
