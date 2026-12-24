/**
 * Test support: one shared local HR bucket for every user of an agency —
 * the "database". The local store keeps one bucket per signed-in user; this
 * localStorage stand-in serves the same records to each of them, so an
 * owner's submission and a reviewer's decision act on the same timecard, as
 * they do hosted.
 *
 * (Same shape as the storage first written for timecardApprovalFreeze.test.ts.)
 */
import { createHrStore, type HrStore } from "../data/hrStore";

export class SharedHrBucketStorage {
  private shared: string | null = null;
  constructor(
    private readonly agencyId: string,
    private readonly users: string[],
  ) {}
  getItem(): string | null {
    if (!this.shared) return null;
    const bucket = JSON.parse(this.shared);
    return JSON.stringify({ [this.agencyId]: Object.fromEntries(this.users.map((u) => [u, bucket])) });
  }
  setItem(_key: string, raw: string) {
    const root = JSON.parse(raw) as Record<string, Record<string, unknown>>;
    for (const bucket of Object.values(root[this.agencyId] ?? {})) {
      const json = JSON.stringify(bucket);
      if (json !== this.shared) {
        this.shared = json;
        return;
      }
    }
  }
  removeItem() {
    this.shared = null;
  }
  clear() {
    this.shared = null;
  }
}

/** Install the shared bucket as globalThis.localStorage; returns it and an undo. */
export function installSharedHrBucket(agencyId: string, users: string[]) {
  const storage = new SharedHrBucketStorage(agencyId, users);
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });
  return {
    storage,
    as: (userId: string): HrStore => createHrStore({ agencyId, userId }),
    uninstall: () => {
      delete (globalThis as Record<string, unknown>).localStorage;
    },
  };
}

/**
 * T459: a timecard is decided only after its owner has hours on it and
 * submits it. A reviewer records one shift on `day` (UTC 14:00–22:00, 8 h,
 * inside the Central day) and the owner submits.
 */
export async function workedAndSubmitted(
  as: (userId: string) => HrStore,
  input: { reviewerId: string; staffId: string; periodId: string; day: string },
) {
  const reviewer = as(input.reviewerId);
  await reviewer.addPunchForStaff({ staffId: input.staffId, kind: "in", punchedAt: `${input.day}T14:00:00.000Z`, reason: "Shift" });
  await reviewer.addPunchForStaff({ staffId: input.staffId, kind: "out", punchedAt: `${input.day}T22:00:00.000Z`, reason: "Shift" });
  return as(input.staffId).submitTimecard(input.periodId);
}
