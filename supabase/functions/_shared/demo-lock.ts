/**
 * The public demo sign-in changes nothing. Database writes made AS the caller
 * are refused by the database; a function that writes with the service key has
 * to ask first. `caller` is a client carrying the caller's own token.
 * Keep the sentence in step with src/data/demoReadOnly.ts.
 */
export const DEMO_READ_ONLY_MESSAGE = "This is the shared demo, so changes are not saved.";

interface Caller {
  rpc(name: string): PromiseLike<{ data: unknown; error: { code?: string } | null }>;
}

export async function demoWritesLocked(caller: Caller): Promise<boolean> {
  const { data, error } = await caller.rpc("demo_writes_locked");
  // PGRST202: the function is live before its migration. Any other failure
  // gives no answer, so nothing is written.
  if (error) return error.code !== "PGRST202";
  return data !== false;
}
