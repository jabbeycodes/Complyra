/**
 * settleWithin — a load that has not answered in time becomes a plain
 * failure the screen can say out loud, instead of a "Loading…" line that
 * never ends (T580: the phone Home's compliance and today's-work cards sat
 * on their loading text indefinitely on the hosted app).
 *
 * The underlying request is not cancelled (the API layer has no abort
 * path); its late answer is simply ignored by the caller.
 */
export class LoadTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LoadTimeoutError";
  }
}

/** How long a Home card waits before it says the load failed. */
export const HOME_LOAD_LIMIT_MS = 20_000;

export function settleWithin<T>(
  promise: Promise<T>,
  ms: number,
  message = "This is taking too long to load. Check your connection and try again.",
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new LoadTimeoutError(message)), ms);
  });
  return Promise.race([promise, limit]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}
