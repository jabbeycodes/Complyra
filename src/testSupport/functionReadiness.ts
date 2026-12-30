/**
 * Waits until local edge functions have started, for scripts that call them.
 *
 * `supabase start` only checks that the edge runtime is up. Each function
 * starts on its first request, when its packages are also downloaded, and if
 * that fails the runtime answers in the function's place (503 BOOT_ERROR, 546
 * WORKER_LIMIT). OPTIONS reaches every function's own code without a token and
 * changes nothing, so a 2xx means it is running. Only this probe is retried:
 * the checks that follow still get one attempt each.
 */
export interface FunctionReadinessOptions {
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
}

const DEADLINE_MS = 60_000;
const PAUSE_MS = 1_000;
const ATTEMPT_MS = 30_000;

export async function waitForFunctions(apiUrl: string, names: string[], options: FunctionReadinessOptions = {}) {
  const request = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const log = options.log ?? console.log;

  // One at a time: starting them together is what a small runner struggles with.
  for (const name of names) {
    const started = now();
    for (;;) {
      let answer: string;
      let missing = false;
      try {
        const res = await request(`${apiUrl}/functions/v1/${name}`, {
          method: "OPTIONS",
          signal: AbortSignal.timeout(ATTEMPT_MS),
        });
        const body = await res.text();
        if (res.ok) break;
        missing = res.status === 404;
        answer = `${res.status} ${body.slice(0, 300)}`;
      } catch (error) {
        answer = String(error);
      }
      if (missing || now() - started >= DEADLINE_MS) {
        throw new Error(`Edge function ${name} did not start. Last answer: ${answer}`);
      }
      log(`Edge function ${name} is not ready (${answer}); trying again`);
      await sleep(PAUSE_MS);
    }
    log(`Edge function ${name} ready in ${now() - started}ms`);
  }
}
